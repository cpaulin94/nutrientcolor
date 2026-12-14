# NutrientColor

[![CI](https://github.com/cpaulin94/nutrientcolor/actions/workflows/ci.yml/badge.svg)](https://github.com/cpaulin94/nutrientcolor/actions/workflows/ci.yml)

Photograph a nutrition facts label and see a food's macronutrient balance at a glance, as a colour, a glyph and a calorie bar.

**Live demo:** https://cpaulin94.github.io/nutrientcolor/

<img src="docs/screenshot.png" alt="NutrientColor showing rolled oats and a saved list of foods" width="320">

## Features

- Reads protein, carbohydrate, fat and energy from a photo of a nutrition label, entirely in the browser.
- Handles the label layouts found on real packaging: single or multi-column tables, horizontal tables, the linear one-paragraph format, US "Nutrition Facts" panels.
- Recognises Italian and English labels, plus the most common keywords in French, German, Spanish, Portuguese, Dutch and Polish.
- Cross-checks the values it reads against the declared calories, and leaves a field empty instead of guessing.
- Manual entry for everything; OCR results stay editable.
- Saved list of up to 40 foods, stored on the device.
- Installable PWA: the app shell works offline, and the OCR engine is cached after first use.
- No framework, no build step, no backend: three static files plus a manifest and a service worker.

## How the label reading works

OCR runs on [Tesseract.js](https://github.com/naptha/tesseract.js) 5.1 (WebAssembly, in a Web Worker), loaded from jsDelivr with the Italian and English language models. Tesseract only supplies words and bounding boxes; the parser in [`ocr.js`](ocr.js) works on word coordinates rather than flat text.

1. **Load and prepare.** The photo is decoded with its EXIF orientation applied, rescaled so the long side is roughly 2000 to 2800 px, and converted to greyscale. Below about 30 px of character height Tesseract starts gluing units to digits (`8,5 g` read as `859`), so small photos are upscaled.
2. **Recognise.** Tesseract runs in single-block mode (PSM 6) and returns lines and word boxes.
3. **Rebuild rows.** Tesseract's lines are kept because they follow the tilt of the photo; pieces of the same row that it split by column are merged back. Tokens like `1839kJ/436kcal` are split while keeping each number paired with its unit.
4. **Split rows into cells** at numbers, trailing commas and wide gaps. This is what tells `di cui acidi grassi saturi` (a sub-item of fat) apart from `…zuccheri 18,5 g, Proteine` (a new item in the linear format).
5. **Match nutrient names** with a small edit-distance tolerance (one typo for words of five letters or more, two for nine or more), so `Protelne` and `Carboidrall` still match. Rows marked as sub-items (`di cui`, `of which`, `saturated`, `sugars`, ...) are skipped.
6. **Collect candidate values** after each name on the same row, or in the row below for horizontal tables. Values in kcal, kJ, mg or % are discarded. Each token also yields alternative readings for the two common OCR failures: a `g` read as a trailing `9`, and a lost decimal comma (`10,0 g` read as `100g`). The parser detects when comma loss is systematic across the label and penalises the alternatives less in that case.
7. **Locate columns.** The `per 100 g` header column is preferred; candidates under `%`, RI, GDA or DV columns are heavily penalised.
8. **Choose the best triple.** Every combination of the top candidates (including "no value" for each nutrient) is scored on its penalties, on whether the three values sit in the same column, on the sum staying under 100 g and, above all, on the energy check: 4 kcal/g for protein and carbohydrate, 9 kcal/g for fat, compared with the declared kcal (or kJ / 4.184). Exceeding the label is penalised hard; falling short is tolerated because fibre and polyols add energy the 4/4/9 rule ignores. This is what stops the total kcal from being read as grams of protein.
9. **Retry if unconvincing.** A reading is accepted when all three values are found and agree with the declared energy within 5 %. Otherwise the photo is read again, rescaled to the character height measured in the first pass, and finally with an adaptive local threshold (integral-image mean) for uneven lighting. The highest-scoring pass wins.

If no reading holds up, the app says so and leaves the fields for manual entry. Values should always be checked before saving.

## Colour, glyph and bar

All three are computed from the energy each macronutrient contributes per 100 g (4/4/9 kcal per gram).

- **Colour.** Red is protein, green is carbohydrate, blue is fat. Each channel is proportional to that nutrient's energy, scaled so the dominant one is at full intensity. The result is then blended towards neutral grey by energy density `M = kcal / 400`: low-calorie foods look muted, energy-dense foods look saturated. `M > 1` is shown as off scale.
- **Glyph.** Three axes on a circle: protein at the top, carbohydrate at the lower left, fat at the lower right. The needle points along the energy-weighted average of the three directions; its thick part grows with `M`.
- **Bar.** Energy per 100 g, where a full bar is 900 kcal (pure fat).

## Install on a phone

The app must be opened over HTTPS (the live demo is).

- **Android (Chrome):** open the site, then menu ⋮ → **Install app** (or **Add to Home screen**). If the option is missing, reload once so the service worker can register.
- **iOS (Safari):** open the site, tap **Share** → **Add to Home Screen**.

The first label read downloads the OCR engine and language data (about 15 MB); both are cached for later use.

## Run locally

```sh
git clone https://github.com/cpaulin94/nutrientcolor.git
cd nutrientcolor
python3 -m http.server 8000
```

Open http://localhost:8000. Service workers are allowed on `localhost`; to test installation on a phone, use an HTTPS tunnel or deploy.

Tests and checks (Node 20 or later, no install needed):

```sh
node --test                          # parser unit tests
npx eslint@10 .                      # lint
npx html-validate@11 index.html      # HTML validation
```

CI runs the same checks on every push and pull request.

## Deploy

Any static host works. On GitHub Pages: **Settings → Pages → Deploy from a branch**, branch `main`, folder `/ (root)`.

Installed apps pick up a new deploy on the next launch: the service worker serves app files from its cache and refreshes them in the background. Change `SHELL_CACHE` in `sw.js` only when the list of shell files changes or an update has to take effect immediately.

## Privacy

Photos are processed on the device and never uploaded. The only network requests are for the app's own files and, on first use, the Tesseract.js engine and language data from jsDelivr. The saved list lives in the browser's `localStorage` and is removed when the app or site data is cleared. There is no analytics and no backend.

## Project structure

| Path | Purpose |
|---|---|
| `index.html` | Markup and styles |
| `app.js` | UI: colour, glyph, calorie bar, saved list, service worker registration |
| `ocr.js` | Image preprocessing, OCR passes and the nutrition label parser |
| `sw.js` | Service worker: offline app shell and OCR engine cache |
| `manifest.webmanifest` | PWA name, icons, colours, display mode |
| `icon-*.png` | App icons (192, 512 and maskable) |
| `test/ocr.test.js` | Parser unit tests (`node --test`) |
| `docs/screenshot.png` | README screenshot |

## License

[MIT](LICENSE)
