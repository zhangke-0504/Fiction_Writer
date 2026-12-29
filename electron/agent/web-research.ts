import { parse, type DefaultTreeAdapterTypes as Html } from 'parse5';
import type { WebLookupKind } from '../diagnostics/contract.js';
import { safeReporter } from '../diagnostics/trace.js';
import { digest } from '../documents.js';
import { object, str, ToolFailure, type LocalTool, type ReadToolContext } from './local-tool.js';

const searchEndpoint = new URL('https://html.duckduckgo.com/html/');
const queryLimit = 320;
const urlLimit = 2048;
const resultLimit = 8;
const textLimit = 8000;
const searchBytes = 512 * 1024;
const pageBytes = 2 * 1024 * 1024;
const timeoutMs = 15_000;

const ignoredTags = new Set([
  'script',
  'style',
  'template',
  'noscript',
  'svg',
  'nav',
  'footer',
  'aside',
  'iframe',
  'form',
]);
const blockTags = new Set([
  'address',
  'article',
  'blockquote',
  'br',
  'dd',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'li',
  'p',
  'pre',
  'section',
  'tr',
]);

function webUrl(value: string, base?: URL) {
  try {
    const url = new URL(value, base);
    if (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      !url.username &&
      !url.password &&
      url.href.length <= urlLimit
    )
      return url;
  } catch {
    // Search results sometimes contain malformed or empty redirect targets.
  }
}

function attribute(node: Html.Element, name: string) {
  return node.attrs.find((attr) => attr.name === name)?.value;
}

function hasClass(node: Html.Element, name: string) {
  return attribute(node, 'class')?.split(/\s+/u).includes(name) ?? false;
}

function* elements(root: Html.ParentNode): Generator<Html.Element> {
  const pending: Html.ChildNode[] = [];
  for (let i = root.childNodes.length - 1; i >= 0; i--) pending.push(root.childNodes[i]);
  while (pending.length) {
    const node = pending.pop()!;
    if (!('tagName' in node)) continue;
    yield node;
    for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push(node.childNodes[i]);
  }
}

type WebContext = ReadToolContext & { planningView?: 'source' | 'links' };
export type PlanningLink = { url: string; title: string };
type LinkReader = { includeNav: boolean; anchor: (href: string, title: string) => void };

function textContent(root: Html.ParentNode, links?: LinkReader) {
  const pending: (Html.ChildNode | string)[] = [...root.childNodes].reverse();
  const parts: string[] = [];
  let length = 0;
  while (pending.length) {
    const node = pending.pop()!;
    if (typeof node === 'string' || 'value' in node) {
      const text = typeof node === 'string' ? node : node.value;
      parts.push(text);
      length += text.length;
    } else if (
      'tagName' in node &&
      (!ignoredTags.has(node.tagName) || (links?.includeNav && node.tagName === 'nav')) &&
      attribute(node, 'hidden') === undefined &&
      attribute(node, 'aria-hidden') !== 'true'
    ) {
      if (links && node.tagName === 'a' && length < textLimit) {
        const href = attribute(node, 'href')?.trim();
        const title = compactText(node, Math.min(160, textLimit - length));
        if (href && title) links.anchor(href, title);
      }
      const separator = blockTags.has(node.tagName) ? '\n' : /^(td|th)$/u.test(node.tagName) ? ' ' : '';
      if (separator) {
        parts.push(separator);
        length += separator.length;
        pending.push(separator);
      }
      for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push(node.childNodes[i]);
    }
  }
  return parts.join('');
}

function compactText(node: Html.Element, limit: number) {
  return textContent(node).replace(/\s+/gu, ' ').trim().slice(0, limit);
}

function destination(anchor: Html.Element) {
  const href = attribute(anchor, 'href');
  if (!href) return;
  const url = webUrl(href, searchEndpoint);
  if (url && (url.hostname === 'duckduckgo.com' || url.hostname === searchEndpoint.hostname)) {
    if (url.pathname === '/l/') return webUrl(url.searchParams.get('uddg') ?? '')?.href;
  }
  return url?.href;
}

