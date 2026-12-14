/* Reads macronutrients from a photo of a nutrition facts table.

   Real labels come in very different shapes:
   - a single column of values per 100 g;
   - two or three columns (per 100 g, per serving, % RI/GDA) in any order;
   - horizontal tables, with nutrient names on top and numbers in the row below;
   - the linear format, everything in one comma-separated paragraph;
   - the regulatory order (energy, fat, carbohydrate, protein) is not always
     followed: many packages list protein first.

   That is why the parser works on word coordinates rather than flat text,
   and checks the result against the declared energy: if the macronutrients
   it read add up to a very different calorie count, the reading is wrong and
   another combination of candidates is tried.

   Keyword lists below are data patterns for the labels being read (Italian,
   English and a few other EU languages), not UI text. */

var NC = (function () {
  "use strict";

  /* ------------------------------------------------------------------ text */

  function norm(s) {
    return String(s == null ? "" : s)
      .normalize("NFD").replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[‘’´`]/g, "'")
      .replace(/\s+/g, " ")
      .trim();
  }

  // Normalised token: keeps digits, letters and the signs needed to tell
  // whether a number is a percentage or a "less than".
  function cleanToken(t) {
    return norm(t).replace(/[^a-z0-9<>%.,µ]/g, "");
  }

  // Edit distance with early exit: OCR often gets one letter wrong
  // ("protelne", "carboidrall"), rarely two.
  function editDistance(a, b, max) {
    if (a === b) return 0;
    if (Math.abs(a.length - b.length) > max) return max + 1;
    var prev = [], cur = [], i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur[0] = i;
      var best = i;
      for (j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1,
                          prev[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
        if (cur[j] < best) best = cur[j];
      }
      if (best > max) return max + 1;
      prev = cur.slice();
    }
    return prev[b.length];
  }

  function isSimilar(tok, key) {
    if (!tok) return false;
    if (tok === key) return true;
    if (key.length < 5) return false;          // "fat", "vet": exact match only
    var max = key.length >= 9 ? 2 : 1;
    return editDistance(tok, key, max) <= max;
  }

  /* --------------------------------------------------------------- numbers */

  var UNIT_RE = /^(g|gr|grammi|gramm|gramme|grams|mg|mcg|µg|ug|ml|cl|l|kcal|cal|kj|kJ|%)$/;

  function unitOfToken(t) {
    if (!t) return "";
    var m = String(t).replace(/[.,;:]+$/, "")
                     .match(/(kcal|kj|cal|mg|mcg|µg|ug|ml|gr|grammi|g|%)$/);
    if (!m) return "";
    var u = m[1];
    if (u === "gr" || u === "grammi") u = "g";
    if (u === "ug" || u === "µg") u = "mcg";
    return u;
  }

  // Unit attached to the number at position k: glued to the token itself
  // ("8,5g") or in the next token ("8,5" "g").
  function unitAt(tks, k) {
    var u = unitOfToken(tks[k]);
    if (u && !/^[0-9]+$/.test(tks[k].replace(/[.,]/g, ""))) return u;
    if (u) return u;
    var next = tks[k + 1];
    if (next && UNIT_RE.test(next)) return unitOfToken(next) || next;
    return "";
  }

  function parseNumber(raw) {
    var t = String(raw == null ? "" : raw);
    if (t.indexOf("%") >= 0) return null;                 // a percentage, not a value
    t = t.replace(/(kcal|kj|cal|mg|mcg|µg|ug|ml|cl|gr|grammi|g)\.?$/, "");
    t = t.replace(/^[^0-9a-z]*/, "").replace(/[^0-9a-z.,]*$/, "");
    if (!t) return null;
    // Letters mistaken for digits, only inside tokens that are already almost numeric.
    if (/[a-zµ]/.test(t)) {
      if (!/^[0-9.,olisbzgq]+$/.test(t)) return null;
      t = t.replace(/[oq]/g, "0").replace(/[li]/g, "1").replace(/s/g, "5")
           .replace(/b/g, "8").replace(/z/g, "2").replace(/g/g, "9");
    }
    if (!/^[0-9]+([.,][0-9]+)*$/.test(t)) return null;

    var sep = Math.max(t.lastIndexOf("."), t.lastIndexOf(","));
    if (sep < 0) return parseFloat(t);
    var head = t.slice(0, sep).replace(/[.,]/g, "");
    var tail = t.slice(sep + 1);
    // Three digits after the separator: thousands ("1.839 kJ"), unless the
    // integer part is zero, in which case they are real decimals ("0,006 g" salt).
    if (tail.length === 3 && parseFloat(head) !== 0) return parseFloat(head + tail);
    return parseFloat(head + "." + tail);
  }

  /* ------------------------------------------------------------- keywords */

  // Label keywords per nutrient (P protein, C carbohydrate, F fat, E energy).
  var KEYWORDS = {
    P: ["proteine", "proteina", "protein", "proteins", "proteines", "proteinas",
        "eiweiss", "eiweiß", "eiwitten", "eiwit", "bialko", "bjelancevine"],
    C: ["carboidrati", "carboidrato", "carbohydrate", "carbohydrates", "carbs",
        "glucidi", "glucides", "kohlenhydrate", "koolhydraten",
        "hidratos de carbono", "carbohidratos", "hidratos", "weglowodany"],
    F: ["grassi", "grasso", "lipidi", "lipides", "fat", "fats", "fett", "fette",
        "matieres grasses", "matiere grasse", "grasas", "gorduras", "vetten", "vet",
        "tluszcz"],
    E: ["energia", "energy", "energie", "energetico", "energetica", "energetique",
        "brennwert", "energiewert", "calorie", "calories", "kalorien", "kcal"]
  };

  // Label words that mark a sub-item: if one sits right before the nutrient
  // name, the row is an "of which ..." line and its number is not the one we want.
  var SUB_ITEM_MARKERS = ["cui", "dicui", "which", "davon", "dont", "waarvan", "cuales",
               "quais", "quali", "acidi", "acido", "saturated", "saturates",
               "saturi", "saturati", "satures", "gesattigte", "insaturi",
               "monoinsaturi", "polinsaturi", "unsaturated", "monounsaturated",
               "polyunsaturated", "monounsaturates", "polyunsaturates", "trans",
               "includes", "added", "aggiunti", "fatty", "zuccheri", "sugars",
               "sucres", "zucker"];

  // Label words that close the search for a value: numbers after them belong
  // to another item. Mostly needed for the linear format, where everything
  // is on one line.
  var STOP_WORDS = SUB_ITEM_MARKERS.concat(["fibre", "fibra", "fiber", "fibres", "ballaststoffe",
    "vezels", "sale", "salt", "sel", "salz", "sal", "zout", "sodio", "sodium",
    "colesterolo", "cholesterol", "polioli", "polyols", "amido", "starch",
    "alcol", "alcohol", "vitamina", "vitamin", "calcio", "ferro", "porzione",
    "portion", "serving"]);

  function isStopWord(tok) {
    var i;
    for (i = 0; i < STOP_WORDS.length; i++) if (isSimilar(tok, STOP_WORDS[i])) return true;
    for (var k in KEYWORDS) {
      if (!Object.prototype.hasOwnProperty.call(KEYWORDS, k)) continue;
      for (i = 0; i < KEYWORDS[k].length; i++) {
        var parts = KEYWORDS[k][i].split(" ");
        if (isSimilar(tok, parts[0])) return true;
      }
    }
    return false;
  }

  function isSubItemMarker(tok) {
    for (var i = 0; i < SUB_ITEM_MARKERS.length; i++) {
      if (isSimilar(tok, SUB_ITEM_MARKERS[i])) return true;
    }
    return false;
  }

  // How many tokens the keyword spans starting at i, 0 if it does not match.
  function matchPhrase(tks, i, key) {
    var parts = key.split(" ");
    if (parts.length === 1) return isSimilar(tks[i], parts[0]) ? 1 : 0;
    var joined = "", n = 0;
    while (n < parts.length && i + n < tks.length) { joined += tks[i + n]; n++; }
    if (n < parts.length) return 0;
    return isSimilar(joined, parts.join("")) ? n : 0;
  }

  /* ------------------------------------------------------------------ rows */

  // "1839 kJ/436 kcal" often arrives as a single token: split it into parts
  // with proportional boxes, so each number stays paired with its unit.
  function splitCompoundTokens(words) {
    var out = [];
    words.forEach(function (w) {
      var t = String(w.t);
      if (t.indexOf("/") < 0 && t.indexOf("|") < 0) { out.push(w); return; }
      var parts = t.split(/[/|]/).filter(function (s) { return s !== ""; });
      if (parts.length < 2) { out.push(w); return; }
      var width = w.b.x1 - w.b.x0, off = 0;
      parts.forEach(function (s) {
        var a = w.b.x0 + width * (off / t.length);
        var b = w.b.x0 + width * ((off + s.length) / t.length);
        out.push({ t: s, c: w.c, b: { x0: a, x1: b, y0: w.b.y0, y1: w.b.y1 } });
        off += s.length + 1;
      });
    });
    return out;
  }

  // Groups words into visual rows by vertical overlap. Tesseract's own lines
  // are not trusted here: on a multi-column table it sometimes splits them,
  // sometimes merges them.
  function rowsFromWords(words) {
    words = splitCompoundTokens(words);
    if (!words.length) return [];
    var heights = words.map(function (w) { return w.b.y1 - w.b.y0; })
                       .sort(function (a, b) { return a - b; });
    var h = heights[Math.floor(heights.length / 2)] || 10;
    var sorted = words.slice().sort(function (a, b) {
      return (a.b.y0 + a.b.y1) / 2 - (b.b.y0 + b.b.y1) / 2;
    });
    var rows = [], cur = null;
    sorted.forEach(function (w) {
      var yc = (w.b.y0 + w.b.y1) / 2;
      if (cur && yc < cur.y1 - h * 0.25) {
        cur.words.push(w);
        if (w.b.y1 > cur.y1) cur.y1 = w.b.y1;
      } else {
        cur = { words: [w], y0: w.b.y0, y1: w.b.y1 };
        rows.push(cur);
      }
    });
    return rows.map(function (r) { return finalizeRow(r, h); })
               .filter(function (r) { return r.text.replace(/\s/g, "") !== ""; });
  }

  function finalizeRow(r, h) {
    r.words.sort(function (a, b) { return a.b.x0 - b.b.x0; });
    r.tks = r.words.map(function (w) { return cleanToken(w.t); });
    r.text = r.tks.join(" ");
    r.h = h;
    r.cell = splitCells(r, h);
    return r;
  }

  // Splits the row into cells: a new cell starts after a number, after a
  // trailing comma and at a wide horizontal gap. This tells where one item
  // ends and the next begins, which is the only way to distinguish
  // "di cui acidi grassi saturi" (a sub-item of fat) from
  // "...zuccheri 18,5 g, Proteine" (a new item; the words before it do not count).
  function splitCells(r, h) {
    var out = [], n = 0;
    for (var i = 0; i < r.tks.length; i++) {
      if (i > 0) {
        var gap = r.words[i].b.x0 - r.words[i - 1].b.x1;
        var prev = r.tks[i - 1];
        var wasNumber = parseNumber(prev) !== null;
        if (gap > h * 1.2 || wasNumber || (!wasNumber && /[,;:]$/.test(prev))) n++;
      }
      out[i] = n;
    }
    return out;
  }

  // Same structure built from flat text, when there are no word boxes.
  // The character offset acts as the x coordinate, so columns survive.
  function rowsFromText(text) {
    var words = [];
    String(text || "").split(/\r?\n/).forEach(function (line, i) {
      var re = /\S+/g, m;
      while ((m = re.exec(line))) {
        words.push({
          t: m[0],
          b: { x0: m.index * 10, x1: (m.index + m[0].length) * 10,
               y0: i * 20, y1: i * 20 + 14 }
        });
      }
    });
    return rowsFromWords(words);
  }

  // Tesseract.js v5 and v6 only expose words inside `blocks`, and only on request.
  function linesFromData(data) {
    var lines = [];
    function addLine(ws) {
      var out = [];
      (ws || []).forEach(function (w) {
        if (w && w.text && w.bbox && String(w.text).trim()) {
          out.push({ t: w.text, b: w.bbox, c: w.confidence });
        }
      });
      if (out.length) lines.push(out);
    }
    (data && data.blocks || []).forEach(function (b) {
      (b.paragraphs || []).forEach(function (p) {
        (p.lines || []).forEach(function (l) { addLine(l.words); });
      });
    });
    if (!lines.length && data && data.words) addLine(data.words);
    return lines;
  }

  // Tesseract's lines account for the tilt of the photo, which grouping by
  // y alone cannot: two degrees are enough for a row to drop by more than the
  // character height. They are used as they are; we only merge back pieces
  // that sit at the same height in different columns, because on tables
  // Tesseract sometimes splits lines by column.
  function rowsFromLines(lines) {
    var all = [];
    lines.forEach(function (ws) { all = all.concat(ws); });
    if (!all.length) return [];
    lines = lines.map(splitCompoundTokens);
    var heights = all.map(function (w) { return w.b.y1 - w.b.y0; })
                     .sort(function (a, b) { return a - b; });
    var h = heights[Math.floor(heights.length / 2)] || 10;

    var rows = lines.map(function (ws) {
      var r = { words: ws.slice() };
      r.y0 = Math.min.apply(null, ws.map(function (w) { return w.b.y0; }));
      r.y1 = Math.max.apply(null, ws.map(function (w) { return w.b.y1; }));
      r.x0 = Math.min.apply(null, ws.map(function (w) { return w.b.x0; }));
      r.x1 = Math.max.apply(null, ws.map(function (w) { return w.b.x1; }));
      return r;
    }).sort(function (a, b) { return (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2; });

    var out = [];
    rows.forEach(function (r) {
      for (var i = 0; i < out.length; i++) {
        var o = out[i];
        var overlapY = Math.min(o.y1, r.y1) - Math.max(o.y0, r.y0);
        var overlapX = Math.min(o.x1, r.x1) - Math.max(o.x0, r.x0);
        if (overlapY > Math.min(o.y1 - o.y0, r.y1 - r.y0) * 0.7 && overlapX < 0) {
          o.words = o.words.concat(r.words);
          o.y0 = Math.min(o.y0, r.y0); o.y1 = Math.max(o.y1, r.y1);
          o.x0 = Math.min(o.x0, r.x0); o.x1 = Math.max(o.x1, r.x1);
          return;
        }
      }
      out.push(r);
    });
    return out.map(function (r) { return finalizeRow(r, h); })
              .filter(function (r) { return r.text.replace(/\s/g, "") !== ""; });
  }

  /* --------------------------------------------------------------- columns */

  // The "per 100 g" column and the percentage columns, located from their
  // headers. Used to pick the right number when a row has more than one.
  function findColumns(rows) {
    var c100 = null, pct = [];
    rows.forEach(function (r) {
      r.tks.forEach(function (t, i) {
        var x = (r.words[i].b.x0 + r.words[i].b.x1) / 2;
        if (/^100(g|ml|gr)?$/.test(t) ||
            (t === "100" && UNIT_RE.test(r.tks[i + 1] || ""))) {
          if (c100 === null) c100 = x;
        }
        if (t.indexOf("%") >= 0 || isSimilar(t, "gda") || isSimilar(t, "vnr") ||
            isSimilar(t, "ar") || isSimilar(t, "ri") || isSimilar(t, "dv")) {
          pct.push(x);
        }
      });
    });
    return { c100: c100, pct: pct };
  }

  /* ------------------------------------------------------------ extraction */

  // On small print OCR makes two recurring mistakes, often together: it
  // glues the "g" to the digits, reading it as "9" ("8,5 g" -> "8,59",
  // "22,6 g" -> "22649"), and it drops the decimal comma ("10,0 g" -> "100g").
  // Instead of guessing, every plausible reading is produced and the column
  // and the calorie check pick between them.
  //
  // When OCR loses decimal separators it tends to lose nearly all of them,
  // which shows in two ways: numbers starting with zero ("0,8 g" read as
  // "08g"), which never appear on a label, and several gram values above 100.
  // Knowing this matters: if the loss is systematic, putting the comma back is
  // a reasonable hypothesis; otherwise it is a gamble that lets errors that
  // cancel each other out slip through.
  function detectLostDecimals(rows) {
    var zeros = 0, large = 0;
    rows.forEach(function (r) {
      r.tks.forEach(function (t, k) {
        var u = unitAt(r.tks, k);
        if (u === "kcal" || u === "kj" || u === "cal" || u === "mg" ||
            u === "mcg" || u === "%" || t.indexOf("%") >= 0) return;
        var bare = t.replace(/[a-zµ]+$/, "").replace(/[.,]+$/, "");
        if (!/^[0-9]+$/.test(bare) || bare === "100") return;
        if (/^0[0-9]/.test(bare)) zeros++;
        if (parseFloat(bare) > 100) large++;
      });
    });
    return zeros >= 1 || large >= 2;
  }

  // Possible readings of a numeric token, each with its penalty.
  function readings(t, tks, k, lostDecimals) {
    var u = unitAt(tks, k), out = [];
    var glued = /[a-zµ]/.test(t);       // "85g", "04g": unit glued to the digits
    var bases = [{ s: t, p: 0, broken: false }];
    // "8,5 g" read as "8,59": the g became a 9 glued to the digits. If that
    // happened the token is already damaged and the comma may be missing too.
    if (!u && /9$/.test(t) && t.replace(/[^0-9]/g, "").length > 1) {
      bases.push({ s: t.replace(/9$/, "").replace(/[.,]+$/, ""), p: 0.4, broken: true });
    }
    bases.forEach(function (b) {
      var v = parseNumber(b.s);
      if (v === null) return;
      if (v >= 0 && v <= 100) {
        var pen = b.p;
        // Two decimals on a macronutrient are almost never printed.
        if (v >= 1 && Math.abs(v * 10 - Math.round(v * 10)) > 1e-9) pen += 0.5;
        out.push({ v: v, pen: pen });
      }
      var hasSep = b.s.indexOf(",") >= 0 || b.s.indexOf(".") >= 0;
      if (hasSep) return;
      var hint = glued || b.broken || v > 100 || lostDecimals;
      if (hint && v / 10 >= 0.05 && v / 10 <= 100) {
        out.push({ v: v / 10, pen: b.p + (lostDecimals ? 0.5 : 1.6) });
      }
      // Two separators lost in the same number: much rarer.
      if ((v > 100 || lostDecimals) && v / 100 >= 0.05 && v / 100 <= 100) {
        out.push({ v: v / 100, pen: b.p + (lostDecimals ? 1.4 : 2.6) });
      }
    });
    return out;
  }

  // Candidates for a nutrient: scans the row after the name and collects
  // plausible numbers, stopping at the next item.
  function candidatesInRow(r, i, span, lostDecimals) {
    var out = [], ord = 0;
    for (var k = i + span; k < r.tks.length; k++) {
      var t = r.tks[k];
      if (!t) continue;
      if (isStopWord(t)) break;
      if (UNIT_RE.test(t)) continue;             // standalone unit
      if (t.indexOf("%") >= 0) continue;
      var u = unitAt(r.tks, k);
      if (u === "kcal" || u === "kj" || u === "cal" || u === "%") continue;
      if (u === "mg" || u === "mcg") continue;   // sodium, vitamins
      if (parseNumber(t) === null) continue;
      var x = (r.words[k].b.x0 + r.words[k].b.x1) / 2;
      readings(t, r.tks, k, lostDecimals).forEach(function (l) {
        out.push({ v: l.v, x: x, ord: ord, extra: l.pen });
      });
      ord++;
      if (ord >= 4) break;
    }
    return out;
  }

  // Horizontal tables: names on top, numbers in the row below, aligned.
  function candidatesBelow(rows, idx, r, i, span, lostDecimals) {
    var x0 = r.words[i].b.x0, x1 = r.words[i + span - 1].b.x1;
    var width = Math.max(x1 - x0, 20);
    var out = [];
    for (var j = idx + 1; j < rows.length && j <= idx + 3 && !out.length; j++) {
      var s = rows[j];
      for (var k = 0; k < s.tks.length; k++) {
        var xc = (s.words[k].b.x0 + s.words[k].b.x1) / 2;
        if (xc < x0 - width * 0.4 || xc > x1 + width * 0.4) continue;
        var u = unitAt(s.tks, k);
        if (u === "kcal" || u === "kj" || u === "%" || u === "mg" || u === "mcg") continue;
        if (s.tks[k].indexOf("%") >= 0) continue;
        var t = s.tks[k];
        if (parseNumber(t) === null) continue;
        var ls = readings(t, s.tks, k, lostDecimals);
        if (!ls.length) continue;
        ls.forEach(function (l) { out.push({ v: l.v, x: xc, ord: 0, extra: l.pen }); });
        break;
      }
    }
    return out;
  }

  function findEnergy(rows) {
    var kcal = null, kj = null;
    rows.forEach(function (r) {
      r.tks.forEach(function (t, k) {
        var u = unitOfToken(t);
        var bare = String(t).replace(/[.,;:]+$/, "");
        var glued = u === "kcal" || u === "kj";
        var standalone = (bare === "kcal" || bare === "kj" || bare === "cal");
        if (!glued && !standalone) return;
        var kind = (u || t) === "kj" ? "kj" : "kcal";
        var v = glued ? parseNumber(t) : null;
        if (v === null && k > 0) v = parseNumber(r.tks[k - 1]);   // "436 kcal"
        if (v === null) v = parseNumber(r.tks[k + 1]);            // "kcal 436"
        if (v === null || v <= 0) return;
        if (kind === "kj") { if (kj === null || v > kj) kj = v; }
        else { if (kcal === null || v > kcal) kcal = v; }
      });
    });
    // US labels: "Calories 230", with no unit printed.
    if (kcal === null) {
      rows.forEach(function (r) {
        r.tks.forEach(function (t, k) {
          if (kcal !== null) return;
          if (!isSimilar(t, "calories") && !isSimilar(t, "calorie") &&
              !isSimilar(t, "kalorien")) return;
          for (var j = k + 1; j < r.tks.length && j <= k + 3; j++) {
            var v = parseNumber(r.tks[j]);
            if (v !== null && v >= 5 && v <= 1200) { kcal = v; return; }
          }
        });
      });
    }
    if (kcal === null && kj !== null) kcal = Math.round(kj / 4.184);
    return { kcal: kcal, kj: kj };
  }

  function extractFromRows(rows) {
    var col = findColumns(rows);
    var cand = { P: [], C: [], F: [] };
    var h = (rows[0] && rows[0].h) || 10;
    var lostDecimals = detectLostDecimals(rows);

    rows.forEach(function (r, idx) {
      for (var i = 0; i < r.tks.length; i++) {
        if (isSubItemMarker(r.tks[i])) continue;
        for (var nut in cand) {
          if (!Object.prototype.hasOwnProperty.call(cand, nut)) continue;
          for (var q = 0; q < KEYWORDS[nut].length; q++) {
            var span = matchPhrase(r.tks, i, KEYWORDS[nut][q]);
            if (!span) continue;
            // A sub-item if a marker sits in the same cell as the name:
            // "di cui acidi grassi saturi", "Saturated Fat", "Grassi saturi".
            var isSub = false;
            for (var b = 0; b < r.tks.length; b++) {
              if (b >= i && b < i + span) continue;
              if (r.cell[b] === r.cell[i] && isSubItemMarker(r.tks[b])) isSub = true;
            }
            if (isSub) break;
            var found = candidatesInRow(r, i, span, lostDecimals);
            if (!found.length) found = candidatesBelow(rows, idx, r, i, span, lostDecimals);
            found.forEach(function (c) { cand[nut].push(c); });
            break;
          }
        }
      }
    });

    // Preference order: the "per 100 g" column if found, otherwise the
    // leftmost number; never under a percentage column.
    Object.keys(cand).forEach(function (nut) {
      cand[nut] = cand[nut].map(function (c) {
        var pen = (c.ord || 0) * 0.5 + (c.extra || 0);
        // Distances are measured in character heights, not pixels: otherwise
        // the column weight would change with the image scale.
        if (col.c100 !== null) pen += Math.abs(c.x - col.c100) / (h * 2.5);
        col.pct.forEach(function (px) { if (Math.abs(c.x - px) < h) pen += 8; });
        c.pen = pen;
        return c;
      }).sort(function (a, b) { return a.pen - b.pen; });
      // Same value from different readings: keep only the least penalised one.
      var seen = {};
      cand[nut] = cand[nut].filter(function (c) {
        var k = c.v.toFixed(3);
        if (seen[k]) return false;
        seen[k] = 1;
        return true;
      }).slice(0, 6);
    });
    var multi = false;
    ["P", "C", "F"].forEach(function (k) {
      cand[k].forEach(function (c) { if (c.ord > 0) multi = true; });
    });
    return { cand: cand, col: col, multi: multi, energy: findEnergy(rows) };
  }

  /* ------------------------------------------------------------- selection */

  // Among the candidates, picks the triple most consistent with the declared
  // energy. This is what stops the total kcal from being taken as protein:
  // 4 x 436 never matches 436 kcal on the label.
  // multi: the table really has several value columns. Only then does it make
  // sense to require the three values to be vertically aligned; in the linear
  // format, the horizontal one and US labels, where the number follows the
  // name on the same row, the x positions differ by construction.
  function pickBest(cand, kcal, h, multi) {
    var lists = {};
    // "No value" is always an option: on an unreadable cell it is better not
    // to answer than to take the number from the next column, which refers to
    // the serving and not to 100 g.
    ["P", "C", "F"].forEach(function (k) { lists[k] = cand[k].concat([null]); });
    var best = null;
    lists.P.forEach(function (p) {
      lists.C.forEach(function (c) {
        lists.F.forEach(function (f) {
          var P = p ? p.v : 0, C = c ? c.v : 0, F = f ? f.v : 0;
          var s = 0;
          [p, c, f].forEach(function (x) { if (x) s -= x.pen; else s -= 6; });
          // The three values sit in one column: if one comes from much further
          // right it belongs to another column, i.e. another reference basis.
          var xs = [p, c, f].filter(Boolean).map(function (x) { return x.x; });
          if (multi && xs.length > 1) {
            var spread = Math.max.apply(null, xs) - Math.min.apply(null, xs);
            s -= Math.max(0, spread - 2 * h) / (h * 0.8);
          }
          var sum = P + C + F;
          if (sum > 105) s -= (sum - 105) * 2;
          var calc = 4 * P + 4 * C + 9 * F;
          if (kcal) {
            var dev = (calc - kcal) / Math.max(kcal, 50);
            // Exceeding the declared energy is impossible, even with two values
            // out of three: this constraint always applies. The 4% dead band
            // lets the label's rounding through.
            if (dev > 0.04) s -= (dev - 0.04) * 2.5 * 30;
            // Falling short is normal (fibre and polyols add calories that
            // 4/4/9 ignores), so it is penalised only when all three values
            // are present and the total is still too low.
            if (p && c && f && dev < -0.10) s -= (-dev - 0.10) * 30;
          }
          if (best === null || s > best.s) {
            best = { s: s, P: p, C: c, F: f, calc: calc };
          }
        });
      });
    });
    return best;
  }

  function compose(rows) {
    var e = extractFromRows(rows);
    var b = pickBest(e.cand, e.energy.kcal, (rows[0] && rows[0].h) || 10, e.multi);
    var val = {
      P: b.P ? b.P.v : null,
      C: b.C ? b.C.v : null,
      F: b.F ? b.F.v : null,
      kcal: e.energy.kcal,
      kJ: e.energy.kj,
      warnings: [],
      per100: e.col.c100 !== null
    };
    var found = ["P", "C", "F"].filter(function (k) { return val[k] !== null; });
    val.found = found.length;
    val.h = (rows[0] && rows[0].h) || 0;   // typical character height read
    val.agreement = null;                  // relative gap between computed and declared energy
    if (val.kcal && found.length === 3) {
      var calc = 4 * val.P + 4 * val.C + 9 * val.F;
      val.calc = calc;
      val.agreement = Math.abs(calc - val.kcal) / val.kcal;
      if (Math.abs(calc - val.kcal) > Math.max(20, val.kcal * 0.12)) {
        val.warnings.push("the values read add up to " + Math.round(calc) +
                          " kcal, the label declares " + val.kcal);
      }
    }
    if (val.P !== null && val.C !== null && val.F !== null &&
        val.P + val.C + val.F > 105) {
      val.warnings.push("the macronutrients add up to more than 100 g");
    }
    // The score compares two reading passes over the same photo. It counts
    // how many values were found, but above all how well the energy check
    // holds: the only quality measure available without knowing the answer.
    val.score = found.length * 10 + (val.warnings.length ? 0 : 6) +
                (val.kcal ? 2 : 0) +
                (val.agreement === null ? 0 : Math.max(0, 8 - val.agreement * 100));
    return val;
  }

  function fromText(text) { return compose(rowsFromText(text)); }
  function fromData(data) {
    var l = linesFromData(data);
    return l.length ? compose(rowsFromLines(l)) : fromText(data && data.text);
  }

  /* ---------------------------------------------------------- preprocessing */

  function loadImage(file) {
    function viaImgTag() {
      return new Promise(function (resolve, reject) {
        var url = URL.createObjectURL(file), img = new Image();
        img.onload = function () { resolve(img); };
        img.onerror = function () {
          URL.revokeObjectURL(url);
          reject(new Error("Could not decode image"));
        };
        img.src = url;
      });
    }
    if (typeof createImageBitmap === "function") {
      try {
        return createImageBitmap(file, { imageOrientation: "from-image" })
          .catch(viaImgTag);
      } catch (e) { return viaImgTag(); }
    }
    return viaImgTag();
  }

  // Rescales, then applies a local adaptive threshold, which copes with
  // shadows and glare far better than a global contrast stretch.
  //
  // Scale matters more than any other parameter: below ~30 px character
  // height Tesseract glues the unit to the digits ("8,5 g" read as "859g")
  // and the value becomes useless. Better to upscale and not shrink too much,
  // even if it costs a few tenths of a second.
  function preprocess(img, binarize, extra) {
    var w = img.width || img.naturalWidth, h = img.height || img.naturalHeight;
    var L = Math.max(w, h), sc = 1;
    if (L < 2000) sc = Math.min(3, 2000 / L);
    else if (L > 2800) sc = 2800 / L;
    sc *= (extra || 1);
    if (L * sc > 4200) sc = 4200 / L;
    var cv = document.createElement("canvas");
    cv.width = Math.max(1, Math.round(w * sc));
    cv.height = Math.max(1, Math.round(h * sc));
    var ctx = cv.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, cv.width, cv.height);

    var W = cv.width, H = cv.height, n = W * H;
    var d = ctx.getImageData(0, 0, W, H), p = d.data;
    var gray = new Uint8Array(n), i;
    for (i = 0; i < n; i++) {
      gray[i] = (0.299 * p[i * 4] + 0.587 * p[i * 4 + 1] + 0.114 * p[i * 4 + 2]) | 0;
    }
    if (!binarize) {
      for (i = 0; i < n; i++) {
        p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = gray[i];
        p[i * 4 + 3] = 255;
      }
      ctx.putImageData(d, 0, 0);
      return cv;
    }

    var integ = new Uint32Array((W + 1) * (H + 1));
    var x, y;
    for (y = 0; y < H; y++) {
      var rs = 0;
      for (x = 0; x < W; x++) {
        rs += gray[y * W + x];
        integ[(y + 1) * (W + 1) + (x + 1)] = integ[y * (W + 1) + (x + 1)] + rs;
      }
    }
    var r = Math.max(8, Math.round(Math.min(W, H) / 24)), C = 10;
    var mask = new Uint8Array(n), dark = 0;
    for (y = 0; y < H; y++) {
      var y0 = y - r < 0 ? 0 : y - r, y1 = y + r > H - 1 ? H - 1 : y + r;
      for (x = 0; x < W; x++) {
        var x0 = x - r < 0 ? 0 : x - r, x1 = x + r > W - 1 ? W - 1 : x + r;
        var s = integ[(y1 + 1) * (W + 1) + (x1 + 1)] - integ[y0 * (W + 1) + (x1 + 1)]
              - integ[(y1 + 1) * (W + 1) + x0] + integ[y0 * (W + 1) + x0];
        var mean = s / ((x1 - x0 + 1) * (y1 - y0 + 1));
        if (gray[y * W + x] < mean - C) { mask[y * W + x] = 1; dark++; }
      }
    }
    // Light text on a dark background: "below the mean" is the background, so invert.
    var invert = dark > n * 0.5;
    for (i = 0; i < n; i++) {
      var black = invert ? !mask[i] : !!mask[i];
      var v = black ? 0 : 255;
      p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = v;
      p[i * 4 + 3] = 255;
    }
    ctx.putImageData(d, 0, 0);
    return cv;
  }

  /* ---------------------------------------------------------------- engine */

  var workerPromise = null, onProgress = null;

  // One Tesseract worker for the whole session, with the Italian and English
  // language models loaded together.
  function getWorker() {
    if (workerPromise) return workerPromise;
    workerPromise = Tesseract.createWorker("ita+eng", 1, {
      logger: function (m) { if (onProgress) onProgress(m); }
    });
    return workerPromise;
  }

  function recognizePass(w, image, psm) {
    return w.setParameters({
      tessedit_pageseg_mode: psm,
      preserve_interword_spaces: "1"
    }).then(function () {
      return w.recognize(image, {}, { text: true, blocks: true });
    }).then(function (res) { return fromData(res.data); });
  }

  // A reading can be trusted only if it found all three values and the energy
  // check holds: three plausible but wrong numbers look like a successful
  // reading, and that is how the worst errors used to get through.
  function isConvincing(r) {
    return r.found === 3 && !r.warnings.length &&
           (r.agreement === null || r.agreement <= 0.05);
  }

  // The first pass is greyscale: measured on the test photos, the adaptive
  // threshold drops decimal commas ("10,0 g" becomes "100g") and makes the
  // reading worse, so it is kept only as a last resort.
  //
  // If the first pass is not convincing, the second rescales based on the
  // character height actually measured in the first: it is the parameter that
  // matters most, and knowing it beats guessing a fixed scale.
  function readPhoto(file, progress) {
    onProgress = progress || null;
    return loadImage(file).then(function (img) {
      return getWorker().then(function (w) {
        return recognizePass(w, preprocess(img, false), "6").then(function (a) {
          if (isConvincing(a)) return a;
          var target = a.h > 4 ? 40 / a.h : 1.6;
          var extra = Math.max(1.25, Math.min(2.4, target));
          return recognizePass(w, preprocess(img, false, extra), "6").then(function (b) {
            var better = b.score > a.score ? b : a;
            if (isConvincing(better)) return better;
            // Neither pass is convincing: the last card is binarisation, which
            // under very uneven light sometimes recovers what greyscale misses.
            return recognizePass(w, preprocess(img, true, extra), "6").then(function (c) {
              return c.score > better.score ? c : better;
            }, function () { return better; });
          }, function () { return a; });
        });
      });
    }).then(function (r) { onProgress = null; return r; },
            function (e) { onProgress = null; throw e; });
  }

  return {
    readPhoto: readPhoto,
    fromText: fromText,
    fromData: fromData,
    parseNumber: parseNumber,
    rowsFromText: rowsFromText,
    preprocess: preprocess
  };
})();

if (typeof module !== "undefined" && module.exports) module.exports = NC;
