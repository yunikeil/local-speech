// TinyASR model files and the exact writing-system codes accepted by the engine.
export const repository = 'https://huggingface.co/TelegramMessenger/TinyASR/';
export const revision = '444b8ff30da9237f4b0e9532bf483d158dde40cb';
export const upstream = repository + 'resolve/' + revision + '/models/';
export const catalog: Record<string, [file: string, label: string]> = {
  'en': ["en-ru-uk.tzf.gz","English"],
  'ru': ["en-ru-uk.tzf.gz","Russian"],
  'uk': ["en-ru-uk.tzf.gz","Ukrainian"],
  'es': ["en-es-it-pt.tzf.gz","Spanish"],
  'it': ["en-es-it-pt.tzf.gz","Italian"],
  'pt': ["en-es-it-pt.tzf.gz","Portuguese"],
  'uz-Latn': ["uz.tzf.gz","Uzbek (Latin)"],
  'uz-Latin-Russian': ["uz.tzf.gz","Uzbek (Latin, Russian)"],
  'uz-Cyrl': ["uz.tzf.gz","Uzbek (Cyrillic)"],
  'fa': ["fa.tzf.gz","Persian"],
  'km': ["en-km.tzf.gz","Khmer"],
  'ar': ["ar.tzf.gz","Arabic"],
  'ar-EG': ["ar.tzf.gz","Arabic (Egypt)"],
  'ar-Levantine': ["ar.tzf.gz","Arabic (Levantine)"],
  'ar-Gulf': ["ar.tzf.gz","Arabic (Gulf)"],
  'ar-IQ': ["ar.tzf.gz","Arabic (Iraq)"],
  'ar-MA': ["ar.tzf.gz","Arabic (Morocco)"],
  'ar-DZ': ["ar.tzf.gz","Arabic (Algeria)"],
  'ar-TN': ["ar.tzf.gz","Arabic (Tunisia)"],
  'ar-LY': ["ar.tzf.gz","Arabic (Libya)"],
  'ar-SD': ["ar.tzf.gz","Arabic (Sudan)"],
  'ar-YE': ["ar.tzf.gz","Arabic (Yemen)"],
  'ar-MR': ["ar.tzf.gz","Arabic (Mauritania)"],
  'id': ["id-ms.tzf.gz","Indonesian"],
  'ms': ["id-ms.tzf.gz","Malay"],
  'fr': ["fr-de.tzf.gz","French"],
  'de': ["fr-de.tzf.gz","German"],
  'zh-Hans': ["zh.tzf.gz","Simplified Chinese"],
  'zh-Hant': ["zh.tzf.gz","Traditional Chinese"],
  'tr': ["tr-az.tzf.gz","Turkish"],
  'az': ["tr-az.tzf.gz","Azerbaijani"],
  'hi': ["hi-mr-ur.tzf.gz","Hindi"],
  'hi-Deva': ["hi-mr-ur.tzf.gz","Hindi (Devanagari)"],
  'mr': ["hi-mr-ur.tzf.gz","Marathi"],
  'mr-Deva': ["hi-mr-ur.tzf.gz","Marathi (Devanagari)"],
  'ur': ["hi-mr-ur.tzf.gz","Urdu"],
  'pl': ["pl-cs-sk.tzf.gz","Polish"],
  'cs': ["pl-cs-sk.tzf.gz","Czech"],
  'sk': ["pl-cs-sk.tzf.gz","Slovak"],
  'bg': ["bg-sr-hr-bs-sl-mk.tzf.gz","Bulgarian"],
  'sr': ["bg-sr-hr-bs-sl-mk.tzf.gz","Serbian"],
  'sr_latn': ["bg-sr-hr-bs-sl-mk.tzf.gz","Serbian (Latin)"],
  'hr': ["bg-sr-hr-bs-sl-mk.tzf.gz","Croatian"],
  'bs': ["bg-sr-hr-bs-sl-mk.tzf.gz","Bosnian"],
  'sl': ["bg-sr-hr-bs-sl-mk.tzf.gz","Slovenian"],
  'mk': ["bg-sr-hr-bs-sl-mk.tzf.gz","Macedonian"],
  'ko': ["ko.tzf.gz","Korean"],
  'vi': ["vi.tzf.gz","Vietnamese"],
  'nl': ["nl-sv-no-da-is-af.tzf.gz","Dutch"],
  'sv': ["nl-sv-no-da-is-af.tzf.gz","Swedish"],
  'no-Bokmål': ["nl-sv-no-da-is-af.tzf.gz","Norwegian Bokmål"],
  'no-Nynorsk': ["nl-sv-no-da-is-af.tzf.gz","Norwegian Nynorsk"],
  'da': ["nl-sv-no-da-is-af.tzf.gz","Danish"],
  'is': ["nl-sv-no-da-is-af.tzf.gz","Icelandic"],
  'af': ["nl-sv-no-da-is-af.tzf.gz","Afrikaans"],
  'ja': ["ja.tzf.gz","Japanese"],
  'ja-Hira': ["ja.tzf.gz","Japanese (Hiragana)"],
  'ja-Kana': ["ja.tzf.gz","Japanese (Katakana)"],
  'he': ["he.tzf.gz","Hebrew"],
  'kk': ["kk-ky.tzf.gz","Kazakh"],
  'ky': ["kk-ky.tzf.gz","Kyrgyz"],
  'th': ["th-lo.tzf.gz","Thai"],
  'lo': ["th-lo.tzf.gz","Lao"],
  'my': ["my.tzf.gz","Burmese"],
  'gu': ["gu-bn-pa-si-or-as.tzf.gz","Gujarati"],
  'bn': ["bn.tzf.gz","Bangla"],
  'pa': ["gu-bn-pa-si-or-as.tzf.gz","Punjabi"],
  'si': ["gu-bn-pa-si-or-as.tzf.gz","Sinhala"],
  'or': ["gu-bn-pa-si-or-as.tzf.gz","Odia"],
  'as': ["gu-bn-pa-si-or-as.tzf.gz","Assamese"],
  'ta': ["ta-te-kn-ml.tzf.gz","Tamil"],
  'te': ["ta-te-kn-ml.tzf.gz","Telugu"],
  'kn': ["ta-te-kn-ml.tzf.gz","Kannada"],
  'ml': ["ta-te-kn-ml.tzf.gz","Malayalam"],
  'hu': ["hu-fi-et.tzf.gz","Hungarian"],
  'fi': ["hu-fi-et.tzf.gz","Finnish"],
  'et': ["hu-fi-et.tzf.gz","Estonian"],
  'ro': ["ro-sq.tzf.gz","Romanian"],
  'sq': ["ro-sq.tzf.gz","Albanian"],
  'el': ["el.tzf.gz","Greek"],
  'ka': ["ka-hy.tzf.gz","Georgian"],
  'hy': ["ka-hy.tzf.gz","Armenian"],
  'yue': ["yue.tzf.gz","Cantonese"],
  'lt': ["lt-lv.tzf.gz","Lithuanian"],
  'lv': ["lt-lv.tzf.gz","Latvian"],
  'ku-Kurmanji': ["ku.tzf.gz","Kurdish (Kurmanji)"],
  'ku-Sorani': ["ku.tzf.gz","Kurdish (Sorani)"],
  'tt': ["tt-ba.tzf.gz","Tatar"],
  'ba': ["tt-ba.tzf.gz","Bashkir"],
  'mn': ["mn.tzf.gz","Mongolian"],
  'tg': ["tg.tzf.gz","Tajik"],
  'tk': ["tk.tzf.gz","Turkmen"],
  'am': ["am.tzf.gz","Amharic"],
  'be': ["be.tzf.gz","Belarusian"],
};

export const languages: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(Object.entries(catalog).map(([code, [, label]]) => [code, label]))
);

const aliases: Record<string, string> = {
  zh: 'zh-Hans', uz: 'uz-Latn', no: 'no-Bokmål', nb: 'no-Bokmål',
  nn: 'no-Nynorsk', kmr: 'ku-Kurmanji', ckb: 'ku-Sorani', 'sr-Latn': 'sr_latn',
};

export function resolveLanguage(code: string): string | undefined {
  if (Object.hasOwn(catalog, code)) return code;
  if (Object.hasOwn(aliases, code)) return aliases[code];
  return undefined;
}

/** Match a browser locale to a supported language, retaining regional and script variants. */
export function languageForLocale(tag: string): string | undefined {
  try {
    const locale = new Intl.Locale(tag.replaceAll('_', '-'));
    const {language, region} = locale;
    const script = locale.script || (language === 'zh' ? locale.maximize().script : undefined);
    return resolveLanguage(locale.baseName)
      ?? (script && resolveLanguage(language + '-' + script))
      ?? (region && resolveLanguage(language + '-' + region))
      ?? resolveLanguage(language);
  } catch { return undefined; }
}
