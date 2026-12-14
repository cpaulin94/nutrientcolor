/* NutrientColor UI: turns protein, carbohydrate and fat grams per 100 g into
   a colour swatch, a direction glyph and a calorie bar, and keeps a short
   saved list in localStorage. Label reading lives in ocr.js (global NC). */

(function () {
  "use strict";

  // Glyph axes in degrees for protein, carbohydrate and fat (SVG y points down):
  // protein at the top, carbohydrate lower left, fat lower right.
  var AXES = [-90, 150, 30], DEG = Math.PI / 180, RADIUS = 24;

  // Energy density at which the colour reaches full saturation (kcal / 100 g).
  var FULL_SCALE_KCAL = 400;
  // Calorie bar full width: pure fat, 9 kcal x 100 g.
  var BAR_MAX_KCAL = 900;

  var STORAGE_KEY = "nutrientcolor";
  var LEGACY_STORAGE_KEY = "macrocolore";   // key used by earlier versions
  var MAX_SAVED = 40;

  function $(id) { return document.getElementById(id); }

  function compute(P, C, F) {
    var k = [4 * P, 4 * C, 9 * F], K = k[0] + k[1] + k[2];
    var mx = Math.max(k[0], k[1], k[2]);
    var M = K / FULL_SCALE_KCAL, Mc = Math.min(1, M);
    var t = k.map(function (v) { return mx > 0 ? 255 * v / mx : 0; });
    // Hue from the energy split (R protein, G carbohydrate, B fat), blended
    // towards neutral grey as energy density drops.
    var rgb = t.map(function (v) {
      return Math.max(0, Math.min(255, Math.round(Mc * v + (1 - Mc) * 128)));
    });
    var pure = t.map(function (v) { return Math.round(v * 0.85); });
    var x = 0, y = 0;
    if (K > 0) {
      k.forEach(function (q, i) {
        var w = q / K;
        x += w * Math.cos(AXES[i] * DEG);
        y += w * Math.sin(AXES[i] * DEG);
      });
    }
    var m = Math.sqrt(x * x + y * y);
    return { K: K, M: M, rgb: rgb, pure: pure,
             ux: m > 0.01 ? x / m : 0, uy: m > 0.01 ? y / m : 0, ok: m > 0.01 };
  }

  function glyph(r, size) {
    var col = "rgb(" + r.pure.join(",") + ")";
    var L = Math.max(Math.min(1, r.M) * RADIUS, 3);
    var s = '<svg viewBox="0 0 64 64" width="' + size + '" height="' + size + '" aria-hidden="true">' +
            '<circle cx="32" cy="32" r="24" fill="none" stroke="var(--bd)" stroke-width="0.8"/>';
    for (var i = 0; i < 3; i++) {
      var a = AXES[i] * DEG;
      s += '<circle cx="' + (32 + Math.cos(a) * 24).toFixed(1) + '" cy="' +
           (32 + Math.sin(a) * 24).toFixed(1) + '" r="1.6" fill="var(--tx3)"/>';
    }
    if (r.ok) {
      s += '<line x1="32" y1="32" x2="' + (32 + r.ux * RADIUS).toFixed(1) + '" y2="' +
           (32 + r.uy * RADIUS).toFixed(1) + '" stroke="' + col + '" stroke-width="1.6" opacity="0.45"/>';
      s += '<line x1="32" y1="32" x2="' + (32 + r.ux * L).toFixed(1) + '" y2="' +
           (32 + r.uy * L).toFixed(1) + '" stroke="' + col + '" stroke-width="5" stroke-linecap="round"/>';
    } else {
      s += '<circle cx="32" cy="32" r="3" fill="var(--tx3)"/>';
    }
    return s + "</svg>";
  }

  function fmt(x) { return String(Math.round(x * 10) / 10); }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function barWidth(K) { return Math.min(100, Math.round(K / BAR_MAX_KCAL * 100)) + "%"; }

  function show(P, C, F, name) {
    var r = compute(P, C, F);
    $("sw").style.background = "rgb(" + r.rgb.join(",") + ")";
    $("gl").innerHTML = glyph(r, 64);
    $("onm").textContent = name || "Untitled";
    $("omc").textContent = "P " + fmt(P) + " · C " + fmt(C) + " · F " + fmt(F);
    $("obar").style.width = barWidth(r.K);
    $("okv").textContent = Math.round(r.K) + " kcal";
    $("oinfo").textContent = "M = " + Math.round(r.M * 100) / 100 +
      (r.M > 1 ? " · off scale, colour saturated" : " · within scale");
    return r;
  }

  function readForm() {
    return {
      P: parseFloat($("p").value) || 0,
      C: parseFloat($("c").value) || 0,
      F: parseFloat($("f").value) || 0,
      name: $("name").value.trim()
    };
  }

  /* ----------------------------------------------------------- saved list */

  // Earlier versions stored {P, C, G, nome}; normalise to {P, C, F, name}.
  function normaliseEntry(v) {
    return {
      P: +v.P || 0,
      C: +v.C || 0,
      F: +(v.F != null ? v.F : v.G) || 0,
      name: String(v.name != null ? v.name : (v.nome || ""))
    };
  }

  function loadList() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
      var items = JSON.parse(raw || "[]");
      return Array.isArray(items) ? items.map(normaliseEntry) : [];
    } catch (e) {
      return [];
    }
  }

  function storeList(items) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(items)); } catch (e) { /* storage full or disabled */ }
  }

  var list = loadList();

  function renderList() {
    var h = $("hist");
    if (!list.length) { h.innerHTML = '<p class="hint">Nothing saved yet.</p>'; return; }
    h.innerHTML = list.map(function (v) {
      var r = compute(v.P, v.C, v.F);
      return '<div class="hist res">' +
        '<div class="sw" style="background:rgb(' + r.rgb.join(",") + ')"></div>' +
        '<div class="gl">' + glyph(r, 44) + "</div>" +
        '<div class="meta"><p class="nm">' + escapeHtml(v.name || "Untitled") + "</p>" +
        '<p class="mc">P ' + fmt(v.P) + " · C " + fmt(v.C) + " · F " + fmt(v.F) + "</p>" +
        '<div class="bar"><div class="tr"><div style="width:' + barWidth(r.K) + '"></div></div>' +
        '<span class="kv">' + Math.round(r.K) + " kcal</span></div></div></div>";
    }).join("");
  }

  /* --------------------------------------------------------------- status */

  var statusEl = $("status");
  function setStatus(text, warn) {
    statusEl.textContent = text;
    statusEl.className = warn ? "st warn" : "st";
  }

  /* --------------------------------------------------------------- events */

  $("calc").onclick = function () {
    var v = readForm();
    show(v.P, v.C, v.F, v.name);
  };

  $("save").onclick = function () {
    var v = readForm();
    if (v.P + v.C + v.F <= 0) { setStatus("Enter at least one value."); return; }
    list.unshift(v);
    list = list.slice(0, MAX_SAVED);
    storeList(list);
    renderList();
    show(v.P, v.C, v.F, v.name);
  };

  $("shot").onclick = function () { $("file").click(); };

  $("file").onchange = function (e) {
    var file = e.target.files && e.target.files[0];
    e.target.value = "";                      // allow picking the same photo again
    if (!file) return;
    if (typeof Tesseract === "undefined" || typeof NC === "undefined" ||
        typeof NC.readPhoto !== "function") {
      setStatus("Label reader unavailable. Enter the values manually.");
      return;
    }
    setStatus("Preparing image…");
    NC.readPhoto(file, function (m) {
      var pct = Math.round((m.progress || 0) * 100);
      if (m.status && m.status.indexOf("loading") === 0) setStatus("Downloading model… " + pct + "%");
      else if (m.status === "recognizing text") setStatus("Reading label… " + pct + "%");
    }).then(function (r) {
      var fields = { P: "p", C: "c", F: "f" };
      var names = { P: "protein", C: "carbohydrate", F: "fat" };
      var found = [];
      ["P", "C", "F"].forEach(function (k) {
        if (r[k] !== null) { $(fields[k]).value = r[k]; found.push(names[k]); }
      });
      if (!found.length) {
        setStatus("No values found in the photo. Enter them manually.", true);
        return;
      }
      var q = readForm();
      show(q.P, q.C, q.F, q.name);
      var msg = [found.length === 3 ? "All three values read."
                                    : "Only read: " + found.join(", ") + "."];
      if (r.kcal) msg.push("The label declares " + r.kcal + " kcal.");
      r.warnings.forEach(function (w) { msg.push("Warning: " + w + "."); });
      msg.push("Check the numbers before saving.");
      setStatus(msg.join(" "), r.warnings.length > 0 || found.length < 3);
    }).catch(function () {
      setStatus("Reading failed. Enter the values manually.", true);
    });
  };

  renderList();

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(function () { /* offline support is optional */ });
    });
  }
})();
