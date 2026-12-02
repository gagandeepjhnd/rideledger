/* RideLedger statement import: reads Uber, DiDi and Bolt PDF summaries on the device.
   The PDF is never uploaded. pdf.js (the reader library) is loaded from cdnjs the first time it is needed. */
"use strict";
(function (g) {
  const PDFJS = g.RL_PDFJS_BASE || "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/";
  let loading = null;

  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = src; s.onload = res; s.onerror = () => rej(new Error("Could not load " + src));
      document.head.appendChild(s);
    });
  }
  // Loading the worker as a normal script lets pdf.js run on the main thread (no Web Worker needed).
  function loadPdfJs() {
    if (!loading) {
      loading = loadScript(PDFJS + "pdf.min.js")
        .then(() => loadScript(PDFJS + "pdf.worker.min.js"))
        .then(() => { g.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.js"; return g.pdfjsLib; });
      loading.catch(() => { loading = null; });
    }
    return loading;
  }

  /* Turn pdf.js text items into lines. `rows` keeps each line whole; `cols` lists the left half of the
     page first and then the right half, which suits two-column statements (DiDi, Bolt). */
  function pageText(items, width) {
    const rows = [];
    items.forEach(it => {
      if (!it.str || !it.str.trim()) return;
      const x = it.transform[4], y = it.transform[5];
      let r = rows.find(r => Math.abs(r.y - y) < 3);
      if (!r) { r = { y, items: [] }; rows.push(r); }
      r.items.push({ x, s: it.str.trim() });
    });
    rows.sort((a, b) => b.y - a.y);
    rows.forEach(r => r.items.sort((a, b) => a.x - b.x));
    const mid = width / 2;
    const join = list => list.map(i => i.s).join(" ");
    const left = [], right = [];
    rows.forEach(r => {
      const L = r.items.filter(i => i.x < mid), R = r.items.filter(i => i.x >= mid);
      if (L.length) left.push(join(L));
      if (R.length) right.push(join(R));
    });
    return { rows: rows.map(r => join(r.items)).join("\n"), cols: left.join("\n") + "\n" + right.join("\n") };
  }

  async function readPdf(file, lib) {
    lib = lib || await loadPdfJs();
    const data = new Uint8Array(await file.arrayBuffer());
    const doc = await lib.getDocument({ data, isEvalSupported: false }).promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const p = await doc.getPage(i);
      const tc = await p.getTextContent();
      pages.push(pageText(tc.items, p.view[2]));
    }
    return pages;
  }

  /* ---------- helpers ---------- */
  const NUM = "(-?[\\d,]+(?:\\.\\d+)?)";
  const MONEY = "(?:NZ)?\\$\\s?" + NUM;
  const toNum = s => parseFloat(String(s).replace(/,/g, "")) || 0;
  const r2 = n => Math.round(n * 100) / 100;
  // amount on the same line as the label
  function amt(text, label) {
    const m = text.match(new RegExp(label + "[^\\n$]{0,60}?" + MONEY, "i"));
    return m ? toNum(m[1]) : null;
  }
  // amount within the next couple of lines (labels that wrap)
  function amtNear(text, label) {
    const m = text.match(new RegExp(label + "[^$]{0,120}?" + MONEY, "i"));
    return m ? toNum(m[1]) : null;
  }
  // the TOTAL that follows a section heading
  function sectionTotal(text, heading) {
    const m = text.match(new RegExp(heading + "[\\s\\S]*?\\bTOTAL\\b[^\\n$]{0,20}" + MONEY, "i"));
    return m ? toNum(m[1]) : null;
  }
  const lastDay = (y, m) => { const d = new Date(y, m, 0); return y + "-" + String(m).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
  const z = v => v == null ? 0 : v;

  /* ---------- Uber annual tax summary ---------- */
  function parseUber(pages) {
    const t = pages.map(p => p.rows).join("\n");
    if (!/Tax summary/i.test(t) || !/Uber/i.test(t)) return null;
    const fy = t.match(/FY\s*(\d{4})\s*\/\s*(\d{4})/);
    // Monthly summaries say e.g. "01-30 April 2026" or "1 April - 30 April 2026"
    const MON = "(January|February|March|April|May|June|July|August|September|October|November|December)";
    const mm = t.match(new RegExp("(\\d{1,2})\\s*-\\s*(\\d{1,2})\\s+" + MON + "\\s+(\\d{4})", "i")) ||
      t.match(new RegExp("(\\d{1,2})\\s+" + MON + "\\s*-\\s*(\\d{1,2})\\s+" + MON + "\\s+(\\d{4})", "i"));
    let period, date, key;
    if (fy) { period = "FY " + fy[1] + "/" + fy[2]; date = fy[2] + "-03-31"; key = ":" + period; }
    else if (mm) {
      const monName = mm.length === 5 ? mm[3] : mm[4], y = +mm[mm.length - 1];
      const m = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"].indexOf(monName.toLowerCase()) + 1;
      date = lastDay(y, m); period = y + "-" + String(m).padStart(2, "0"); key = "-month:" + period;
    } else return { warnings: ["Found an Uber tax summary but could not read its period."], records: [] };
    const transport = amt(t, "Total Transportation income");
    const deductions = amt(t, "Total Potential Tax Deductions");
    if (transport == null || deductions == null) return { warnings: ["Found an Uber tax summary but could not read its totals."], records: [] };
    const misc = z(amt(t, "Miscellaneous"));
    const tips = z(amt(t, "\\bTips\\b"));
    const gst = z(amt(t, "GST flat\\s*-\\s*rate credit"));
    const delFee = z(amt(t, "Delivery fee"));
    const delInc = z(amt(t, "Delivery incentives"));
    const delTotal = amt(t, "Total Delivery income");
    const otherTotal = amt(t, "Total Other Income");
    const km = (t.match(/On Trip Mileage[^\d\n]*([\d,.]+)\s*km/i) || t.match(/([\d,.]+)\s*km\b/i) || [])[1];
    const trips = (t.match(/[\d,.]+\s*km\s+([\d,]+)\s+\$/i) || [])[1];
    const warnings = [];
    const kind = fy ? "tax summary " : "monthly tax summary ";
    if (otherTotal != null && Math.abs(otherTotal - misc - tips) > 0.05) warnings.push("Uber: other income lines do not add up to the total shown (" + otherTotal + ").");
    const records = [{
      src: "uber" + key, app: "Uber", date, period,
      fares: r2(transport + misc), tips, bonus: 0, other: gst, fees: deductions,
      km: km ? toNum(km) : 0, trips: trips ? toNum(trips) : 0,
      note: "Uber " + kind + period + (fy ? " (yearly total" : " (") + "fees include service fee and tolls/airport charges)"
    }];
    const del = delTotal != null ? delTotal : delFee + delInc;
    if (del > 0) {
      const fee = delTotal != null && Math.abs(delFee + delInc - delTotal) > 0.05 ? delTotal - delInc : delFee;
      records.push({ src: "ubereats" + key, app: "Uber Eats", date, period, fares: r2(fee), tips: 0, bonus: delInc, other: 0, fees: 0, km: 0, trips: 0,
        note: "Uber " + kind + period + " (delivery part; distance and trips are counted under Uber)" });
    }
    return { records, warnings };
  }

  /* ---------- DiDi monthly summary ---------- */
  function parseDidi(pages) {
    const records = [], warnings = [];
    pages.forEach(p => {
      const t = p.cols;
      const h = t.match(/Summary for the Period\s+(\d{1,2})\s*\/\s*(\d{4})/i);
      if (!h || !/DiDi/i.test(t)) return;
      const m = +h[1], y = +h[2];
      const key = y + "-" + String(m).padStart(2, "0");
      const income = amtNear(t, "\\bINCOME\\b\\s*(?:\\(After GST payment\\))?");
      const netFares = amt(t, "Net Rider Fares");
      if (income == null || netFares == null) { warnings.push("DiDi " + key + ": could not read the income lines, skipped."); return; }
      const booking = z(amt(t, "\\nBooking Fee"));
      const tolls = z(amt(t, "\\nTolls"));
      const airport = z(amt(t, "\\nAirport Fee"));
      const cancel = z(amt(t, "Cancellation Fee"));
      const incentive = z(amt(t, "Fare incentive"));
      const tips = z(amt(t, "\\nTips?\\b"));
      const gst = z(amtNear(t, "GST credit due to the flat\\s*-\\s*rate"));
      const fares = r2(netFares + booking + tolls + airport + cancel);
      // Everything taken off (DiDi fee, booking fee, tolls passed on, 15% GST retained) is the gap to the final income.
      const fees = r2(fares + tips + incentive + gst - income);
      const km = (t.match(/ON TRIP DISTANCE[^\d]{0,40}([\d,.]+)\s*Km/i) || [])[1];
      const trips = (t.match(/TRIP NO\.?[^\d]{0,40}(\d+)/i) || [])[1];
      if (fees < 0) warnings.push("DiDi " + key + ": deductions came out negative, please check this month.");
      records.push({ src: "didi:" + key, app: "DiDi", date: lastDay(y, m), period: key, fares, tips, bonus: incentive, other: gst, fees,
        km: km ? toNum(km) : 0, trips: trips ? toNum(trips) : 0, note: "DiDi summary " + key + " (fees include DiDi fee and 15% GST retained)" });
    });
    return records.length || warnings.length ? { records, warnings } : null;
  }

  /* ---------- Bolt monthly summary ---------- */
  function parseBolt(pages) {
    const records = [], warnings = [];
    pages.forEach(p => {
      const t = p.cols;
      const D = "(\\d{4})\\s*-\\s*(\\d\\d)\\s*-\\s*(\\d\\d)";
      const hm = p.rows.match(new RegExp("summary for the period\\s+" + D + "\\s*-\\s*" + D, "i"));
      if (!hm || !/Bolt/i.test(p.rows)) return;
      const h = [hm[0], hm[1] + "-" + hm[2] + "-" + hm[3], hm[4] + "-" + hm[5] + "-" + hm[6]];
      const key = h[1].slice(0, 7);
      const fares = sectionTotal(t, "FARE BREAKDOWN");
      const otherTotal = z(sectionTotal(t, "OTHER INCOME BREAKDOWN"));
      const fees = z(sectionTotal(t, "OTHER POTENTIAL DEDUCTIONS"));
      if (fares == null) { warnings.push("Bolt " + key + ": could not read the fare total, skipped."); return; }
      const tips = z(amt(t, "\\nTips?\\b"));
      const gst = z(amt(t, "GST flat\\s*-\\s*rate credits?"));
      const bonus = r2(otherTotal - tips - gst);
      const km = (t.match(/On trip mileage[^\d\n]*([\d,.]+)\s*km/i) || [])[1];
      records.push({ src: "bolt:" + key, app: "Bolt", date: h[2], period: h[1] + " to " + h[2], fares, tips, bonus, other: gst, fees,
        km: km ? toNum(km) : 0, trips: 0, note: "Bolt monthly summary " + key });
    });
    return records.length || warnings.length ? { records, warnings } : null;
  }

  function parse(pages) {
    for (const fn of [parseUber, parseDidi, parseBolt]) {
      const r = fn(pages);
      if (r) return r;
    }
    return { records: [], warnings: ["This PDF does not look like an Uber tax summary, a DiDi monthly summary or a Bolt monthly summary."] };
  }

  g.RLImport = { readPdf, parse, pageText, loadPdfJs };
})(typeof window !== "undefined" ? window : globalThis);