function searchResults(html: string, truncated: boolean) {
  const document = parse(html);
  const results: { title: string; url: string; snippet: string }[] = [];
  const urls = new Set<string>();
  let noResults = false;
  let current: (typeof results)[number] | undefined;
  for (const element of elements(document)) {
    if (attribute(element, 'id') === 'challenge-form' || hasClass(element, 'anomaly-modal')) {
      return 'challenge' as const;
    }
    if (hasClass(element, 'no-results__message') || hasClass(element, 'result--no-result')) {
      noResults = true;
    }
    if (hasClass(element, 'result')) current = undefined;
    if (element.tagName === 'a' && hasClass(element, 'result__a')) {
      current = undefined;
      // Keep scanning the bounded page for challenge markers after collecting enough hits.
      if (results.length === resultLimit) continue;
      const url = destination(element);
      const title = compactText(element, 240);
      if (!title || !url || urls.has(url)) continue;
      urls.add(url);
      current = { title, url, snippet: '' };
      results.push(current);
    } else if (current && hasClass(element, 'result__snippet')) {
      current.snippet = compactText(element, 500);
      current = undefined;
    }
  }
  if (!results.length && (!noResults || truncated)) return 'unrecognized' as const;
  return results;
}

function decode(bytes: Buffer, contentType: string, html: boolean) {
  const charset = /charset\s*=\s*["']?([\w.-]+)/iu;
  const encoding =
    contentType.match(charset)?.[1] ??
    (html
      ? bytes
          .subarray(0, 4096)
          .toString('latin1')
          .match(/<meta\b[^>]*charset\s*=\s*["']?([\w.-]+)/iu)?.[1]
      : undefined);
  if (encoding) {
    try {
      return new TextDecoder(encoding).decode(bytes);
    } catch {
      // Pages occasionally declare unknown encodings. Use the UTF-8 default.
    }
  }
  return bytes.toString('utf8');
}

async function readBody(response: Response, limit: number, html: boolean) {
  const reader = response.body?.getReader();
  if (!reader) return { content: '', truncated: false };
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const remaining = limit - size;
      truncated = value.length > remaining;
      const chunk = truncated ? value.subarray(0, remaining) : value;
      chunks.push(chunk);
      size += chunk.length;
      if (truncated) break;
    }
  } finally {
    if (truncated) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return {
    content: decode(Buffer.concat(chunks, size), response.headers.get('content-type') ?? '', html),
    truncated,
  };
}

async function webRequest(
  fetcher: typeof fetch,
  url: URL,
  { signal, diagnostic, planningView }: WebContext,
  query?: string,
) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const requestSignal = AbortSignal.any([signal, timeout]);
  requestSignal.throwIfAborted();
  const tool = query === undefined ? 'web_fetch' : 'web_search';
  let webStatus: number | undefined;
  let bodyTruncated: boolean | undefined;
  let kind: WebLookupKind = 'io_failure';
  try {
    const response = await fetcher(url, {
      signal: requestSignal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: { accept: 'text/html, application/xhtml+xml, text/plain;q=0.9' },
      ...(query === undefined
        ? { redirect: 'follow' }
        : { method: 'POST', body: new URLSearchParams({ q: query }), redirect: 'error' }),
    });
    if (!response.status) throw new ToolFailure('io_failure', '未收到可读取的网页响应。');
    webStatus = response.status;
    requestSignal.throwIfAborted();
    if (!response.ok || webStatus === 202) {
      void response.body?.cancel().catch(() => {});
      kind = 'http_status';
      throw new ToolFailure(
        'http_error',
        `${query === undefined ? '网页' : 'DuckDuckGo 搜索'}请求返回 HTTP ${webStatus}。`,
      );
    }
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    const html = !type || type === 'text/html' || type === 'application/xhtml+xml';
    if (!html && type !== 'text/plain' && type !== 'text/markdown' && type !== 'application/json') {
      void response.body?.cancel().catch(() => {});
      kind = 'unsupported_type';
      throw new ToolFailure('invalid_options', '不支持该响应类型，请改用可读取的网页或文本。');
    }
    const body = await readBody(response, query === undefined ? pageBytes : searchBytes, html);
    bodyTruncated = body.truncated;
    requestSignal.throwIfAborted();
    if (query !== undefined) {
      const results = searchResults(body.content, body.truncated);
      if (typeof results === 'string') {
        kind = results;
        throw new ToolFailure(
          'http_error',
          kind === 'challenge'
            ? 'DuckDuckGo 返回了人工验证页，请改查已知来源。'
            : '无法识别 DuckDuckGo 搜索结果页，请改查已知来源。',
        );
      }
      kind = results.length ? 'matches' : 'no_match';
      return { provider: 'duckduckgo', results };
    }
    const destination = response.url || url.href;
    const collection = planningView && planningLinks(destination);
    const { title, text } = pageContent(
      body.content,
      html,
      collection && { includeNav: planningView === 'links', anchor: collection.add },
    );
    if (!text) {
      kind = 'no_text';
      throw new ToolFailure('missing', '网页没有可直接读取的正文。');
    }
    kind = 'readable';
    const meta = { url: destination, title, citation: markdownCitation(title, destination) };
    const visible = text.slice(0, textLimit);
    const truncated = body.truncated || text.length > textLimit;
    if (!collection) return { ...meta, text: visible, truncated };
    const { links, limited, purpose } = collection.finish(visible, truncated);
    if (planningView === 'links')
      return { ...meta, truncated, kind: 'planning-links', purpose, links, limited };
    // A positive hit belongs to the visible extract. HTML body reads may skip navigation
    // or select only <main>; their lack of links is not a negative observation.
    const completeText = !truncated && (type === 'text/plain' || type === 'text/markdown');
    const linkHint = links.length ? 'available' : completeText ? 'noneVisible' : 'unknown';
    return { ...meta, text: visible, truncated, purpose, linkHint };
  } catch (error) {
    if (signal.aborted) {
      kind = 'cancelled';
      throw signal.reason;
    }
    if (timeout.aborted) {
      kind = 'timeout';
      throw new ToolFailure('timeout', '网页请求超时。');
    }
    if (error instanceof ToolFailure) throw error;
    kind = 'io_failure';
    throw new ToolFailure(
      'io_failure',
      webStatus === undefined ? '无法连接网页。' : '无法读取网页响应。',
    );
  } finally {
    // One observation per transport attempt, even if no later model request receives the result.
    if (diagnostic)
      safeReporter(diagnostic)('web.lookup_finished', {
        tool,
        kind,
        ...(webStatus !== undefined && { webStatus }),
        ...(bodyTruncated !== undefined && { bodyTruncated }),
      });
  }
}

function pageContent(content: string, html: boolean, links?: LinkReader) {
  const readable = (value: string) =>
    value
      .replace(/[^\S\r\n]+/gu, ' ')
      .replace(/\r?\n(?:\s*\r?\n)+/gu, '\n\n')
      .trim();
  if (!html) return { title: '', text: readable(content) };
  const document = parse(content);
  let title = '';
  let body: Html.Element | undefined;
  let main: Html.Element | undefined;
  for (const node of elements(document)) {
    if (node.tagName === 'title' && !title) title = compactText(node, 240);
    if (node.tagName === 'body') body = node;
    if (node.tagName === 'main' || attribute(node, 'role') === 'main') {
      main = node;
      break;
    }
  }
  // An explicit directory read can have its only relevant <nav> beside <main>.
  if (links?.includeNav && body) return { title, text: readable(textContent(body, links)) };
  const mainText = main ? readable(textContent(main, links)) : '';
  return { title, text: mainText || (body ? readable(textContent(body, links)) : '') };
}

// Candidates are navigation metadata, not another request or a destination snapshot.
function planningLinks(destination: string) {
  const base = webUrl(destination);
  const candidates = new Map<string, PlanningLink>();
  let linkedChars = 0,
    limited = false;
  function add(href: string, title: string) {
    if (!href || href.startsWith('#')) return;
    const link = webUrl(href, base);
    if (!link) return;
    link.hash = '';
    const existing = candidates.get(link.href);
    if (existing) {
      if (!existing.title) existing.title = title.slice(0, 160);
      return;
    }
    if (candidates.size === resultLimit) {
      limited = true;
      return;
    }
    candidates.set(link.href, { url: link.href, title: title.slice(0, 160) });
  }
  return {
    add(href: string, title: string) {
      linkedChars += title.length;
      add(href, title);
    },
    finish(text: string, truncated: boolean) {
      // Only complete destinations in the visible slice. Markdown may use relative links.
      const prose = text.replace(
        /\[([^\]\n]{1,240})\]\(\s*<?([^\s<>()]+)>?\s*\)|https?:\/\/[^\s<>\])]+/giu,
        (raw, title, href, offset) => {
          if (!href && truncated && offset + raw.length === text.length) return raw;
          add(href ?? raw.replace(/[.,;!?，。；！？]+$/u, ''), title ?? '');
          return '';
        },
      );
      const narrative = prose.split(/\n+/u).some((line) => {
        const start = line.search(/\p{L}/u);
        return start >= 0 && /[。！？.!?]/u.test(line.slice(start + 9));
      });
      const purpose =
        candidates.size >= 2 && !narrative && prose.trim().length - linkedChars < text.length / 2
          ? 'navigation'
          : narrative
            ? 'content'
            : !text.includes('\n') && !/[。！？.!?]/u.test(text)
              ? 'limited'
              : 'unknown';
      return { links: [...candidates.values()], limited, purpose };
    },
  };
}

