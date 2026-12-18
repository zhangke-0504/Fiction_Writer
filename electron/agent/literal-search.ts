// Each term advances by its own length. Scan starts in non-overlapping windows, with
// enough trailing text to find a term crossing a window boundary. Undefined is a yield point.
export function* literalHits(body: string, terms: string[]) {
  const width = 32 * 1024;
  const positions = terms.map(() => 0);
  const resumes = terms.map(() => 0);
  let remaining = 512;
  let overlap = 0;
  for (const term of terms) overlap = Math.max(overlap, term.length - 1);
  for (let left = 0; left < body.length; left += width) {
    const right = Math.min(body.length, left + width);
    const chunk = body.slice(left, right + overlap);
    for (let i = 0; i < terms.length; i++) {
      positions[i] = chunk.indexOf(terms[i], Math.max(0, resumes[i] - left));
      if (!--remaining) {
        yield undefined;
        remaining = 512;
      }
    }
    for (;;) {
      let next = -1;
      for (let i = 0; i < positions.length; i++) {
        if ((i & 2047) === 2047) yield undefined;
        const at = positions[i];
        if (at >= 0 && left + at < right && (next < 0 || at < positions[next])) next = i;
      }
      if (next < 0) break;
      const query = terms[next];
      const start = positions[next] + left;
      const end = start + query.length;
      resumes[next] = end;
      positions[next] = chunk.indexOf(query, end - left);
      yield { query, range: [start, end] as [number, number] };
      if (!--remaining) {
        yield undefined;
        remaining = 512;
      }
    }
    if (right < body.length) yield undefined;
  }
}

// A small substring can keep an entire multi-megabyte source string alive in V8.
export function pageText(body: string, start: number, end: number) {
  return Buffer.from(body.slice(start, end), 'utf16le').toString('utf16le');
}
