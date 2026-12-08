export const isId = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value) &&
  !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(value);