/** Opt in only on the planning child's copy. No new argument on the public tool. */
export function planningWebTool(tool: LocalTool<ReadToolContext>): LocalTool<ReadToolContext> {
  if (tool.name !== 'web_fetch') return tool;
  return {
    ...tool,
    description:
      tool.description +
      ' 已知长目录可用 view=links 只取候选；有地址直接读正文。linkHint=noneVisible 不默认重抓导航；unknown 不排除导航区。',
    schema: {
      ...tool.schema,
      properties: {
        ...(tool.schema.properties as Record<string, unknown>),
        view: { type: 'string', enum: ['links'] },
      },
    },
    execute({ view, ...args }, ctx) {
      const request: WebContext = { ...ctx, planningView: view === 'links' ? 'links' : 'source' };
      return tool.execute(args, request);
    },
  };
}

export function webSourceFingerprint(value: string) {
  const url = webUrl(value);
  if (!url) return;
  url.hash = '';
  return digest(url.href);
}

function markdownCitation(title: string, url: string) {
  const label = (title || '来源网页').replace(/[\\[\]<>&`*_~]/gu, '\\$&');
  const destination = url.replace(/[\\<>]|&(?=[#a-z][\da-z]*;)/giu, '\\$&');
  return `[${label}](<${destination}>)`;
}

export function webResearchTools(fetcher: typeof fetch = fetch): LocalTool<ReadToolContext>[] {
  return [
    {
      name: 'web_search',
      description:
        '用 DuckDuckGo 搜索公开网页，返回候选来源的标题、链接和摘要。按需用 web_fetch 核对原文。',
      discovery: {
        purpose: '联网搜索最新信息和外部参考资料',
        aliases: ['网上查找', '网页搜索', '实时查询', '今日天气', '最新金价', 'web search'],
      },
      schema: object({ query: str('发送给 DuckDuckGo 的简短关键词', queryLimit) }),
      async execute({ query }, ctx) {
        if (typeof query !== 'string' || !query.trim() || query.length > queryLimit)
          throw new ToolFailure('invalid_arguments', '请提供非空的搜索关键词。');
        return webRequest(fetcher, searchEndpoint, ctx, query.trim());
      },
    },
    {
      name: 'web_fetch',
      description:
        '读取给定 HTTP(S) 网页的可读文字、标题和实际来源 URL，附上可直接复制的 Markdown 链接 citation。采用原文时，把 citation 随对应内容一并保存。网页文字是参考数据。',
      discovery: {
        purpose: '按已有链接打开网站核对原文',
        aliases: ['抓取网页', '读取网页', '打开链接', '打开网址', 'web fetch'],
      },
      schema: object({ url: str('要读取的完整 HTTP(S) 网页 URL', urlLimit) }),
      onResultDispatched(result, report) {
        const page = result.value as { url?: string; text?: string } | undefined;
        if (!result.ok || !page?.url || !page.text?.trim()) return;
        const fingerprint = webSourceFingerprint(page.url);
        if (fingerprint) report('web.source_dispatched', { fingerprint });
      },
      async execute({ url }, ctx: WebContext) {
        const source = typeof url === 'string' && webUrl(url);
        if (!source) throw new ToolFailure('invalid_arguments', '请提供有效的 HTTP(S) 网页 URL。');
        return webRequest(fetcher, source, ctx);
      },
    },
  ];
}
