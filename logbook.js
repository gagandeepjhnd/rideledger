/* RideLedger logbook import: reads a Logmate "vehicle usage" export (CSV or Excel) on the device.
   Only dates, times and odometer readings are kept; start and end addresses are not stored. */
"use strict";
(function (g) {
  const XLSX_URL = g.RL_XLSX_URL || "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
  let loading = null;
  function loadXlsx() {
    if (g.XLSX) return Promise.resolve(g.XLSX);
    if (!loading) {
      loading = new Promise((res, rej) => {
        const s = document.createElement("script");
        s.src = XLSX_URL; s.onload = () => res(g.XLSX); s.onerror = () => rej(new Error("Could not load the Excel reader"));
        document.head.appendChild(s);
      });
      loading.catch(() => { loading = null; });
    }
    return loading;
  }

  // Small CSV parser (quotes, commas and new lines inside quotes).
  function parseCsv(text) {
    const rows = []; let row = [], cell = "", q = false;
    text = text.replace(/^\ufeff/, "");
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') q = false;
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(cell); rows.push(row); row = []; cell = "";
      } else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  async function readFile(file) {
    if (/\.csv$/i.test(file.name) || /csv|text/.test(file.type)) return [parseCsv(await file.text())];
    const X = await loadXlsx();
    const wb = X.read(new Uint8Array(await file.arrayBuffer()), { type: "array" });
    return wb.SheetNames.map(n => X.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: "" }));
  }

  const pad = n => String(n).padStart(2, "0");
  // Accepts ISO text with an offset (Logmate), "YYYY-MM-DD HH:MM", or an Excel serial number.
  function toIso(v) {
    if (typeof v === "number" && isFinite(v)) {
      const d = new Date(Math.round((v - 25569) * 864e5));
      return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()) + "T" + pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes()) + ":00";
    }
    const s = String(v || "").trim();
    const m = s.match(/^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d(?::\d\d(?:\.\d+)?)?)(Z|[+-]\d\d:?\d\d)?/);
    return m ? m[1] + "T" + m[2] + (m[3] || "") : null;
  }
  const hoursBetween = (a, b) => { const x = Date.parse(a), y = Date.parse(b); return isFinite(x) && isFinite(y) && y > x ? (y - x) / 36e5 : 0; };

  /* Finds the logbook table in the sheets and turns it into trips. */
  function parseSheets(sheets) {
    for (const rows of sheets) {
      const hi = rows.findIndex(r => r.some(c => String(c).trim().toLowerCase() === "vehicle_odometer_start"));
      if (hi < 0) continue;
      const head = rows[hi].map(c => String(c).trim().toLowerCase());
      const col = n => head.indexOf(n);
      const cReg = col("vehicle_registration"), cS = col("started_at"), cE = col("ended_at"), cOs = col("vehicle_odometer_start"), cOe = col("vehicle_odometer_end");
      if (cS < 0 || cOs < 0 || cOe < 0) continue;
      const trips = [];
      rows.slice(hi + 1).forEach(r => {
        const start = toIso(r[cS]); if (!start) return;
        const os = parseFloat(r[cOs]), oe = parseFloat(r[cOe]);
        if (!isFinite(os) || !isFinite(oe)) return;
        const end = cE >= 0 ? toIso(r[cE]) : null;
        const reg = cReg >= 0 ? String(r[cReg] || "").trim().toUpperCase().slice(0, 12) : "";
        trips.push({ src: "log:" + reg + ":" + start, reg, date: start.slice(0, 10), start, end, odoStart: os, odoEnd: oe, km: oe - os, hours: Math.round(hoursBetween(start, end) * 100) / 100 });
      });
      trips.sort((a, b) => a.start.localeCompare(b.start));
      // Readings that go backwards are typing errors. Suggest the distance up to the next trip's start reading.
      const problems = [];
      trips.forEach((t, i) => {
        if (t.km >= 0) return;
        const next = trips.slice(i + 1).find(n => n.reg === t.reg);
        const fix = next && next.odoStart > t.odoStart ? next.odoStart - t.odoStart : null;
        problems.push({ src: t.src, date: t.date, odoStart: t.odoStart, odoEnd: t.odoEnd, fix });
      });
      return { trips, problems };
    }
    return null;
  }

  g.RLLog = { readFile, parseCsv, parseSheets, loadXlsx };
})(typeof window !== "undefined" ? window : globalThis);
