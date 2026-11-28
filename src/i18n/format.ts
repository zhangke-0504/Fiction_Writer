type PluralForms = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };
type MessageFormats = {
  number: (value: number) => string;
  plural: (value: number, forms: PluralForms) => string;
};
const formats = new Map<string, MessageFormats>();

export function formatMessages(locale: string) {
  const cached = formats.get(locale);
  if (cached) return cached;
  const numbers = new Intl.NumberFormat(locale);
  const plurals = new Intl.PluralRules(locale);
  const format: MessageFormats = {
    number: (value: number) => numbers.format(value),
    plural: (value: number, forms: PluralForms) => forms[plurals.select(value)] ?? forms.other,
  };
  formats.set(locale, format);
  return format;
}
