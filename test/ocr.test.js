"use strict";

// Unit tests for the pure parsing functions in ocr.js (no OCR, no browser).
// Run with: node --test

const test = require("node:test");
const assert = require("node:assert/strict");
const NC = require("../ocr.js");

// Builds a Tesseract.js-like result (blocks > paragraphs > lines > words)
// from monospaced text, using the character offset as the x coordinate.
function tesseractData(text) {
  const lines = text.split("\n").map((line, i) => {
    const words = [];
    const re = /\S+/g;
    let m;
    while ((m = re.exec(line))) {
      words.push({
        text: m[0],
        confidence: 90,
        bbox: { x0: m.index * 10, x1: (m.index + m[0].length) * 10, y0: i * 20, y1: i * 20 + 14 }
      });
    }
    return { words };
  }).filter((l) => l.words.length);
  return { text, blocks: [{ paragraphs: [{ lines }] }] };
}

const IT_TWO_COLUMNS = `VALORI NUTRIZIONALI      per 100 g      per porzione (30 g)     %AR*
Energia                  1567 kJ        470 kJ                  6%
                         370 kcal       111 kcal
Grassi                   3,5 g          1,1 g                   2%
di cui acidi grassi saturi  0,6 g       0,2 g                   1%
Carboidrati              72 g           21,6 g                  8%
di cui zuccheri          4,0 g          1,2 g                   1%
Fibre                    6,5 g          2,0 g
Proteine                 11 g           3,3 g                   7%
Sale                     0,02 g         0,01 g                  0%`;

test("parseNumber handles decimal commas, thousands and glued units", () => {
  assert.equal(NC.parseNumber("8,5"), 8.5);
  assert.equal(NC.parseNumber("8.5g"), 8.5);
  assert.equal(NC.parseNumber("1.839"), 1839);      // thousands separator
  assert.equal(NC.parseNumber("0,006"), 0.006);     // real decimals when integer part is 0
  assert.equal(NC.parseNumber("1.234,5"), 1234.5);
  assert.equal(NC.parseNumber("436kcal"), 436);
  assert.equal(NC.parseNumber("<0,5"), 0.5);
});

test("parseNumber fixes letters misread as digits and rejects non-values", () => {
  assert.equal(NC.parseNumber("1o"), 10);
  assert.equal(NC.parseNumber("s.5"), 5.5);
  assert.equal(NC.parseNumber("12%"), null);
  assert.equal(NC.parseNumber("kcal"), null);
  assert.equal(NC.parseNumber("abc"), null);
});

test("Italian label: picks the per 100 g column, ignores serving and % RI columns", () => {
  const r = NC.fromText(IT_TWO_COLUMNS);
  assert.deepEqual([r.P, r.C, r.F], [11, 72, 3.5]);
  assert.equal(r.kcal, 370);
  assert.equal(r.kJ, 1567);
  assert.equal(r.per100, true);
  assert.deepEqual(r.warnings, []);
});

test("Tesseract word boxes give the same result as plain text", () => {
  const r = NC.fromData(tesseractData(IT_TWO_COLUMNS));
  assert.deepEqual([r.P, r.C, r.F], [11, 72, 3.5]);
  assert.equal(r.found, 3);
});

test("Italian label with protein listed first", () => {
  const r = NC.fromText(`per 100 g
Energia 1490 kJ 352 kcal
Proteine 13 g
Carboidrati 71 g
di cui zuccheri 3,5 g
Grassi 1,5 g
di cui saturi 0,3 g
Sale 0,01 g`);
  assert.deepEqual([r.P, r.C, r.F], [13, 71, 1.5]);
  assert.equal(r.kcal, 352);
});

test("US label: Calories without unit, sub-items and % DV ignored", () => {
  const r = NC.fromText(`Nutrition Facts
Serving size 2/3 cup (55g)
Calories 230
Total Fat 8g 10%
Saturated Fat 1g 5%
Sodium 160mg 7%
Total Carbohydrate 37g 13%
Dietary Fiber 4g 14%
Total Sugars 12g
Protein 3g`);
  assert.deepEqual([r.P, r.C, r.F], [3, 37, 8]);
  assert.equal(r.kcal, 230);
});

test("tolerates one-letter OCR typos in nutrient names", () => {
  const r = NC.fromText(`per 100 g
Energia 1839 kJ / 436 kcal
Grassi 12 g
Carboidrall 70 g
Protelne 9,8 g
Sale 0,8 g`);
  assert.deepEqual([r.P, r.C, r.F], [9.8, 70, 12]);
});

test("recovers systematically lost decimal commas using the energy check", () => {
  const r = NC.fromText(`per 100g
Energia 1690 kJ / 400 kcal
Grassi 100g
di cui acidi grassi saturi 08g
Carboidrati 600g
Proteine 120g
Sale 05g`);
  assert.deepEqual([r.P, r.C, r.F], [12, 60, 10]);
});

test("derives kcal from kJ when only kJ is printed", () => {
  const r = NC.fromText(`per 100 g
Energia 1673 kJ
Grassi 10 g
Carboidrati 60 g
Proteine 12 g`);
  assert.equal(r.kcal, 400);
});

test("returns nulls instead of guessing when nothing is readable", () => {
  const r = NC.fromText("nothing to see here");
  assert.deepEqual([r.P, r.C, r.F, r.kcal], [null, null, null, null]);
  assert.equal(r.found, 0);
});
