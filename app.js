/* RideLedger: rideshare profit and loss across multiple apps. All data stays on the device (localStorage). */
"use strict";
(function () {
  const APP_VERSION = "1.6.1";
  const KEY = "rideledger.v1";
  const MAX_APPS = 8;
  const CATEGORIES = ["Fuel", "EV charging", "Car wash / cleaning", "Maintenance / repairs", "Tyres",
    "Insurance", "Registration / WOF / RUC", "Vehicle lease / loan", "Phone and data", "Tolls", "Parking",
    "Fines", "Water / snacks for riders", "Accounting / fees", "Other"];
  const DEFAULT_APPS = ["Uber", "Uber Eats", "DiDi", "Bolt", "Ola", "DoorDash"];

  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = v => { const n = parseFloat(String(v == null ? "" : v).replace(/[^0-9.\-]/g, "")); return isFinite(n) ? n : 0; };
  const round2 = n => Math.round(n * 100) / 100;

  /* ---------- dates (local, YYYY-MM-DD) ---------- */
  const pad = n => String(n).padStart(2, "0");
  const ymd = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  const parse = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const today = () => ymd(new Date());
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const fmtDate = (s, opts) => parse(s).toLocaleDateString(undefined, opts || { weekday: "short", day: "numeric", month: "short" });

  /* ---------- state ---------- */
  function fresh() {
    return {
      settings: { currency: "$", unit: "km", taxPct: 20, costPerKm: 0, theme: "auto", period: "month", from: "", to: "",
        vehMethod: "none", vehFuel: "petrol", vehOwn: 0, vehExclude: true, yearKm: {} },
      apps: DEFAULT_APPS.map((name, i) => ({ id: uid() + i, name, slot: i + 1, hidden: false })),
      earnings: [],
      expenses: [],
      logs: []
    };
  }
  let S;
  try { S = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { S = null; }
  if (!S || !Array.isArray(S.apps)) S = fresh();
  function normalise() {
    const raw = S.settings || {};
    S.settings = Object.assign(fresh().settings, raw);
    // older versions had a single "running cost per km" setting
    if (!raw.vehMethod && num(raw.costPerKm) > 0) { S.settings.vehMethod = "own"; S.settings.vehOwn = num(raw.costPerKm); }
    if (!S.settings.yearKm || typeof S.settings.yearKm !== "object") S.settings.yearKm = {};
    S.earnings = S.earnings || []; S.expenses = S.expenses || []; S.logs = Array.isArray(S.logs) ? S.logs : [];
  }
  normalise();

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(S)); ghQueue(); return true; }
    catch (e) { toast("Could not save. Storage may be full or blocked."); return false; }
  }

  /* ---------- online copy in a private GitHub repository ----------
     The token lives only in this browser (its own storage key). It is never put in backups, CSV or the synced file. */
  const GH_KEY = "rideledger.gh", GH_FILE = "rideledger.json";
  let GH = {};
  try { GH = JSON.parse(localStorage.getItem(GH_KEY) || "{}") || {}; } catch (e) { GH = {}; }
  const ghStore = () => { try { localStorage.setItem(GH_KEY, JSON.stringify(GH)); } catch (e) { /* ignore */ } };
  const ghReady = () => /^[\w.-]+\/[\w.-]+$/.test(GH.repo || "") && !!GH.token;
  const ghHeaders = () => ({ Authorization: "Bearer " + GH.token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" });
  const ghUrl = () => "https://api.github.com/repos/" + GH.repo + "/contents/" + GH_FILE;
  const b64enc = str => { const b = new TextEncoder().encode(str); let bin = ""; for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(bin); };
  const b64dec = b => new TextDecoder().decode(Uint8Array.from(atob(String(b).replace(/\s/g, "")), c => c.charCodeAt(0)));
  function ghMsg(t, bad) { const el = document.getElementById("ghStatus"); if (!el) return; el.textContent = t; el.classList.toggle("neg", !!bad); }
  function ghErr(r) {
    return r.status === 401 ? "GitHub did not accept this token. It may be incomplete (copy the whole token, it is about 93 characters and starts with github_pat_), deleted, or past its expiry date. Make a new token and paste it again." :
      r.status === 403 ? "The token is not allowed to write here. Give it Contents: Read and write for this repository." :
      r.status === 404 ? "Repository not found. Check the name, and that the token was made for this repository." : "GitHub error " + r.status + ".";
  }
  let ghBusy = false, ghAgain = false, ghTimer = null, ghPause = false;
  async function ghSave(quiet) {
    if (!ghReady()) { if (!quiet) ghMsg("Enter the repository and token first.", true); return false; }
    if (ghBusy) { ghAgain = true; return false; }
    ghBusy = true;
    try {
      let sha = GH.sha;
      if (!sha) {
        const g = await fetch(ghUrl(), { headers: ghHeaders(), cache: "no-store" });
        if (g.ok) sha = (await g.json()).sha; else if (g.status !== 404) { ghMsg(ghErr(g), true); return false; }
      }
      const body = { message: "RideLedger data " + new Date().toISOString().slice(0, 16).replace("T", " "), content: b64enc(JSON.stringify(S, null, 1)) };
      if (sha) body.sha = sha;
      const r = await fetch(ghUrl(), { method: "PUT", headers: ghHeaders(), body: JSON.stringify(body) });
      if (r.status === 409 || r.status === 422) {
        GH.sha = null; ghStore();
        ghMsg("The online copy was changed on another phone. Tap Load from GitHub to get it, or Save to GitHub to overwrite it with this phone's data.", true);
        return false;
      }
      if (!r.ok) { ghMsg(ghErr(r), true); return false; }
      const j = await r.json();
      GH.sha = j.content && j.content.sha; GH.savedAt = new Date().toISOString(); ghStore();
      ghMsg("Saved online " + new Date().toLocaleString() + ".");
      return true;
    } catch (e) {
      ghMsg("Could not reach GitHub. Check the internet connection." + (location.hostname.endsWith("claude.ai") || location.hostname.includes("claudeusercontent") ? " (Online sync only works on your own hosted copy of the app.)" : ""), true);
      return false;
    } finally {
      ghBusy = false;
      if (ghAgain) { ghAgain = false; ghQueue(); }
    }
  }
  function ghQueue() {
    if (ghPause || !GH.auto || !ghReady()) return;
    if (!S.earnings.length && !S.expenses.length && !S.logs.length) return; // never overwrite the online copy with an empty app
    clearTimeout(ghTimer);
    ghMsg("Saving online…");
    ghTimer = setTimeout(() => ghSave(true), 3000);
  }
  async function ghLoad() {
    if (!ghReady()) { ghMsg("Enter the repository and token first.", true); return; }
    ghMsg("Loading…");
    try {
      const r = await fetch(ghUrl(), { headers: ghHeaders(), cache: "no-store" });
      if (r.status === 404) { ghMsg("Nothing saved in " + GH.repo + " yet. Tap Save to GitHub first.", true); return; }
      if (!r.ok) { ghMsg(ghErr(r), true); return; }
      const j = await r.json();
      let content = j.content;
      if (!content && j.git_url) content = (await (await fetch(j.git_url, { headers: ghHeaders(), cache: "no-store" })).json()).content; // files over 1 MB
      const sha = j.sha;
      ghPause = true;
      const ok = await restoreFrom(b64dec(content));
      ghPause = false;
      if (ok) { GH.sha = sha; ghStore(); ghMsg("Loaded from GitHub " + new Date().toLocaleString() + "."); }
      else ghMsg("");
    } catch (e) { ghPause = false; ghMsg("Could not load from GitHub. Check the internet connection.", true); }
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  const appById = id => S.apps.find(a => a.id === id);
  const appName = id => id === "shared" ? "Shared (all apps)" : (appById(id) ? appById(id).name : "Deleted app");
  const appColor = id => { const a = appById(id); return a ? "var(--s" + a.slot + ")" : "var(--ink2)"; };
  const money = (n, sign) => {
    const s = S.settings.currency;
    const abs = Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return (n < 0 ? "−" : (sign && n > 0 ? "+" : "")) + s + abs;
  };
  const unit = () => S.settings.unit;

  /* ---------- period ---------- */
  function range() {
    const p = S.settings.period, now = new Date();
    const y = now.getFullYear(), m = now.getMonth();
    const monday = addDays(now, -((now.getDay() + 6) % 7));
    switch (p) {
      case "week": return [ymd(monday), ymd(addDays(monday, 6)), "This week"];
      case "lastweek": return [ymd(addDays(monday, -7)), ymd(addDays(monday, -1)), "Last week"];
      case "month": return [ymd(new Date(y, m, 1)), ymd(new Date(y, m + 1, 0)), now.toLocaleDateString(undefined, { month: "long", year: "numeric" })];
      case "lastmonth": { const d = new Date(y, m - 1, 1); return [ymd(d), ymd(new Date(y, m, 0)), d.toLocaleDateString(undefined, { month: "long", year: "numeric" })]; }
      case "lasttaxyear": { const sy = (m >= 3 ? y : y - 1) - 1; return [sy + "-04-01", (sy + 1) + "-03-31", "Tax year " + sy + "–" + String(sy + 1).slice(2)]; }
      case "taxyear": { const sy = m >= 3 ? y : y - 1; return [sy + "-04-01", (sy + 1) + "-03-31", "Tax year " + sy + "–" + String(sy + 1).slice(2)]; }
      case "year": return [y + "-01-01", y + "-12-31", String(y)];
      case "custom": {
        const f = S.settings.from || ymd(new Date(y, m, 1)), t = S.settings.to || today();
        return [f <= t ? f : t, f <= t ? t : f, fmtDate(f, { day: "numeric", month: "short", year: "numeric" }) + " to " + fmtDate(t, { day: "numeric", month: "short", year: "numeric" })];
      }
      default: {
        const all = S.earnings.concat(S.expenses, S.logs).map(x => x.date).sort();
        return [all[0] || today(), all[all.length - 1] || today(), "All time"];
      }
    }
  }
  const inRange = (r, d) => d >= r[0] && d <= r[1];
  const earnNet = e => num(e.fares) + num(e.tips) + num(e.bonus) + num(e.other) - num(e.fees);

  /* ---------- vehicle cost from the logbook ---------- */
  // IRD kilometre rates per km [Tier 1, Tier 2], by tax year start (2025 = 1 Apr 2025 to 31 Mar 2026).
  // Petrol, hybrid and electric from ird.govt.nz (published 3 June 2026). Diesel from third-party summaries of OS 19/04: check it.
  const KM_RATES = { 2025: { petrol: [1.20, 0.37], hybrid: [0.90, 0.24], electric: [1.22, 0.23], diesel: [1.30, 0.38] } };
  const FUELS = { petrol: "Petrol", hybrid: "Petrol hybrid", electric: "Electric", diesel: "Diesel" };
  const VEH_CATS = ["Fuel", "EV charging", "Car wash / cleaning", "Maintenance / repairs", "Tyres", "Insurance", "Registration / WOF / RUC", "Vehicle lease / loan"];
  const taxYearOf = d => { const y = +d.slice(0, 4); return +d.slice(5, 7) >= 4 ? y : y - 1; };
  const tyLabel = y => y + "–" + String(y + 1).slice(2);
  const validLog = l => num(l.km) >= 0;
  const fmtKm = n => Math.round(n).toLocaleString();
  function ratesFor(ty) {
    const ys = Object.keys(KM_RATES).map(Number).sort((a, b) => a - b);
    const use = KM_RATES[ty] ? ty : (ty > ys[ys.length - 1] ? ys[ys.length - 1] : ys[0]);
    return { year: use, exact: use === ty, r: KM_RATES[use][S.settings.vehFuel] || KM_RATES[use].petrol };
  }
  let yiCache = {};
  function yearInfo(ty) {
    if (yiCache[ty]) return yiCache[ty];
    const L = S.logs.filter(l => validLog(l) && taxYearOf(l.date) === ty);
    const bkm = L.reduce((a, l) => a + num(l.km), 0), hours = L.reduce((a, l) => a + num(l.hours), 0);
    const auto = L.length ? Math.max(...L.map(l => num(l.odoEnd))) - Math.min(...L.map(l => num(l.odoStart))) : 0;
    const set = num(S.settings.yearKm[ty]);
    const total = Math.max(set || auto, bkm);
    const pct = total ? bkm / total : 1;
    const rt = ratesFor(ty);
    const t1 = Math.min(bkm, Math.min(total, 14000) * pct), t2 = Math.max(0, bkm - t1);
    const m = S.settings.vehMethod;
    const claim = m === "ird" ? t1 * rt.r[0] + t2 * rt.r[1] : m === "own" ? bkm * num(S.settings.vehOwn) : 0;
    const dates = L.map(l => l.date).sort();
    return (yiCache[ty] = { ty, trips: L.length, bkm, hours, auto, set, total, pct, t1, t2, rt, claim, eff: bkm ? claim / bkm : 0, first: dates[0], last: dates[dates.length - 1] });
  }
  const covered = x => S.settings.vehMethod !== "none" && S.settings.vehExclude !== false && VEH_CATS.includes(x.category);
  const vehLabel = () => S.settings.vehMethod === "ird" ? "Vehicle cost (IRD km rate)" : "Vehicle cost (your rate per " + unit() + ")";

  /* ---------- calculations ---------- */
  function compute(r) {
    const E = S.earnings.filter(e => inRange(r, e.date));
    const X = S.expenses.filter(e => inRange(r, e.date));
    const LG = S.logs.filter(l => validLog(l) && inRange(r, l.date));
    const useLog = LG.length > 0;
    const own = S.settings.vehMethod === "own" ? num(S.settings.vehOwn) : 0;
    const t = { income: 0, gross: 0, gst: 0, fees: 0, hours: 0, km: 0, trips: 0, exp: 0, otherExp: 0, vehicle: 0, covered: 0, logKm: 0, logHours: 0, useLog };
    const per = {};
    const ensure = id => per[id] || (per[id] = { income: 0, gross: 0, gst: 0, fees: 0, direct: 0, shared: 0, km: 0, hours: 0, trips: 0 });
    E.forEach(e => {
      const n = earnNet(e), p = ensure(e.platformId);
      const gross = num(e.fares) + num(e.tips) + num(e.bonus);
      t.income += n; t.gross += gross; t.gst += num(e.other); t.fees += num(e.fees); t.hours += num(e.hours); t.km += num(e.km); t.trips += num(e.trips);
      p.income += n; p.gross += gross; p.gst += num(e.other); p.fees += num(e.fees); p.km += num(e.km); p.hours += num(e.hours); p.trips += num(e.trips);
      if (!useLog && own) { p.direct += num(e.km) * own; t.vehicle += num(e.km) * own; }
    });
    let shared = 0;
    if (useLog) {
      LG.forEach(l => { t.logKm += num(l.km); t.logHours += num(l.hours); t.vehicle += num(l.km) * yearInfo(taxYearOf(l.date)).eff; });
      shared += t.vehicle;
      if (t.logHours) t.hours = t.logHours;
    }
    t.dist = useLog ? t.logKm : t.km;
    const cats = {}, coveredCats = {};
    X.forEach(x => {
      const a = num(x.amount);
      if (covered(x)) { t.covered += a; coveredCats[x.category] = (coveredCats[x.category] || 0) + a; return; }
      t.otherExp += a; cats[x.category] = (cats[x.category] || 0) + a;
      if (x.platformId && x.platformId !== "shared" && appById(x.platformId)) ensure(x.platformId).direct += a;
      else shared += a;
    });
    if (t.vehicle) cats[vehLabel()] = t.vehicle;
    t.exp = t.otherExp + t.vehicle;
    const posIncome = Object.values(per).reduce((a, p) => a + Math.max(0, p.income), 0);
    let unallocated = 0;
    if (shared) {
      if (posIncome > 0) Object.values(per).forEach(p => { p.shared = shared * Math.max(0, p.income) / posIncome; });
      else unallocated = shared;
    }
    t.profit = t.income - t.exp;
    return { t, per, cats, coveredCats, unallocated, E, X, LG };
  }

  /* ---------- rendering: dashboard ---------- */
  function setVal(sel, text, cls) { const el = $(sel); el.textContent = text; el.className = el.className.replace(/\b(pos|neg)\b/g, "").trim() + (cls ? " " + cls : ""); }

  function renderDash() {
    const r = range(), c = compute(r), t = c.t;
    $("#periodLabel").textContent = r[2] + (t.hours ? " · " + Math.round(t.hours).toLocaleString() + " h " + (t.logHours ? "logged" : "online") : "");
    setVal("#netProfit", money(t.profit), t.profit > 0 ? "pos" : t.profit < 0 ? "neg" : "");
    const line = (label, v, cls, sign) => "<div class='wf " + (cls || "") + "'><span>" + label + "</span><b>" + money(v, sign) + "</b></div>";
    $("#flow").innerHTML =
      line("Earnings (fares, tips, bonuses)", t.gross) +
      (t.gst ? line("GST flat-rate credit", t.gst, "", true) : "") +
      (t.fees ? line("App fees and GST kept by apps", -t.fees) : "") +
      line("Paid to you", t.income, "sub") +
      line("Your expenses", -t.otherExp) +
      (t.vehicle ? line(vehLabel() + (t.useLog ? ", " + fmtKm(t.logKm) + " " + unit() : ""), -t.vehicle) : "") +
      line("Net profit", t.profit, "sub " + (t.profit < 0 ? "neg" : "")) +
      (t.covered ? "<p class='muted small'>Not counted: " + money(t.covered) + " of vehicle running costs you logged (" + esc(Object.keys(c.coveredCats).join(", ")) + "), because the per-" + esc(unit()) + " cost already covers them.</p>" : "");
    setVal("#sHour", t.hours ? money(t.profit / t.hours) : "–");
    $("#sDistLabel").textContent = "Profit per " + unit() + (t.useLog ? " driven" : " on trips");
    setVal("#sKm", t.dist ? money(t.profit / t.dist) : "–");
    setVal("#sTrips", t.trips ? String(t.trips) + (t.trips ? " · " + money(t.income / t.trips) + " avg" : "") : "–");
    setVal("#sTax", money(Math.max(0, t.profit) * num(S.settings.taxPct) / 100));
    renderChart(r);
    renderByApp(c);
    renderByCat(c);
    renderVeh(r, c);
  }

  function renderVeh(r, c) {
    const box = $("#veh");
    if (!S.logs.length) {
      box.innerHTML = "<p class='muted small'>Import your Logmate export (Add, then Import) to count business " + esc(unit()) + " and hours, and to claim vehicle costs per " + esc(unit()) + ".</p>";
      return;
    }
    const m = S.settings.vehMethod;
    let h = "";
    if (c.LG.length) h += "<p>This period: <b>" + fmtKm(c.t.logKm) + " " + esc(unit()) + "</b> over " + c.LG.length + " logged trips, " + Math.round(c.t.logHours).toLocaleString() + " h.</p>";
    else h += "<p class='muted small'>No logbook trips in this period.</p>";
    const years = Array.from(new Set(S.logs.filter(validLog).map(l => taxYearOf(l.date)))).filter(y => r[0] <= (y + 1) + "-03-31" && r[1] >= y + "-04-01").sort();
    years.forEach(ty => {
      const y = yearInfo(ty);
      const row = (k, v, cls) => "<tr class='" + (cls || "") + "'><td>" + k + "</td><td>" + v + "</td></tr>";
      h += "<h3>Tax year " + tyLabel(ty) + "</h3><div class='tablewrap'><table class='tbl'><tbody>" +
        row("Business " + esc(unit()) + " (logbook)", fmtKm(y.bkm)) +
        row("Total " + esc(unit()) + " driven (business and private)", fmtKm(y.total) + (y.set ? "" : "<div class='muted small'>odometer " + fmtDate(y.first, { day: "numeric", month: "short" }) + " to " + fmtDate(y.last, { day: "numeric", month: "short" }) + "</div>")) +
        row("Business use", (y.pct * 100).toFixed(1) + "%");
      if (m === "ird") {
        h += row("Tier 1: " + fmtKm(y.t1) + " × " + money(y.rt.r[0]), money(y.t1 * y.rt.r[0])) +
          row("Tier 2: " + fmtKm(y.t2) + " × " + money(y.rt.r[1]), money(y.t2 * y.rt.r[1]));
      } else if (m === "own") {
        h += row(fmtKm(y.bkm) + " × " + money(num(S.settings.vehOwn)), money(y.claim));
      }
      if (m !== "none") h += row("Vehicle cost for the year", money(y.claim), "total") + row("Average per " + esc(unit()), money(y.eff));
      h += "</tbody></table></div>";
      const notes = [];
      if (m === "ird") notes.push(FUELS[S.settings.vehFuel] + " rates for " + tyLabel(y.rt.year) + (y.rt.exact ? "" : " (IRD has not published " + tyLabel(ty) + " rates in this app yet; the newest are used)") + ". Tier 1 covers the business share of the first 14,000 " + esc(unit()) + " the car travels in the year.");
      if (!y.set && (y.first > ty + "-04-07" || y.last < (ty + 1) + "-03-24")) notes.push("The logbook does not cover the whole tax year. Enter the year's total " + esc(unit()) + " (from odometer readings on 1 April and 31 March) in Settings for an exact business share.");
      notes.forEach(n => { h += "<p class='muted small'>" + esc(n) + "</p>"; });
    });
    if (m === "none") h += "<p class='muted small'>Vehicle costs are not counted. Choose IRD kilometre rates or your own rate in Settings.</p>";
    const bad = S.logs.filter(l => !validLog(l)).length;
    if (bad) h += "<p class='neg small'>" + bad + " logbook trip" + (bad > 1 ? "s have" : " has") + " an end odometer lower than the start and " + (bad > 1 ? "are" : "is") + " left out. Import the logbook again to fix " + (bad > 1 ? "them" : "it") + ".</p>";
    box.innerHTML = h;
  }

  function renderByApp(c) {
    const ids = Object.keys(c.per);
    const box = $("#byApp");
    if (!ids.length && !c.unallocated) { box.innerHTML = '<div class="empty">No earnings in this period yet.</div>'; return; }
    const rows = ids.map(id => { const p = c.per[id]; return { id, p, cost: p.direct + p.shared, profit: p.income - p.direct - p.shared }; })
      .sort((a, b) => b.profit - a.profit);
    const maxAbs = Math.max(1, ...rows.map(x => Math.abs(x.profit)));
    let h = "";
    rows.forEach(x => {
      const bits = ["Earnings " + money(x.p.gross)];
      if (x.p.gst) bits.push("GST credit " + money(x.p.gst, true));
      if (x.p.fees) bits.push("App fees " + money(-x.p.fees));
      bits.push("Paid to you " + money(x.p.income));
      if (x.cost) bits.push("Expenses " + money(-x.cost));
      if (x.p.hours) bits.push(money(x.profit / x.p.hours) + "/h");
      if (x.p.km) bits.push(money(x.profit / x.p.km) + "/" + unit());
      h += "<div class='appline'><div class='top'><span><span class='dot' style='background:" + appColor(x.id) + "'></span>" + esc(appName(x.id)) + "</span><b class='" + (x.profit < 0 ? "neg" : "") + "'>" + money(x.profit) + "</b></div>" +
        "<div class='meter' aria-hidden='true'><i style='width:" + (Math.abs(x.profit) / maxAbs * 100).toFixed(1) + "%;background:" + (x.profit < 0 ? "var(--neg)" : appColor(x.id)) + "'></i></div>" +
        "<div class='muted small'>" + bits.map(esc).join(" · ") + "</div></div>";
    });
    if (c.unallocated) h += "<div class='appline'><div class='top'><span>Shared costs (no income to split)</span><b class='neg'>" + money(-c.unallocated) + "</b></div></div>";
    box.innerHTML = h;
  }

  function renderByCat(c) {
    const entries = Object.entries(c.cats).sort((a, b) => b[1] - a[1]);
    const tbl = $("#byCat");
    if (!entries.length && !Object.keys(c.coveredCats).length) { tbl.innerHTML = '<tr><td class="empty">No expenses in this period.</td></tr>'; return; }
    const total = entries.reduce((s, e) => s + e[1], 0) || 1;
    let h = "<thead><tr><th>Category</th><th>Amount</th><th>Share</th></tr></thead><tbody>";
    entries.forEach(([k, v]) => {
      h += "<tr><td>" + esc(k) + "<div class='meter' aria-hidden='true'><i style='width:" + (v / total * 100).toFixed(1) + "%;background:var(--s1)'></i></div></td><td>" +
        money(v) + "</td><td>" + Math.round(v / total * 100) + "%</td></tr>";
    });
    h += "<tr class='total'><td>Total</td><td>" + money(total) + "</td><td></td></tr>";
    Object.entries(c.coveredCats).forEach(([k, v]) => { h += "<tr class='muted'><td>" + esc(k) + "<div class='small'>covered by the per-" + esc(unit()) + " cost, not counted</div></td><td>" + money(v) + "</td><td>–</td></tr>"; });
    tbl.innerHTML = h + "</tbody>";
  }

  /* ---------- chart: net profit per day / week / month (diverging: blue profit, red loss) ---------- */
  function buckets(r) {
    const start = parse(r[0]), end = parse(r[1]);
    const days = Math.round((end - start) / 864e5) + 1;
    const out = [];
    if (days <= 35) {
      for (let i = 0; i < days; i++) { const d = addDays(start, i); out.push({ from: ymd(d), to: ymd(d), label: d.getDate() + "", long: fmtDate(ymd(d)) }); }
      return { mode: "day", list: out };
    }
    if (days <= 120) {
      let d = addDays(start, -((start.getDay() + 6) % 7));
      while (d <= end) { const e = addDays(d, 6); out.push({ from: ymd(d), to: ymd(e), label: d.getDate() + "/" + (d.getMonth() + 1), long: "Week of " + fmtDate(ymd(d)) }); d = addDays(d, 7); }
      return { mode: "week", list: out };
    }
    let d = new Date(start.getFullYear(), start.getMonth(), 1);
    while (d <= end) {
      const e = new Date(d.getFullYear(), d.getMonth() + 1, 0);
      out.push({ from: ymd(d), to: ymd(e), label: d.toLocaleDateString(undefined, { month: "short" }), long: d.toLocaleDateString(undefined, { month: "long", year: "numeric" }) });
      d = new Date(d.getFullYear(), d.getMonth() + 1, 1);
    }
    return { mode: "month", list: out };
  }

  function niceStep(max) {
    const raw = max / 3, p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
    const f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  }

  function renderChart(r) {
    const b = buckets(r);
    b.list.forEach(k => { const c = compute([k.from, k.to]).t; k.inc = c.income; k.exp = c.exp; k.net = c.profit; });
    $("#chartSub").textContent = "Net profit per " + b.mode + ". Blue is profit, red is loss. Tap a bar for details.";
    const el = $("#chart");
    if (!b.list.some(k => k.inc || k.exp)) { el.innerHTML = '<div class="empty">Add earnings or expenses to see your chart.</div>'; return; }
    const W = 640, H = 220, L = 52, R = 8, T = 10, B = 24;
    const maxV = Math.max(0, ...b.list.map(k => k.net)), minV = Math.min(0, ...b.list.map(k => k.net));
    const step = niceStep(Math.max(maxV - minV, 1));
    const top = Math.ceil(maxV / step) * step || (minV < 0 ? 0 : step), bot = Math.floor(minV / step) * step;
    const y = v => T + (top - v) / (top - bot || 1) * (H - T - B);
    const n = b.list.length, slot = (W - L - R) / n, bw = Math.max(2, Math.min(28, slot - 2));
    let s = '<svg viewBox="0 0 ' + W + " " + H + '" aria-hidden="true">';
    for (let v = bot; v <= top + 1e-9; v += step) {
      const yy = y(v).toFixed(1);
      s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + yy + '" y2="' + yy + '" stroke="' + (Math.abs(v) < 1e-9 ? "var(--axis)" : "var(--grid)") + '" stroke-width="1"/>';
      s += '<text x="' + (L - 6) + '" y="' + (+yy + 4) + '" text-anchor="end" font-size="11" fill="var(--ink2)">' + esc(shortMoney(v)) + "</text>";
    }
    const every = Math.ceil(n / 10);
    b.list.forEach((k, i) => {
      const cx = L + slot * i + slot / 2, x = cx - bw / 2;
      const y0 = y(0), y1 = y(k.net), h = Math.abs(y1 - y0);
      if (k.net) {
        const rad = Math.min(4, bw / 2, h);
        const up = k.net > 0, yt = up ? y1 : y0;
        // rounded at the data end, square at the baseline
        const d = up
          ? "M" + x + "," + y0 + "V" + (yt + rad) + "Q" + x + "," + yt + " " + (x + rad) + "," + yt + "H" + (x + bw - rad) + "Q" + (x + bw) + "," + yt + " " + (x + bw) + "," + (yt + rad) + "V" + y0 + "Z"
          : "M" + x + "," + y0 + "V" + (y1 - rad) + "Q" + x + "," + y1 + " " + (x + rad) + "," + y1 + "H" + (x + bw - rad) + "Q" + (x + bw) + "," + y1 + " " + (x + bw) + "," + (y1 - rad) + "V" + y0 + "Z";
        s += '<path d="' + d + '" fill="' + (up ? "var(--pos)" : "var(--neg)") + '"/>';
      }
      s += '<rect class="bar" data-i="' + i + '" x="' + (L + slot * i) + '" y="' + T + '" width="' + slot + '" height="' + (H - T - B) + '" fill="transparent"/>';
      if (i % every === 0) s += '<text x="' + cx + '" y="' + (H - 6) + '" text-anchor="middle" font-size="11" fill="var(--ink2)">' + esc(k.label) + "</text>";
    });
    s += "</svg>";
    el.innerHTML = s;
    el.setAttribute("aria-label", "Net profit per " + b.mode + " for " + r[2]);
    const tip = $("#tip");
    const show = ev => {
      const t = ev.target.closest(".bar"); if (!t) return;
      const k = b.list[+t.dataset.i];
      tip.innerHTML = "<b>" + esc(k.long) + "</b><br>Income " + esc(money(k.inc)) + "<br>Costs " + esc(money(k.exp)) + "<br>Profit <b>" + esc(money(k.net)) + "</b>";
      tip.hidden = false;
      const pt = ev.touches ? ev.touches[0] : ev;
      const w = tip.offsetWidth;
      tip.style.left = Math.min(window.innerWidth - w - 8, Math.max(8, pt.clientX - w / 2)) + "px";
      tip.style.top = Math.max(8, pt.clientY - tip.offsetHeight - 14) + "px";
    };
    el.onpointermove = show; el.onpointerdown = show;
    el.onpointerleave = () => { tip.hidden = true; };
  }
  function shortMoney(v) {
    const a = Math.abs(v), s = S.settings.currency;
    const t = a >= 1e6 ? round2(a / 1e6) + "m" : a >= 1e4 ? round2(a / 1e3) + "k" : String(round2(a));
    return (v < 0 ? "−" : "") + s + t;
  }
  document.addEventListener("scroll", () => { $("#tip").hidden = true; }, { passive: true });

  /* ---------- add / edit ---------- */
  function fillSelects() {
    const visible = S.apps.filter(a => !a.hidden);
    const opts = list => list.map(a => '<option value="' + esc(a.id) + '">' + esc(a.name) + "</option>").join("");
    const ef = $("#earnForm").platformId, cur = ef.value;
    ef.innerHTML = opts(visible);
    if (cur && visible.some(a => a.id === cur)) ef.value = cur;
    const xf = $("#expForm").platformId, cur2 = xf.value;
    xf.innerHTML = '<option value="shared">Shared (all apps)</option>' + opts(visible);
    if (cur2) xf.value = cur2;
    $("#expForm").category.innerHTML = CATEGORIES.map(c => "<option>" + esc(c) + "</option>").join("");
    $("#histApp").innerHTML = '<option value="all">All apps</option><option value="shared">Shared expenses</option>' + opts(S.apps);
  }

  function setMode(m) {
    $("#modeEarn").classList.toggle("on", m === "earn");
    $("#modeExp").classList.toggle("on", m === "exp");
    $("#modeImp").classList.toggle("on", m === "imp");
    $("#earnForm").hidden = m !== "earn";
    $("#expForm").hidden = m !== "exp";
    $("#impPanel").hidden = m !== "imp";
  }
  $("#modeEarn").onclick = () => setMode("earn");
  $("#modeExp").onclick = () => setMode("exp");
  $("#modeImp").onclick = () => setMode("imp");

  /* ---------- PDF statement import ---------- */
  let pending = [], pendingLog = null;
  const findApp = name => S.apps.find(a => a.name.toLowerCase() === String(name).toLowerCase());
  const impIncome = r => num(r.fares) + num(r.tips) + num(r.bonus) + num(r.other);
  $("#impFiles").onchange = async ev => {
    const files = Array.from(ev.target.files || []);
    ev.target.value = "";
    if (!files.length) return;
    const st = $("#impStatus");
    pending = []; $("#impTable").innerHTML = ""; $("#impGo").hidden = true;
    if (!window.RLImport) { st.textContent = "Import could not start. Reload the page and try again."; return; }
    st.textContent = "Reading " + files.length + " file" + (files.length > 1 ? "s" : "") + "…";
    const json = files.filter(f => /\.json$/i.test(f.name) || f.type === "application/json");
    if (json.length) { st.textContent = ""; for (const f of json) await restoreFrom(await f.text()); return; }
    const isSheet = f => /\.(csv|xlsx|xls)$/i.test(f.name);
    const warns = [], found = [];
    pendingLog = null;
    for (const f of files.filter(isSheet)) {
      try {
        const r = window.RLLog && window.RLLog.parseSheets(await window.RLLog.readFile(f));
        if (r && r.trips.length) pendingLog = r; else warns.push(f.name + ": no Logmate logbook found (looking for a vehicle_odometer_start column).");
      } catch (e) {
        warns.push(f.name + ": could not read this file" + (/load/i.test(String(e && e.message)) ? ". The Excel reader needs an internet connection the first time." : "."));
      }
    }
    for (const f of files.filter(f => !isSheet(f))) {
      try {
        const r = window.RLImport.parse(await window.RLImport.readPdf(f));
        found.push(...r.records); r.warnings.forEach(w => warns.push(f.name + ": " + w));
      } catch (e) {
        warns.push(f.name + ": could not read this PDF" + (/load/i.test(String(e && e.message)) ? ". The PDF reader needs an internet connection the first time." : "."));
      }
    }
    const bySrc = new Map(); found.forEach(r => bySrc.set(r.src, r));
    pending = Array.from(bySrc.values()).sort((a, b) => a.date.localeCompare(b.date) || a.app.localeCompare(b.app));
    // A yearly Uber summary and monthly ones for the same months would count the money twice.
    const taxYear = d => { const y = +d.slice(0, 4); return +d.slice(5, 7) >= 4 ? y : y - 1; };
    const all = S.earnings.concat(pending);
    const yearly = all.filter(e => /^uber(eats)?:FY/.test(e.src || ""));
    yearly.forEach(Y => {
      const ty = taxYear(Y.date);
      const months = all.filter(e => /^uber(eats)?-month:/.test(e.src || "") && taxYear(e.date) === ty);
      const w = "Uber " + ty + "–" + String(ty + 1).slice(2) + " has both a yearly summary and monthly figures, so those months would be counted twice. Delete the yearly Uber entry in History, or import only one kind.";
      if (months.length && pending.some(p => p === Y || months.includes(p)) && !warns.includes(w))
        warns.push(w);
    });
    renderImport(warns);
  };
  function renderImport(warns) {
    const st = $("#impStatus");
    st.innerHTML = (pending.length ? "<p>Found " + pending.length + " statement" + (pending.length > 1 ? "s" : "") + ". Check the figures, then tap Import.</p>" : pendingLog ? "" : "<p>Nothing to import found.</p>") +
      warns.map(w => "<p class='neg'>" + esc(w) + "</p>").join("");
    renderLogPreview();
    $("#impGo").hidden = !pending.length && !pendingLog;
    $("#impGo").textContent = "Import" + (pending.length ? " " + pending.length + " statement" + (pending.length > 1 ? "s" : "") : "") + (pending.length && pendingLog ? " and" : "") + (pendingLog ? " logbook" : "");
    if (!pending.length) { $("#impTable").innerHTML = ""; return; }
    let tot = { inc: 0, fees: 0 };
    let h = "<thead><tr><th>App</th><th>Period</th><th>Income</th><th>Fees</th><th>Net</th><th>" + esc(unit()) + "</th><th></th></tr></thead><tbody>";
    pending.forEach(r => {
      const inc = impIncome(r); tot.inc += inc; tot.fees += num(r.fees);
      const app = findApp(r.app);
      const exists = S.earnings.some(e => e.src === r.src);
      h += "<tr><td><span class='dot' style='background:" + (app ? "var(--s" + app.slot + ")" : "var(--ink2)") + "'></span>" + esc(r.app) + "</td><td>" + esc(r.period) +
        "</td><td>" + money(inc) + "</td><td>" + money(num(r.fees)) + "</td><td>" + money(inc - num(r.fees)) + "</td><td>" + (r.km ? esc(String(r.km)) : "–") +
        "</td><td class='muted'>" + (exists ? "Replaces" : "New") + "</td></tr>";
    });
    h += "<tr class='total'><td>Total</td><td></td><td>" + money(tot.inc) + "</td><td>" + money(tot.fees) + "</td><td>" + money(tot.inc - tot.fees) + "</td><td></td><td></td></tr></tbody>";
    $("#impTable").innerHTML = h;
  }
  function renderLogPreview() {
    const box = $("#impLog");
    if (!pendingLog) { box.innerHTML = ""; return; }
    const T = pendingLog.trips, ok = T.filter(validLog);
    const regs = Array.from(new Set(T.map(t => t.reg).filter(Boolean)));
    const km = ok.reduce((a, t) => a + t.km, 0), hrs = ok.reduce((a, t) => a + t.hours, 0);
    const existing = T.filter(t => S.logs.some(l => l.src === t.src)).length;
    let h = "<h3>Logmate logbook</h3><p>" + T.length + " trips" + (regs.length ? " for " + esc(regs.join(", ")) : "") + ", " + esc(fmtDate(T[0].date, { day: "numeric", month: "short", year: "numeric" })) + " to " +
      esc(fmtDate(T[T.length - 1].date, { day: "numeric", month: "short", year: "numeric" })) + ": <b>" + fmtKm(km) + " " + esc(unit()) + "</b>, " + Math.round(hrs).toLocaleString() + " h." +
      (existing ? " " + existing + " trips are already in the app and will be replaced." : "") + "</p>";
    pendingLog.problems.forEach((p, i) => {
      const what = esc(fmtDate(p.date, { day: "numeric", month: "short", year: "numeric" })) + ": the odometer goes from " + fmtKm(p.odoStart) + " back to " + fmtKm(p.odoEnd) + ".";
      h += p.fix != null
        ? "<label class='check'><input type='checkbox' data-fix='" + i + "' checked><span>" + what + " Count it as " + fmtKm(p.fix) + " " + esc(unit()) + " (up to the next trip's start reading).</span></label>"
        : "<p class='neg small'>" + what + " This trip will be left out.</p>";
    });
    h += "<p class='muted small'>Only dates, times and odometer readings are saved. Addresses are not stored.</p>";
    box.innerHTML = h;
  }
  function importLog() {
    const fixes = new Set($$("#impLog input[data-fix]").filter(x => x.checked).map(x => +x.dataset.fix));
    const fixBySrc = {};
    pendingLog.problems.forEach((p, i) => { if (fixes.has(i) && p.fix != null) fixBySrc[p.src] = p.fix; });
    let n = 0;
    pendingLog.trips.forEach(t => {
      const rec = { src: t.src, reg: t.reg, date: t.date, start: t.start, end: t.end, odoStart: t.odoStart, odoEnd: t.odoEnd, km: t.km, hours: t.hours };
      if (fixBySrc[t.src] != null) { rec.km = fixBySrc[t.src]; rec.odoEnd = t.odoStart + rec.km; rec.fixed = true; }
      const i = S.logs.findIndex(l => l.src === rec.src);
      if (i >= 0) S.logs[i] = rec; else S.logs.push(rec);
      n++;
    });
    S.logs.sort((a, b) => String(a.start).localeCompare(String(b.start)));
    if (S.settings.vehMethod === "none") S.settings.vehMethod = "ird";
    pendingLog = null; $("#impLog").innerHTML = "";
    return n;
  }
  $("#impGo").onclick = () => {
    const hadStatements = pending.length > 0;
    const logs = pendingLog ? importLog() : 0;
    if (hadStatements) { importStatements(); if (logs) toast("Imported statements and " + logs + " logbook trips"); return; }
    if (!save()) return;
    $("#impGo").hidden = true;
    $("#impStatus").textContent = "Imported " + logs + " logbook trips. Vehicle costs now use " + (S.settings.vehMethod === "ird" ? "IRD kilometre rates (" + FUELS[S.settings.vehFuel] + "). Change the vehicle type in Settings if needed." : "your rate per " + unit() + ".");
    yiCache = {}; renderAll();
    toast("Imported " + logs + " logbook trips");
  };
  function importStatements() {
    if (!pending.length) return;
    const need = Array.from(new Set(pending.map(r => r.app))).filter(n => !findApp(n));
    if (S.apps.length + need.length > MAX_APPS) { toast("No room for " + need.join(", ") + ". Delete an app in Settings first."); return; }
    need.forEach(n => {
      const used = S.apps.map(a => a.slot);
      S.apps.push({ id: uid(), name: n, slot: [1, 2, 3, 4, 5, 6, 7, 8].find(x => !used.includes(x)), hidden: false });
    });
    let added = 0, replaced = 0;
    pending.forEach(r => {
      const app = findApp(r.app); app.hidden = false;
      const rec = { id: uid(), src: r.src, date: r.date, platformId: app.id, fares: round2(num(r.fares)), tips: round2(num(r.tips)), bonus: round2(num(r.bonus)),
        other: round2(num(r.other)), fees: round2(num(r.fees)), hours: 0, km: round2(num(r.km)), trips: Math.round(num(r.trips)), note: String(r.note || "").slice(0, 200) };
      const i = S.earnings.findIndex(e => e.src === r.src);
      if (i >= 0) { rec.id = S.earnings[i].id; S.earnings[i] = rec; replaced++; } else { S.earnings.push(rec); added++; }
    });
    const dates = pending.map(r => r.date).sort();
    const first = pending.reduce((d, r) => { const s = r.src.startsWith("uber") ? (+r.date.slice(0, 4) - 1) + "-04-01" : r.date.slice(0, 8) + "01"; return s < d ? s : d; }, dates[0]);
    S.settings.period = "custom"; S.settings.from = first; S.settings.to = dates[dates.length - 1];
    if (!save()) return;
    pending = []; $("#impTable").innerHTML = ""; $("#impGo").hidden = true;
    $("#impStatus").textContent = "Imported " + added + " new" + (replaced ? " and replaced " + replaced : "") + ". The summary now shows the imported period.";
    syncPeriod(); renderAll();
    toast("Imported " + (added + replaced) + " statements");
  };

  function resetForm(f) {
    const keepApp = f.platformId.value, keepCat = f.category ? f.category.value : null;
    f.reset(); f.id.value = ""; f.date.value = today();
    if (keepApp) f.platformId.value = keepApp;
    if (keepCat) f.category.value = keepCat;
    f.querySelector(".cancelEdit").hidden = true;
    f.querySelector(".primary").textContent = f === $("#earnForm") ? "Save earnings" : "Save expense";
  }

  $("#earnForm").addEventListener("submit", ev => {
    ev.preventDefault();
    const f = ev.target;
    if (!f.platformId.value) { toast("Add an app in Settings first."); return; }
    const rec = {
      id: f.id.value || uid(), date: f.date.value || today(), platformId: f.platformId.value,
      fares: round2(num(f.fares.value)), tips: round2(num(f.tips.value)), bonus: round2(num(f.bonus.value)), other: round2(num(f.other.value)), fees: round2(num(f.fees.value)),
      hours: round2(num(f.hours.value)), km: round2(num(f.km.value)), trips: Math.round(num(f.trips.value)), note: f.note.value.trim().slice(0, 200)
    };
    if (!rec.fares && !rec.tips && !rec.bonus && !rec.other && !rec.hours && !rec.km) { toast("Enter at least an amount, hours or distance."); return; }
    const i = S.earnings.findIndex(e => e.id === rec.id);
    if (i >= 0 && S.earnings[i].src) rec.src = S.earnings[i].src;
    if (i >= 0) S.earnings[i] = rec; else S.earnings.push(rec);
    if (save()) { toast((i >= 0 ? "Updated: " : "Saved: ") + appName(rec.platformId) + " " + money(earnNet(rec))); resetForm(f); renderAll(); }
  });

  $("#expForm").addEventListener("submit", ev => {
    ev.preventDefault();
    const f = ev.target;
    const amount = round2(num(f.amount.value));
    if (amount <= 0) { toast("Enter the expense amount."); return; }
    const rec = { id: f.id.value || uid(), date: f.date.value || today(), category: f.category.value, amount, platformId: f.platformId.value || "shared", note: f.note.value.trim().slice(0, 200) };
    const i = S.expenses.findIndex(e => e.id === rec.id);
    if (i >= 0) S.expenses[i] = rec; else S.expenses.push(rec);
    if (save()) { toast((i >= 0 ? "Updated: " : "Saved: ") + rec.category + " " + money(amount)); resetForm(f); renderAll(); }
  });

  $$(".cancelEdit").forEach(b => b.onclick = () => resetForm(b.closest("form")));

  function edit(kind, id) {
    const rec = (kind === "earn" ? S.earnings : S.expenses).find(e => e.id === id);
    if (!rec) return;
    const f = kind === "earn" ? $("#earnForm") : $("#expForm");
    showTab("add"); setMode(kind);
    if (kind === "earn" && !S.apps.some(a => a.id === rec.platformId && !a.hidden)) {
      const a = appById(rec.platformId);
      if (a) f.platformId.insertAdjacentHTML("beforeend", '<option value="' + esc(a.id) + '">' + esc(a.name) + " (hidden)</option>");
    }
    Object.keys(rec).forEach(k => { if (f[k] && f[k].type !== "submit") f[k].value = rec[k] === 0 && k !== "amount" ? "" : rec[k]; });
    f.querySelector(".cancelEdit").hidden = false;
    f.querySelector(".primary").textContent = "Update";
    window.scrollTo(0, 0);
  }

  /* ---------- history ---------- */
  function renderHist() {
    const r = range(), type = $("#histType").value, app = $("#histApp").value;
    const rows = [];
    if (type !== "exp") S.earnings.forEach(e => { if (inRange(r, e.date) && (app === "all" || app === e.platformId)) rows.push({ k: "earn", e }); });
    if (type !== "earn") S.expenses.forEach(e => { if (inRange(r, e.date) && (app === "all" || app === (e.platformId || "shared"))) rows.push({ k: "exp", e }); });
    rows.sort((a, b) => b.e.date.localeCompare(a.e.date) || (b.k === "earn") - (a.k === "earn"));
    const ul = $("#histList");
    if (!rows.length) { ul.innerHTML = '<li class="empty" style="cursor:default">Nothing recorded in this period.</li>'; return; }
    ul.innerHTML = rows.map(({ k, e }) => {
      if (k === "earn") {
        const bits = [fmtDate(e.date)];
        if (e.hours) bits.push(e.hours + " h"); if (e.km) bits.push(e.km + " " + unit()); if (e.trips) bits.push(e.trips + " trips");
        if (e.src) bits.push("imported"); else if (e.note) bits.push(e.note);
        return '<li data-k="earn" data-id="' + esc(e.id) + '"><span class="dot" style="background:' + appColor(e.platformId) + '"></span><div class="main"><div class="t">' +
          esc(appName(e.platformId)) + '</div><div class="s">' + esc(bits.join(" · ")) + '</div></div><div class="amt pos">' + esc(money(earnNet(e), true)) +
          '</div><button class="del" type="button" aria-label="Delete">✕</button></li>';
      }
      const bits = [fmtDate(e.date), appName(e.platformId || "shared")]; if (e.note) bits.push(e.note);
      return '<li data-k="exp" data-id="' + esc(e.id) + '"><span class="dot" style="background:var(--neg)"></span><div class="main"><div class="t">' + esc(e.category) +
        '</div><div class="s">' + esc(bits.join(" · ")) + '</div></div><div class="amt neg">' + esc(money(-num(e.amount))) +
        '</div><button class="del" type="button" aria-label="Delete">✕</button></li>';
    }).join("");
  }
  $("#histList").addEventListener("click", async ev => {
    const li = ev.target.closest("li[data-id]"); if (!li) return;
    const k = li.dataset.k, id = li.dataset.id;
    if (ev.target.closest(".del")) {
      if (!(await ask("Delete this entry?"))) return;
      if (k === "earn") S.earnings = S.earnings.filter(e => e.id !== id); else S.expenses = S.expenses.filter(e => e.id !== id);
      save(); renderAll(); toast("Deleted");
      return;
    }
    edit(k, id);
  });
  $("#histType").onchange = renderHist;
  $("#histApp").onchange = renderHist;

  /* ---------- settings ---------- */
  function renderSettings() {
    $("#setCur").value = S.settings.currency;
    $("#setUnit").value = S.settings.unit;
    $("#setTax").value = S.settings.taxPct;
    $("#setCpk").value = S.settings.vehOwn || "";
    $("#setVehMethod").value = S.settings.vehMethod;
    $("#setFuel").value = S.settings.vehFuel;
    $("#setVehEx").checked = S.settings.vehExclude !== false;
    $("#fuelWrap").hidden = S.settings.vehMethod !== "ird";
    $("#ownWrap").hidden = S.settings.vehMethod !== "own";
    $("#vehExWrap").hidden = S.settings.vehMethod === "none";
    const years = Array.from(new Set(S.logs.filter(validLog).map(l => taxYearOf(l.date)))).sort();
    $("#yearKmList").innerHTML = years.map(ty => { const y = yearInfo(ty);
      return "<label>Total " + esc(unit()) + " driven in " + tyLabel(ty) + " (business and private) <input data-ty='" + ty + "' inputmode='numeric' value='" + (y.set || "") + "' placeholder='" + fmtKm(y.auto) + " from the logbook odometer'></label>"; }).join("");
    $("#logInfo").textContent = S.logs.length ? S.logs.length + " logbook trips saved." : "No logbook imported yet. Import your Logmate export under Add, then Import.";
    $("#delLogs").hidden = !S.logs.length;
    $("#setTheme").value = S.settings.theme;
    $$(".distUnit").forEach(e => { e.textContent = e.textContent[0] === e.textContent[0].toUpperCase() ? (unit() === "km" ? "Km" : "Miles") : unit(); });
    $("#appList").innerHTML = S.apps.map((a, i) =>
      '<li data-id="' + esc(a.id) + '"><span class="dot" style="background:var(--s' + a.slot + ')"></span><input type="text" value="' + esc(a.name) + '" maxlength="30" aria-label="App name">' +
      '<button type="button" data-act="hide">' + (a.hidden ? "Show" : "Hide") + "</button>" +
      '<button type="button" data-act="del" class="danger" aria-label="Delete ' + esc(a.name) + '">✕</button></li>').join("");
    $("#addApp").disabled = S.apps.length >= MAX_APPS;
    $("#ver").textContent = "v" + APP_VERSION;
    $("#ghRepo").value = GH.repo || "";
    $("#ghToken").placeholder = GH.token ? "Token saved on this phone" : "github_pat_…";
    $("#ghAuto").checked = !!GH.auto;
    $("#ghForget").hidden = !GH.token;
    if (!$("#ghStatus").textContent && GH.savedAt) ghMsg("Last saved online " + new Date(GH.savedAt).toLocaleString() + ".");
  }
  $("#appList").addEventListener("change", ev => {
    const li = ev.target.closest("li"); const a = li && appById(li.dataset.id);
    if (a && ev.target.type === "text") { const v = ev.target.value.trim(); if (v) { a.name = v.slice(0, 30); save(); renderAll(); } else ev.target.value = a.name; }
  });
  $("#appList").addEventListener("click", async ev => {
    const b = ev.target.closest("button"); if (!b) return;
    const a = appById(b.closest("li").dataset.id); if (!a) return;
    if (b.dataset.act === "hide") { a.hidden = !a.hidden; }
    else {
      const used = S.earnings.some(e => e.platformId === a.id) || S.expenses.some(e => e.platformId === a.id);
      if (used) { if (!(await ask(a.name + " has entries. Delete the app and all its entries? Tip: use Hide to keep the history."))) return;
        S.earnings = S.earnings.filter(e => e.platformId !== a.id); S.expenses = S.expenses.filter(e => e.platformId !== a.id); }
      S.apps = S.apps.filter(x => x !== a);
    }
    save(); renderAll();
  });
  $("#addApp").onclick = () => {
    const v = $("#newApp").value.trim();
    if (!v) return;
    if (S.apps.length >= MAX_APPS) { toast("You can track up to " + MAX_APPS + " apps."); return; }
    if (S.apps.some(a => a.name.toLowerCase() === v.toLowerCase())) { toast(v + " is already in your list."); return; }
    const used = S.apps.map(a => a.slot);
    const slot = [1, 2, 3, 4, 5, 6, 7, 8].find(s => !used.includes(s));
    S.apps.push({ id: uid(), name: v.slice(0, 30), slot, hidden: false });
    $("#newApp").value = ""; save(); renderAll();
  };
  $("#setCur").onchange = e => { S.settings.currency = e.target.value.trim() || "$"; save(); renderAll(); };
  $("#setUnit").onchange = e => { S.settings.unit = e.target.value; save(); renderAll(); };
  $("#setTax").onchange = e => { S.settings.taxPct = Math.min(100, Math.max(0, num(e.target.value))); save(); renderAll(); };
  $("#setCpk").onchange = e => { S.settings.vehOwn = Math.max(0, num(e.target.value)); S.settings.costPerKm = 0; save(); renderAll(); };
  $("#setVehMethod").onchange = e => { S.settings.vehMethod = e.target.value; S.settings.costPerKm = 0; save(); renderAll(); };
  $("#setFuel").onchange = e => { S.settings.vehFuel = e.target.value; save(); renderAll(); };
  $("#setVehEx").onchange = e => { S.settings.vehExclude = e.target.checked; save(); renderAll(); };
  $("#yearKmList").addEventListener("change", e => {
    const ty = e.target.dataset.ty; if (!ty) return;
    const v = Math.round(num(e.target.value));
    if (v > 0) S.settings.yearKm[ty] = v; else delete S.settings.yearKm[ty];
    save(); renderAll();
  });
  $("#ghRepo").onchange = e => { GH.repo = e.target.value.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\.git$|\/$/g, ""); GH.sha = null; ghStore(); renderSettings(); };
  $("#ghToken").onchange = e => {
    // Pasting on a phone can bring spaces, line breaks or invisible characters along with the token.
    const v = e.target.value.replace(/[\s\u200B-\u200D\uFEFF"'`]/g, "");
    e.target.value = "";
    if (!v) return;
    GH.token = v; GH.sha = null; ghStore(); renderSettings();
    if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(v)) ghMsg("This does not look like a GitHub token. A fine-grained token starts with github_pat_. Copy the token itself, not its name.", true);
    else ghMsg("Token saved on this phone (" + v.length + " characters). Tap Load from GitHub or Save to GitHub.");
  };
  $("#ghAuto").onchange = e => { GH.auto = e.target.checked; ghStore(); if (GH.auto) ghQueue(); };
  $("#ghSave").onclick = () => { clearTimeout(ghTimer); ghMsg("Saving…"); ghSave(false); };
  $("#ghLoad").onclick = () => ghLoad();
  $("#ghForget").onclick = () => { delete GH.token; GH.auto = false; ghStore(); renderSettings(); ghMsg("Token removed from this phone."); };
  $("#delLogs").onclick = async () => {
    if (!(await ask("Delete all " + S.logs.length + " logbook trips? Earnings and expenses stay.", "Delete logbook"))) return;
    S.logs = []; save(); renderAll(); toast("Logbook deleted");
  };
  $("#setTheme").onchange = e => { S.settings.theme = e.target.value; save(); applyTheme(); };
  function applyTheme() {
    const t = S.settings.theme;
    if (t === "auto") document.documentElement.removeAttribute("data-theme"); else document.documentElement.setAttribute("data-theme", t);
    const dark = t === "dark" || (t === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
    const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = dark ? "#0f1115" : "#f4f5f7";
  }

  /* ---------- data export / backup ---------- */
  function download(name, text, type) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  const csvCell = v => { let s = String(v == null ? "" : v); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  function csvText() {
    const rows = [["Type", "Date", "App", "Category", "Fares", "Tips", "Bonus", "GST credit / other", "App fees", "Net income", "Expense", "Hours", "Distance (" + unit() + ")", "Trips", "Note"]];
    S.earnings.forEach(e => rows.push(["Earnings", e.date, appName(e.platformId), "", e.fares, e.tips, e.bonus, e.other || 0, e.fees, round2(earnNet(e)), "", e.hours, e.km, e.trips, e.note]));
    S.expenses.forEach(x => rows.push(["Expense", x.date, appName(x.platformId || "shared"), x.category, "", "", "", "", "", "", x.amount, "", "", "", x.note]));
    rows.splice(1, rows.length, ...rows.slice(1).sort((a, b) => a[1].localeCompare(b[1])));
    return rows.map(r => r.map(csvCell).join(",")).join("\r\n");
  }
  $("#exportCsv").onclick = () => download("rideledger-" + today() + ".csv", "\ufeff" + csvText(), "text/csv");
  $("#backup").onclick = () => download("rideledger-backup-" + today() + ".json", JSON.stringify(S, null, 1), "application/json");
  async function restoreFrom(txt) {
    let d;
    try { d = JSON.parse(txt); } catch (e) { d = null; }
    if (d && d.kind === "rideledger-import" && Array.isArray(d.earnings) && Array.isArray(d.expenses)) return mergeFrom(d);
    if (!d || !Array.isArray(d.apps) || !Array.isArray(d.earnings) || !Array.isArray(d.expenses)) { toast("That is not a RideLedger backup."); return false; }
    if (!(await ask("Replace everything on this phone with this backup (" + d.earnings.length + " earnings, " + d.expenses.length + " expenses)?", "Replace"))) return false;
    S = d; normalise();
    save(); applyTheme(); syncPeriod(); renderAll(); toast("Backup restored");
    return true;
  }
  /* A data file made outside the app (e.g. from statements). Adds to what is here; entries with the same source are replaced. */
  async function mergeFrom(d) {
    const need = Array.from(new Set(d.earnings.map(r => r.app).concat(d.expenses.map(r => r.app)).filter(Boolean))).filter(n => !findApp(n));
    if (S.apps.length + need.length > MAX_APPS) { toast("No room for " + need.join(", ") + ". Delete an app in Settings first."); return false; }
    const label = d.label ? " (" + d.label + ")" : "";
    const dl = Array.isArray(d.logs) ? d.logs : [];
    const rm = Array.isArray(d.remove) ? d.remove.map(String) : [];
    const rmCount = S.earnings.concat(S.expenses).filter(e => e.src && rm.includes(e.src)).length;
    if (!(await ask("Add " + d.earnings.length + " earnings, " + d.expenses.length + " expenses" + (dl.length ? " and " + dl.length + " logbook trips" : "") + label + " to your data?" + (rmCount ? " " + rmCount + " older entr" + (rmCount > 1 ? "ies it replaces (" : "y it replaces (") + esc(d.removeNote || "earlier import") + ") will be removed." : "") + " Anything imported from the same statement before is replaced, nothing else changes.", "Add"))) return false;
    if (rm.length) { S.earnings = S.earnings.filter(e => !(e.src && rm.includes(e.src))); S.expenses = S.expenses.filter(e => !(e.src && rm.includes(e.src))); }
    need.forEach(n => { const used = S.apps.map(a => a.slot); S.apps.push({ id: uid(), name: String(n).slice(0, 30), slot: [1, 2, 3, 4, 5, 6, 7, 8].find(x => !used.includes(x)), hidden: false }); });
    const upsert = (list, rec) => { const i = rec.src ? list.findIndex(e => e.src === rec.src) : -1; if (i >= 0) { rec.id = list[i].id; list[i] = rec; } else list.push(rec); };
    const okDate = v => /^\d{4}-\d\d-\d\d$/.test(String(v));
    d.earnings.forEach(r => {
      const app = findApp(r.app); if (!app || !okDate(r.date)) return;
      app.hidden = false;
      upsert(S.earnings, { id: uid(), src: r.src ? String(r.src) : undefined, date: r.date, platformId: app.id, fares: round2(num(r.fares)), tips: round2(num(r.tips)),
        bonus: round2(num(r.bonus)), other: round2(num(r.other)), fees: round2(num(r.fees)), hours: round2(num(r.hours)), km: round2(num(r.km)),
        trips: Math.round(num(r.trips)), note: String(r.note || "").slice(0, 200) });
    });
    d.expenses.forEach(r => {
      if (!okDate(r.date) || !(num(r.amount) > 0)) return;
      const app = r.app ? findApp(r.app) : null;
      upsert(S.expenses, { id: uid(), src: r.src ? String(r.src) : undefined, date: r.date, category: CATEGORIES.includes(r.category) ? r.category : "Other",
        amount: round2(num(r.amount)), platformId: app ? app.id : "shared", note: String(r.note || "").slice(0, 200) });
    });
    dl.forEach(l => {
      if (!okDate(l.date) || !l.src) return;
      const rec = { src: String(l.src), reg: String(l.reg || "").slice(0, 12), date: l.date, start: String(l.start || ""), end: String(l.end || ""),
        odoStart: num(l.odoStart), odoEnd: num(l.odoEnd), km: round2(num(l.km)), hours: round2(num(l.hours)) };
      if (l.fixed) rec.fixed = true;
      const i = S.logs.findIndex(x => x.src === rec.src);
      if (i >= 0) S.logs[i] = rec; else S.logs.push(rec);
    });
    if (dl.length) { S.logs.sort((a, b) => String(a.start).localeCompare(String(b.start))); if (S.settings.vehMethod === "none") S.settings.vehMethod = "ird"; }
    if (["week", "lastweek", "month", "lastmonth", "taxyear", "lasttaxyear", "year", "all"].includes(d.period)) S.settings.period = d.period;
    if (!save()) return false;
    syncPeriod(); renderAll(); showTab("dash"); window.scrollTo(0, 0);
    toast("Data added");
    return true;
  }
  $("#restore").onchange = ev => {
    const file = ev.target.files[0]; if (!file) return;
    file.text().then(restoreFrom).finally(() => { ev.target.value = ""; });
  };
  function copyText(text, what) {
    const done = () => toast(what + " copied. Paste it into a note or email to keep it safe.");
    const fallback = () => { const t = $("#pasteBox"); t.value = text; $("#pasteWrap").open = true; t.select(); toast("Select all in the box below and copy it."); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
  }
  $("#copyBackup").onclick = () => copyText(JSON.stringify(S), "Backup");
  $("#copyCsv").onclick = () => copyText(csvText(), "CSV");
  $("#pasteRestore").onclick = () => { restoreFrom($("#pasteBox").value.trim()).then(ok => { if (ok) $("#pasteBox").value = ""; }); };
  $("#wipe").onclick = async () => {
    if (!(await ask("Delete all earnings, expenses and settings on this phone? This cannot be undone.", "Delete all"))) return;
    ghPause = true; S = fresh(); save(); ghPause = false; applyTheme(); renderAll(); toast("All data deleted on this phone");
  };

  /* ---------- tabs, period, toast ---------- */
  function showTab(name) {
    $$(".tab").forEach(t => t.classList.toggle("active", t.id === "tab-" + name));
    $$(".tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === name));
    $("#tip").hidden = true;
  }
  $$(".tabs button").forEach(b => b.onclick = () => { showTab(b.dataset.tab); window.scrollTo(0, 0); });

  $("#period").onchange = e => { S.settings.period = e.target.value; save(); syncPeriod(); renderAll(); };
  $("#from").onchange = e => { S.settings.from = e.target.value; save(); renderAll(); };
  $("#to").onchange = e => { S.settings.to = e.target.value; save(); renderAll(); };
  function syncPeriod() {
    $("#period").value = S.settings.period;
    const custom = S.settings.period === "custom";
    $("#customRange").hidden = !custom;
    if (custom) { const r = range(); $("#from").value = r[0]; $("#to").value = r[1]; }
  }

  function ask(msg, okLabel) {
    return new Promise(res => {
      const d = $("#ask");
      $("#askMsg").textContent = msg; $("#askOk").textContent = okLabel || "Delete"; d.hidden = false;
      const done = v => { d.hidden = true; $("#askOk").onclick = $("#askNo").onclick = d.onclick = null; res(v); };
      $("#askOk").onclick = () => done(true); $("#askNo").onclick = () => done(false);
      d.onclick = e => { if (e.target === d) done(false); };
      $("#askNo").focus();
    });
  }

  let toastTimer;
  function toast(msg) {
    const t = $("#toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
  }

  function renderAll() { yiCache = {}; fillSelects(); renderSettings(); renderDash(); renderHist(); }

  applyTheme();
  syncPeriod();
  renderAll();
  $("#earnForm").date.value = today();
  $("#expForm").date.value = today();
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);

  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
})();
