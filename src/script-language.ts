const han = /\p{Script=Han}/u;
/** The language to label rendered author or model text with, so its punctuation takes the right form. */
export function textLang(text: string): 'zh-CN' | 'en' {
  return han.test(text) ? 'zh-CN' : 'en';
}
