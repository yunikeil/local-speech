# Speech languages and model sizes

[Quick start](../README.md) · [Language detection](api.md#languages) · [Offline use](api.md#offline-use)

Choose a code from the table for `new Speech({ language: 'ru' })`. The 94 codes include dialects and writing systems. They share 37 speech packs. Codes with the same pack ID need only one download.

## First download

Sizes are compressed model files in MiB (1,048,576 bytes). Add the speech pack to the support files you use.

| Support model | When it loads | MiB |
| --- | --- | ---: |
| Silero VAD | Speech detection | 1.85 |
| TinyLID | Automatic language detection | 3.70 |
| TinyPar | Paragraph formatting, enabled by default | 0.68 |

With default settings, English, Russian and Ukrainian share a **38.1 MiB** first download. Set a fixed language to skip TinyLID or set `paragraphs: false` to skip TinyPar. Fixed English with paragraphs enabled needs **34.4 MiB**.

## Language codes

Automatic detection chooses one language per recording. Variants can share a detection score. To request a specific writing system, set its code explicitly, for example `zh-Hant` for Traditional Chinese.

| Language | Code | Pack ID | Pack MiB |
| --- | --- | --- | ---: |
| Afrikaans | `af` | `nl-sv-no-da-is-af` | 36.5 |
| Albanian | `sq` | `ro-sq` | 35.1 |
| Amharic | `am` | `am` | 35.0 |
| Arabic | `ar` | `ar` | 29.8 |
| Arabic (Algeria) | `ar-DZ` | `ar` | 29.8 |
| Arabic (Egypt) | `ar-EG` | `ar` | 29.8 |
| Arabic (Gulf) | `ar-Gulf` | `ar` | 29.8 |
| Arabic (Iraq) | `ar-IQ` | `ar` | 29.8 |
| Arabic (Levantine) | `ar-Levantine` | `ar` | 29.8 |
| Arabic (Libya) | `ar-LY` | `ar` | 29.8 |
| Arabic (Mauritania) | `ar-MR` | `ar` | 29.8 |
| Arabic (Morocco) | `ar-MA` | `ar` | 29.8 |
| Arabic (Sudan) | `ar-SD` | `ar` | 29.8 |
| Arabic (Tunisia) | `ar-TN` | `ar` | 29.8 |
| Arabic (Yemen) | `ar-YE` | `ar` | 29.8 |
| Armenian | `hy` | `ka-hy` | 35.1 |
| Assamese | `as` | `gu-bn-pa-si-or-as` | 36.5 |
| Azerbaijani | `az` | `tr-az` | 29.9 |
| Bangla | `bn` | `bn` | 34.2 |
| Bashkir | `ba` | `tt-ba` | 36.0 |
| Belarusian | `be` | `be` | 35.1 |
| Bosnian | `bs` | `bg-sr-hr-bs-sl-mk` | 35.1 |
| Bulgarian | `bg` | `bg-sr-hr-bs-sl-mk` | 35.1 |
| Burmese | `my` | `my` | 34.2 |
| Cantonese | `yue` | `yue` | 37.9 |
| Croatian | `hr` | `bg-sr-hr-bs-sl-mk` | 35.1 |
| Czech | `cs` | `pl-cs-sk` | 30.3 |
| Danish | `da` | `nl-sv-no-da-is-af` | 36.5 |
| Dutch | `nl` | `nl-sv-no-da-is-af` | 36.5 |
| English | `en` | `en-ru-uk` | 31.9 |
| Estonian | `et` | `hu-fi-et` | 36.0 |
| Finnish | `fi` | `hu-fi-et` | 36.0 |
| French | `fr` | `fr-de` | 30.8 |
| Georgian | `ka` | `ka-hy` | 35.1 |
| German | `de` | `fr-de` | 30.8 |
| Greek | `el` | `el` | 34.2 |
| Gujarati | `gu` | `gu-bn-pa-si-or-as` | 36.5 |
| Hebrew | `he` | `he` | 36.0 |
| Hindi | `hi` | `hi-mr-ur` | 30.4 |
| Hindi (Devanagari) | `hi-Deva` | `hi-mr-ur` | 30.4 |
| Hungarian | `hu` | `hu-fi-et` | 36.0 |
| Icelandic | `is` | `nl-sv-no-da-is-af` | 36.5 |
| Indonesian | `id` | `id-ms` | 29.9 |
| Italian | `it` | `en-es-it-pt` | 30.7 |
| Japanese | `ja` | `ja` | 37.0 |
| Japanese (Hiragana) | `ja-Hira` | `ja` | 37.0 |
| Japanese (Katakana) | `ja-Kana` | `ja` | 37.0 |
| Kannada | `kn` | `ta-te-kn-ml` | 37.0 |
| Kazakh | `kk` | `kk-ky` | 36.0 |
| Khmer | `km` | `en-km` | 28.7 |
| Korean | `ko` | `ko` | 36.0 |
| Kurdish (Kurmanji) | `ku-Kurmanji` | `ku` | 35.1 |
| Kurdish (Sorani) | `ku-Sorani` | `ku` | 35.1 |
| Kyrgyz | `ky` | `kk-ky` | 36.0 |
| Lao | `lo` | `th-lo` | 35.1 |
| Latvian | `lv` | `lt-lv` | 35.1 |
| Lithuanian | `lt` | `lt-lv` | 35.1 |
| Macedonian | `mk` | `bg-sr-hr-bs-sl-mk` | 35.1 |
| Malay | `ms` | `id-ms` | 29.9 |
| Malayalam | `ml` | `ta-te-kn-ml` | 37.0 |
| Marathi | `mr` | `hi-mr-ur` | 30.4 |
| Marathi (Devanagari) | `mr-Deva` | `hi-mr-ur` | 30.4 |
| Mongolian | `mn` | `mn` | 35.0 |
| Norwegian Bokmål | `no-Bokmål` | `nl-sv-no-da-is-af` | 36.5 |
| Norwegian Nynorsk | `no-Nynorsk` | `nl-sv-no-da-is-af` | 36.5 |
| Odia | `or` | `gu-bn-pa-si-or-as` | 36.5 |
| Persian | `fa` | `fa` | 34.2 |
| Polish | `pl` | `pl-cs-sk` | 30.3 |
| Portuguese | `pt` | `en-es-it-pt` | 30.7 |
| Punjabi | `pa` | `gu-bn-pa-si-or-as` | 36.5 |
| Romanian | `ro` | `ro-sq` | 35.1 |
| Russian | `ru` | `en-ru-uk` | 31.9 |
| Serbian | `sr` | `bg-sr-hr-bs-sl-mk` | 35.1 |
| Serbian (Latin) | `sr_latn` | `bg-sr-hr-bs-sl-mk` | 35.1 |
| Simplified Chinese | `zh-Hans` | `zh` | 35.5 |
| Sinhala | `si` | `gu-bn-pa-si-or-as` | 36.5 |
| Slovak | `sk` | `pl-cs-sk` | 30.3 |
| Slovenian | `sl` | `bg-sr-hr-bs-sl-mk` | 35.1 |
| Spanish | `es` | `en-es-it-pt` | 30.7 |
| Swedish | `sv` | `nl-sv-no-da-is-af` | 36.5 |
| Tajik | `tg` | `tg` | 35.0 |
| Tamil | `ta` | `ta-te-kn-ml` | 37.0 |
| Tatar | `tt` | `tt-ba` | 36.0 |
| Telugu | `te` | `ta-te-kn-ml` | 37.0 |
| Thai | `th` | `th-lo` | 35.1 |
| Traditional Chinese | `zh-Hant` | `zh` | 35.5 |
| Turkish | `tr` | `tr-az` | 29.9 |
| Turkmen | `tk` | `tk` | 35.1 |
| Ukrainian | `uk` | `en-ru-uk` | 31.9 |
| Urdu | `ur` | `hi-mr-ur` | 30.4 |
| Uzbek (Cyrillic) | `uz-Cyrl` | `uz` | 32.6 |
| Uzbek (Latin, Russian) | `uz-Latin-Russian` | `uz` | 32.6 |
| Uzbek (Latin) | `uz-Latn` | `uz` | 32.6 |
| Vietnamese | `vi` | `vi` | 35.1 |

Use [models.list()](api.md#manage-the-cache) for exact byte sizes and the current cache status.

<!-- Generated from src/catalog.ts and src/manifest.json by npm run docs:languages. -->
