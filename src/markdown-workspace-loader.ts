// React.lazy remembers a rejected load. If it joins a failed prefetch, retry
// on demand before handing React that rejection.
export function moduleLoader<T>(load: () => Promise<T>) {
  let pending: Promise<T> | undefined;
  const start = () =>
    (pending ??= load().catch((error) => {
      pending = undefined;
      throw error;
    }));
  return {
    preload() {
      void start().catch(() => {});
    },
    load: () => (pending ? pending.catch(start) : start()),
  };
}

export const markdownWorkspace = moduleLoader(() => {
  window.fw.readMetric?.('moduleRequest');
  return import('./MarkdownWorkspace').then(({ MarkdownWorkspace }) => {
    window.fw.readMetric?.('moduleReady');
    return { default: MarkdownWorkspace };
  });
});
