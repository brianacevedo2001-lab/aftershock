import "../styles.css";
import "./command.css";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { signInWithEmailAndPassword, onAuthStateChanged, signOut } from "firebase/auth";
import { collection, doc, getDoc, onSnapshot, orderBy, query, limit, writeBatch, serverTimestamp } from "firebase/firestore";
import { getGenerativeModel, InferenceMode } from "firebase/ai";
import { auth, db, ai, onRemoteConfig } from "../firebase.js";
import { CLOUD_MODEL } from "../ai/triage.js";
import { instructionsFor, setProtocolOverrides } from "../ai/protocols.js";
import { clusterReports, effectiveTriage } from "./clusters.js";
import { STR, STATUS_FLOW } from "./strings.js";
import { createPager } from "../ui/pager.js";
import { createSorter } from "../ui/sorter.js";
import { dropdown } from "../ui/dropdown.js";
import { icon } from "../icons.js";
import { bucketize, createLineChart } from "./charts.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const SEV_COLOR = { RED: "#ff4d57", ORANGE: "#ff8a1f", YELLOW: "#f6c90e", GREEN: "#2fd27a" };
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- language ----------
let lang = (() => { try { const s = localStorage.getItem("aftershock.lang"); if (s === "en" || s === "es") return s; } catch {} return navigator.language?.startsWith("es") ? "es" : "en"; })();
const t = (k) => STR[lang][k] ?? STR.en[k];

// ---------- loading screen: shows the real start-up steps, then fades/zooms away ----------
const loader = (() => {
  const el = $("#loader");
  const t0 = performance.now();
  let gone = !el, idx = 0, shown = 0;
  const lis = () => [...$("#ld-steps").children];
  return {
    get active() { return !gone; },
    paint() {
      if (gone) return;
      el.setAttribute("aria-label", t("ld_aria"));
      $("#ld-eyebrow").textContent = t("ld_eyebrow");
      $("#ld-count-l").textContent = t("ld_count");
      lis().forEach((li, i) => (li.textContent = t("ld_steps")[i]));
    },
    step(pct, msgKey, i) {
      if (gone) return;
      idx = i;
      $("#ld-bar").style.width = `${pct}%`;
      $("#ld-pct").textContent = `${pct} %`;
      $("#ld-msg").textContent = t(msgKey);
      lis().forEach((li, k) => (li.className = k < i ? "ok" : k === i ? "act" : ""));
    },
    count(n) {
      if (gone) return;
      const from = shown, start = performance.now(), dur = reduceMotion.matches ? 0 : 1100;
      shown = n;
      const tick = (now) => {
        const k = dur ? Math.min(1, (now - start) / dur) : 1;
        $("#ld-count").textContent = Math.round(from + (n - from) * (1 - (1 - k) ** 3)).toLocaleString(lang);
        if (k < 1 && !gone) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },
    async done(minMs = 0) {
      if (gone) return;
      if (minMs && !reduceMotion.matches) await sleep(Math.max(0, minMs - (performance.now() - t0)));
      this.step(100, "ld_m_ready", 4);
      await sleep(reduceMotion.matches ? 0 : 420);
      gone = true;
      el.classList.add("out");
      document.documentElement.classList.remove("loading");
      setTimeout(() => el.remove(), 1400);
    },
  };
})();

function paintStatic() {
  document.documentElement.lang = lang;
  $("#lang").textContent = lang === "es" ? "EN" : "ES";
  $("#signout").textContent = t("signout");
  $("#login-title").textContent = t("login_title");
  $("#login-sub").textContent = t("login_sub");
  $("#l-email").textContent = t("email");
  $("#l-pass").textContent = t("password");
  $("#login-btn").textContent = t("login");
  $("#brief-title").textContent = t("brief_title");
  $("#brief-btn").textContent = t("brief_btn");
  if (!$("#brief").dataset.filled) $("#brief").innerHTML = `<p class="muted">${t("brief_empty")}</p>`;
  $("#cases-title").textContent = t("cases_title");
  $("#f-q").placeholder = t("search");
  $("#f-q").title = t("search_title");
  for (const [id, key] of [["fl-sev", "f_sev"], ["fl-status", "f_status"], ["fl-type", "f_type"], ["fl-dates", "f_dates"], ["fl-from", "f_from"], ["fl-to", "f_to"], ["f-clear", "clear"]]) $("#" + id).textContent = t(key);
  for (const k of ["view", "sev", "code", "type", "count", "people", "status", "source", "latest"]) {
    const th = $("#th-" + k);
    (th.querySelector(".sort-btn") ?? th).textContent = t("th_" + k);
  }
  fillSelect("#f-sev", Object.entries(t("sev")));
  fillSelect("#f-status", STATUS_FLOW.map((s) => [s, t("status")[s]]));
  fillSelect("#f-type", Object.entries(t("type")));
  sorter?.retitle();
  $("#map-title").textContent = t("map_title");
  $("#view-seg").setAttribute("aria-label", t("v_aria"));
  $("#view-seg").querySelectorAll("[data-view]").forEach((b) => (b.textContent = t("v_" + b.dataset.view)));
  if (typeof applyView === "function") applyView();
  for (const k of ["eb_map", "eb_brief", "eb_cases", "eb_line", "eb_bars"]) $("#" + k.replace("_", "-")).textContent = t(k);
  $("#ch-line-title").textContent = t("ch_line_title");
  $("#ch-bars-title").textContent = t("ch_bars_title");
  $("#lg-all").textContent = t("ch_all");
  $("#lg-red").textContent = t("ch_red");
  $("#ch-hint").textContent = t("ch_hint");
  $("#ch-range").setAttribute("aria-label", t("ch_line_title"));
  $("#ch-range").querySelectorAll("[data-range]").forEach((b) => (b.textContent = t("ranges")[b.dataset.range]));
  lineChart?.setLabels({ all: t("ch_all"), red: t("ch_red") });
  placeGlider();
  loader.paint();
}
function fillSelect(sel, pairs) {
  const el = $(sel), v = el.value;
  el.innerHTML = `<option value="">${t("all")}</option>` + pairs.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("");
  el.value = v;
}
$("#lang").addEventListener("click", () => {
  lang = lang === "es" ? "en" : "es";
  try { localStorage.setItem("aftershock.lang", lang); } catch {}
  paintStatic();
  render();
});

// ---------- auth ----------
let unsubscribe = null;
onAuthStateChanged(auth, async (user) => {
  unsubscribe?.();
  unsubscribe = null;
  // Citizens on this browser are anonymous: they never see the dashboard.
  if (!user || user.isAnonymous) { await loader.done(); return showLogin(); }
  loader.step(28, "ld_m_auth", 0);
  try {
    const ok = (await getDoc(doc(db, "responders", user.uid))).exists();
    if (!ok) { await loader.done(); return showLogin(t("not_authorized")(user.uid)); }
  } catch {
    await loader.done();
    return showLogin(t("not_authorized")(user.uid));
  }
  loader.step(44, "ld_m_reports", 1);
  showDash();
});

function showLogin(msg) {
  $("#login").hidden = false;
  $("#dash").hidden = true;
  $("#signout").hidden = !auth.currentUser || auth.currentUser.isAnonymous;
  $("#live").textContent = "";
  $("#login-err").hidden = !msg;
  $("#login-err").textContent = msg ?? "";
}
$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    await signInWithEmailAndPassword(auth, f.get("email"), f.get("password"));
  } catch {
    showLogin(t("bad_login"));
  }
});
$("#signout").addEventListener("click", () => signOut(auth));

// ---------- live data ----------
let reports = [];
let clusters = [];
function showDash() {
  $("#login").hidden = true;
  $("#dash").hidden = false;
  $("#signout").hidden = false;
  $("#live").textContent = t("connecting");
  initMap();
  const q = query(collection(db, "reports"), orderBy("received_at", "desc"), limit(1000));
  let first = true;
  unsubscribe = onSnapshot(q, (snap) => {
    reports = snap.docs.map((d) => d.data());
    clusters = clusterReports(reports);
    $("#live").className = "pill ok";
    render();
    if (first) { first = false; bootFinish(); }
  }, (err) => {
    console.error(err);
    loader.done().then(revealDash);
    $("#live").className = "pill off";
    $("#live").textContent = err.code ?? "error";
  });
}

// First data in: finish the loading steps, then fly the map to the cases.
async function bootFinish() {
  if (!loader.active) { revealDash(); return; }
  loader.count(reports.length);
  loader.step(66, "ld_m_map", 2);
  await Promise.race([mapReady, sleep(6000)]);
  loader.step(88, "ld_m_group", 3);
  await sleep(reduceMotion.matches ? 0 : 450);
  await loader.done(2600);
  revealDash();
}
function revealDash() {
  map?.invalidateSize();
  fitMap(!reduceMotion.matches);
  $("#dash").classList.add("revealed");
  applyView();
  if (!kpiShown) countUp();
}

// Each report has its own status; a case is as far along as its least-advanced report.
const repStatus = (r) => r.status ?? "new";
const statusOf = (c) => STATUS_FLOW[Math.min(...c.reports.map((r) => STATUS_FLOW.indexOf(repStatus(r))))];
const byNewest = (c) => [...c.reports].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
const sourceOf = (c) => c.lead.processed_by;
const peopleOf = (c) => Math.max(...c.reports.map((r) => effectiveTriage(r).people_affected || 0));

// ---------- stats (KPI cards; numbers count up the first time) ----------
let kpiShown = false;
function renderStats() {
  const open = clusters.filter((c) => statusOf(c) !== "resolved");
  const bySev = Object.fromEntries(["RED", "ORANGE", "YELLOW", "GREEN"].map((s) => [s, open.filter((c) => c.severity === s).length]));
  const src = { on_device: 0, in_cloud: 0, local_rules: 0 };
  reports.forEach((r) => { if (r.processed_by in src) src[r.processed_by]++; });
  const total = Object.values(src).reduce((a, b) => a + b, 0) || 1;
  const people = open.reduce((s, c) => s + peopleOf(c), 0);
  const lastHour = reports.filter((r) => Date.now() - Date.parse(r.timestamp) < 3600_000).length;
  const badge = { 0: [`rose`, t("k_crit")(bySev.RED)], 1: [`positive`, t("k_hour")(lastHour)], 3: [`gold`, t("k_pct")(reports.length ? Math.round(((reports.length - clusters.length) / reports.length) * 100) : 0)] };
  const kpi = (i, ic, label, val, foot, extra = "") => `
    <div class="kpi ${extra}" style="--i:${i}">
      <div class="hd"><span class="ic">${icon(ic, 16)}</span><span class="lbl">${label}</span>${badge[i] ? `<span class="kpi-badge ${badge[i][0]} mono">${badge[i][1]}</span>` : ""}</div>
      ${val === null ? "" : `<div class="val mono" data-v="${val}">${kpiShown ? val.toLocaleString(lang) : 0}</div>`}
      <div class="foot">${foot}</div>
    </div>`;
  $("#stats").innerHTML =
    kpi(0, "alert", t("stat_cases"), open.length,
      `<span class="sev-mini">${Object.entries(bySev).map(([s, n]) => `<i style="--c:${SEV_COLOR[s]}" title="${t("sev")[s]}">${n}</i>`).join("")}</span>`, "hot") +
    kpi(1, "sent", t("stat_reports"), reports.length, t("k_reports_foot")) +
    kpi(2, "people", t("stat_people"), people, t("k_people_foot")) +
    kpi(3, "history", t("stat_dupes"), reports.length - clusters.length, t("k_dupes_foot")) +
    kpi(4, "in_cloud", t("stat_ai"), null, `
      <div class="src-stack" role="img" aria-label="${Object.entries(src).map(([k, n]) => `${t("src")[k]} ${n}`).join(", ")}">
        ${Object.entries(src).map(([k, n]) => `<i class="s-${k}" style="width:${(n / total) * 100}%"></i>`).join("")}
      </div>
      <div class="src-legend">${Object.entries(src).map(([k, n]) => `<span class="s-${k}"><b class="mono">${n}</b> ${t("src")[k]}</span>`).join("")}</div>`, "wide");
  $("#live").textContent = t("live")(reports.length);
  if (!kpiShown && !loader.active) countUp();
}
function countUp() {
  kpiShown = true;
  const els = [...$("#stats").querySelectorAll(".val[data-v]")];
  const start = performance.now(), dur = reduceMotion.matches ? 0 : 1200;
  const tick = (now) => {
    const k = dur ? Math.min(1, (now - start) / dur) : 1;
    els.forEach((el) => (el.textContent = Math.round(+el.dataset.v * (1 - (1 - k) ** 3)).toLocaleString(lang)));
    if (k < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// ---------- map: dark basemap (CARTO Dark Matter), glowing markers sized by number of reports ----------
let map, layer, mapReady = Promise.resolve(), lastPts = [];
// The dashboard narrows while the side panel is open: keep Leaflet's size in sync.
new ResizeObserver(() => map?.invalidateSize({ pan: false })).observe($("#map"));
function initMap() {
  if (map) return;
  map = L.map("map", { zoomControl: false, attributionControl: true }).setView([4.8133, -75.6961], 12); // Pereira
  L.control.zoom({ position: "bottomright" }).addTo(map);
  // Esri Dark Gray Canvas: dark basemap that needs no API key (CARTO's raster tiles now require one).
  const esri = "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_";
  const tiles = L.tileLayer(`${esri}Base/MapServer/tile/{z}/{y}/{x}`, {
    maxZoom: 16, maxNativeZoom: 16,
    attribution: 'Tiles © <a href="https://www.esri.com">Esri</a> — Esri, HERE, Garmin, © OpenStreetMap contributors',
  }).addTo(map);
  map.createPane("labels").style.zIndex = 450; // street names above the base, under the markers
  map.getPane("labels").style.pointerEvents = "none";
  L.tileLayer(`${esri}Reference/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 16, maxNativeZoom: 16, pane: "labels" }).addTo(map);
  mapReady = new Promise((r) => tiles.once("load", r));
  layer = L.layerGroup().addTo(map);
}
function fitMap(animate) {
  if (!map || !lastPts.length) return;
  const opts = { padding: [70, 70], maxZoom: 15 };
  animate ? map.flyToBounds(lastPts, { ...opts, duration: 2.4, easeLinearity: 0.2 }) : map.fitBounds(lastPts, opts);
}
function renderMap(list) {
  if (!map) return;
  layer.clearLayers();
  const pts = [];
  let noGps = 0;
  const count = { RED: 0, ORANGE: 0, YELLOW: 0, GREEN: 0 };
  for (const c of list) {
    count[c.severity]++;
    if (!c.center) { noGps++; continue; }
    pts.push([c.center.lat, c.center.lng]);
    const st = statusOf(c);
    const size = 16 + Math.min(c.count, 8) * 4;
    const hot = st !== "resolved" && (c.severity === "RED" || c.severity === "ORANGE");
    const cls = `mk${hot ? " hot" : ""}${st === "resolved" ? " done" : ""}${openRows.has(rowKey("case", c.id)) || c.reports.some((r) => openRows.has(rowKey("report", r.report_id))) ? " sel" : ""}`;
    L.marker([c.center.lat, c.center.lng], {
      icon: L.divIcon({ className: "mk-wrap", iconSize: [size, size],
        html: `<span class="${cls}" style="--c:${SEV_COLOR[c.severity]};--s:${size}px"><i></i><b>${c.count > 1 ? c.count : ""}</b></span>` }),
      riseOnHover: true, zIndexOffset: (5 - c.priority) * 100, title: `${c.lead.emergency_code} · ${c.count}`,
    }).bindTooltip(`<b>${esc(c.lead.emergency_code)}</b><br>${t("type")[effectiveTriage(c.lead).primary_incident]} · ${c.count} ${t("noun_reports")[c.count === 1 ? 0 : 1]}`, { direction: "top", offset: [0, -size / 2], className: "mk-tip" })
      .on("click", () => openDetail({ kind: "case", id: c.id })).addTo(layer);
  }
  const firstPts = !lastPts.length && pts.length;
  lastPts = pts;
  if (firstPts && !loader.active) fitMap(false);
  $("#map-sub").textContent = t("map_sub")(pts.length, noGps);
  $("#map-legend").innerHTML = Object.entries(count).map(([s, n]) => `<span><i style="--c:${SEV_COLOR[s]}"></i>${t("sev")[s]} <b class="mono">${n}</b></span>`).join("");
}

// ---------- filters ----------
const F = { q: $("#f-q"), sev: $("#f-sev"), status: $("#f-status"), type: $("#f-type"), from: $("#f-from"), to: $("#f-to") };
dropdown($("#f-dates"));
function filtersActive() { return Object.values(F).some((el) => el.value); }
function applyFilters(list) {
  const q = F.q.value.trim().toLowerCase();
  return list.filter((c) => {
    if (F.sev.value && c.severity !== F.sev.value) return false;
    if (F.status.value && statusOf(c) !== F.status.value) return false;
    if (F.type.value && effectiveTriage(c.lead).primary_incident !== F.type.value) return false;
    const day = c.latest.slice(0, 10);
    if (F.from.value && day < F.from.value) return false;
    if (F.to.value && day > F.to.value) return false;
    if (q) {
      const hay = c.reports.map((r) => [r.emergency_code, r.report_id, r.original_text, r.reporter?.name, effectiveTriage(r).summary_en].join(" ")).join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}
for (const el of Object.values(F)) el.addEventListener("input", () => { pager.reset(); render(); });
$("#f-clear").addEventListener("click", () => { Object.values(F).forEach((el) => (el.value = "")); pager.reset(); render(); });

// ---------- table ----------
const table = $("#cases");
const pager = createPager(table, { key: "cases", lang: () => lang, noun: () => t("noun"), onChange: () => render() });
const sorter = createSorter(table, {
  title: (l) => t("sort_by")(l),
  onChange: () => { pager.reset(); render(); },
  value: (c, key) => ({
    priority: c.priority, code: c.lead.emergency_code, type: t("type")[effectiveTriage(c.lead).primary_incident], count: c.count,
    people: peopleOf(c), status: STATUS_FLOW.indexOf(statusOf(c)), source: t("src")[sourceOf(c)], latest: c.latest,
  })[key],
});

// ---------- charts ----------
const RANGES = { h1: 3600_000, h6: 6 * 3600_000, h24: 24 * 3600_000, all: null };
let range = (() => { try { return localStorage.getItem("aftershock.range") ?? "all"; } catch { return "all"; } })();
if (!(range in RANGES)) range = "all";
let lineChart = null, chartKey = "";
const fmtClock = (ms) => new Date(ms).toLocaleTimeString(lang === "es" ? "es-CO" : "en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
function placeGlider() {
  const seg = $("#ch-range"), on = seg.querySelector(`[data-range="${range}"]`);
  seg.querySelectorAll("[data-range]").forEach((b) => b.setAttribute("aria-pressed", String(b === on)));
  const g = seg.querySelector(".seg-glider");
  g.style.width = `${on.offsetWidth}px`;
  g.style.transform = `translateX(${on.offsetLeft - 3}px)`;
}
$("#ch-range").addEventListener("click", (e) => {
  const b = e.target.closest("[data-range]");
  if (!b || b.dataset.range === range) return;
  range = b.dataset.range;
  try { localStorage.setItem("aftershock.range", range); } catch {}
  placeGlider();
  renderCharts(true);
});
function renderCharts(replay = false) {
  if (!lineChart) {
    lineChart = createLineChart($("#ch-line"), $("#ch-lens"), { fmtTime: fmtClock, labels: { all: t("ch_all"), red: t("ch_red") } });
    replay = true;
    requestAnimationFrame(placeGlider);
  }
  const b = bucketize(reports, { rangeMs: RANGES[range], buckets: 24, severityOf: (r) => effectiveTriage(r).severity });
  const key = `${range}:${b.all.join(",")}:${b.red.join(",")}`;
  if (replay || key !== chartKey) lineChart.set(b, replay || !chartKey);
  chartKey = key;
  $("#ch-line").setAttribute("aria-label", `${t("ch_line_title")}: ${b.all.reduce((x, y) => x + y, 0)} · ${t("ch_red")}: ${b.red.reduce((x, y) => x + y, 0)}`);

  // severity mix of open cases + incidents by type (all reports, effective triage)
  const open = clusters.filter((c) => statusOf(c) !== "resolved");
  const sevs = ["RED", "ORANGE", "YELLOW", "GREEN"];
  const n = open.length || 1;
  const mix = sevs.map((k) => [k, open.filter((c) => c.severity === k).length]);
  const mixEl = $("#ch-mix");
  if (mixEl.children.length !== 4) mixEl.innerHTML = sevs.map((k) => `<i style="--c:${SEV_COLOR[k]};flex-grow:0"></i>`).join("");
  requestAnimationFrame(() => [...mixEl.children].forEach((el, k) => (el.style.flexGrow = mix[k][1])));
  mixEl.setAttribute("aria-label", t("ch_mix"));
  $("#ch-mix-legend").innerHTML = mix.map(([k, v]) => `<span><i style="--c:${SEV_COLOR[k]}"></i>${t("sev")[k]}<b class="mono">${Math.round((v / n) * 100)}%</b></span>`).join("");
  const byType = {};
  reports.forEach((r) => { const k = effectiveTriage(r).primary_incident; byType[k] = (byType[k] ?? 0) + 1; });
  const rows = Object.entries(byType).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const max = rows[0]?.[1] ?? 1;
  const ul = $("#ch-bars");
  const keys = rows.map(([k]) => k).join();
  if (ul.dataset.keys !== keys || ul.dataset.lang !== lang) {
    ul.dataset.keys = keys; ul.dataset.lang = lang;
    ul.innerHTML = rows.length ? rows.map(([k], i) => `<li style="--i:${i}" data-k="${k}"><div class="hb-top"><span>${t("type")[k] ?? k}</span><b class="mono"></b></div><div class="hb-track"><i style="width:0"></i></div></li>`).join("")
      : `<li class="muted">${t("ch_empty")}</li>`;
  }
  requestAnimationFrame(() => rows.forEach(([k, v]) => {
    const li = ul.querySelector(`[data-k="${k}"]`);
    if (!li) return;
    li.querySelector("b").textContent = `${v} · ${Math.round((v / reports.length) * 100)}%`;
    li.querySelector("i").style.width = `${(v / max) * 100}%`;
  }));
}

// Specular edge light that follows the cursor across the cards (fine pointers only).
if (matchMedia("(pointer: fine)").matches) {
  addEventListener("pointermove", (e) => {
    for (const el of document.querySelectorAll("body.cmd .card, body.cmd .kpi")) {
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${e.clientX - r.left}px`);
      el.style.setProperty("--my", `${e.clientY - r.top}px`);
    }
  }, { passive: true });
}

const expanded = new Set(); // cases whose reports are listed one by one in the table
const openRows = new Set();  // detail rows unfolded under their row: "case:<id>" / "report:<id>"
let justExpanded = null, justOpened = null, closing = null;
const rowKey = (kind, id) => `${kind}:${id}`;

function render() {
  if ($("#dash").hidden) return;
  renderStats();
  const filtered = applyFilters(clusters);
  $("#f-clear").hidden = !filtersActive();
  $("#fl-dates").classList.toggle("on", Boolean(F.from.value || F.to.value));
  renderMap(filtered);
  renderCharts();
  const page = pager.slice(sorter.apply(filtered));
  const fmtTime = (iso) => iso.replace("T", " ").slice(5, 16);
  const viewBtn = (kind, id, ghost = "") => {
    const on = openRows.has(rowKey(kind, id));
    return `<button class="btn small ${ghost}" data-toggle="${kind}" data-id="${esc(id)}" aria-expanded="${on}" aria-pressed="${on}">${t(on ? "hide" : "view")}</button>`;
  };
  const caseRow = (c) => {
    const tri = effectiveTriage(c.lead);
    const st = statusOf(c);
    const exp = expanded.has(c.id);
    const count = c.count > 1
      ? `<button type="button" class="xp" data-xp="${esc(c.id)}" aria-expanded="${exp}" title="${t(exp ? "xp_hide" : "xp_show")}" aria-label="${t(exp ? "xp_hide" : "xp_show")}"><span class="mono">${c.count}</span><span class="chev" aria-hidden="true"></span></button>`
      : c.count;
    return `<tr class="case-row${exp ? " expanded" : ""}${openRows.has(rowKey("case", c.id)) ? " is-open" : ""}">
        <td>${viewBtn("case", c.id)}</td>
        <td><span class="sev-dot" style="--c:${SEV_COLOR[c.severity]}"></span>${t("sev")[c.severity]}</td>
        <td class="mono">${esc(c.lead.emergency_code)}</td>
        <td>${t("type")[tri.primary_incident]}</td>
        <td class="num">${count}</td>
        <td class="num">${peopleOf(c)}</td>
        <td><span class="st st-${st}">${t("status")[st]}</span></td>
        <td><span class="src-tag src-${sourceOf(c)}">${t("src")[sourceOf(c)]}</span>${c.lead.cloud_triage ? " ☁" : ""}</td>
        <td class="mono">${fmtTime(c.latest)}</td>
      </tr>` + (openRows.has(rowKey("case", c.id)) ? detailRow("case", c, byNewest(c)[0]) : "");
  };
  const reportRow = (r, k, list, c) => {
    const tri = effectiveTriage(r);
    const st = repStatus(r);
    return `<tr data-case="${esc(c.id)}" class="sub-row${k === list.length - 1 ? " last" : ""}${justExpanded === c.id ? " enter" : ""}${openRows.has(rowKey("report", r.report_id)) ? " is-open" : ""}" style="--i:${k}">
        <td>${viewBtn("report", r.report_id, "ghost")}</td>
        <td><span class="tree" aria-hidden="true"></span><span class="sev-dot" style="--c:${SEV_COLOR[tri.severity]}"></span>${t("sev")[tri.severity]}</td>
        <td class="mono">${esc(r.emergency_code)}</td>
        <td class="sub-txt" title="${esc(r.original_text)}">“${esc(r.original_text)}”</td>
        <td class="num"><span class="muted mono">${k + 1}/${list.length}</span></td>
        <td class="num">${tri.people_affected ?? r.guided_form?.people ?? "—"}</td>
        <td><span class="st st-${st}">${t("status")[st]}</span></td>
        <td><span class="src-tag src-${r.processed_by}">${t("src")[r.processed_by]}</span>${r.cloud_triage ? " ☁" : ""}</td>
        <td class="mono">${fmtTime(r.timestamp)}</td>
      </tr>` + (openRows.has(rowKey("report", r.report_id)) ? detailRow("report", c, r) : "");
  };
  // keep the status messages ("Status updated") across live re-renders
  const msgs = Object.fromEntries([...document.querySelectorAll(".detail-row")].map((tr) => [tr.dataset.key, tr.querySelector(".dr-msg")?.textContent ?? ""]));
  $("#cases-body").innerHTML = page.length
    ? page.map((c) => caseRow(c) + (expanded.has(c.id) ? byNewest(c).map((r, k, list) => reportRow(r, k, list, c)).join("") : "")).join("")
    : `<tr><td colspan="9" class="empty">${clusters.length ? t("none") : t("no_data")}</td></tr>`;
  document.querySelectorAll(".detail-row").forEach((tr) => { const m = tr.querySelector(".dr-msg"); if (m && msgs[tr.dataset.key]) m.textContent = msgs[tr.dataset.key]; });
  renderBoard(filtered);
  justExpanded = justOpened = null;
}

// Detail unfolded inside the table, under the row: a status bar, then three aligned panels with the same anatomy
// (title · content): citizen report, AI triage, instructions. Nothing repeats what the row already shows.
function detailRow(kind, c, r, asCard = false) {
  const key = rowKey(kind, kind === "case" ? c.id : r.report_id);
  const tri = effectiveTriage(r);
  const st = kind === "case" ? statusOf(c) : repStatus(r);
  const tag = (txt, cls = "") => `<span class="tag ${cls}">${esc(txt)}</span>`;
  const conf = typeof tri.confidence === "number" ? `${Math.round(tri.confidence * (tri.confidence <= 1 ? 100 : 1))}%` : "—";
  const risks = (tri.secondary_risks ?? []).map((k) => tag(t("type")[k] ?? k));
  const res = (tri.resources_needed ?? []).map((k) => tag(t("res")[k] ?? k, "res"));
  const steps = instructionsFor(r.incident.protocols, lang);
  const gps = r.location?.lat != null;
  const panel = (i, title, body) => `<section class="dr-panel" style="--i:${i}"><h4 class="dr-title">${title}</h4>${body}</section>`;
  const cls = `detail-row${justOpened === key ? " enter" : ""}${closing === key ? " leave" : ""}`;
  const open = asCard ? `<div class="${cls} bc-detail" data-key="${esc(key)}" data-case="${esc(c.id)}"><div class="dr"><div class="dr-in">`
    : `<tr class="${cls}" data-key="${esc(key)}" data-case="${esc(c.id)}"><td colspan="9"><div class="dr"><div class="dr-in">`;
  return `${open}
    <div class="dr-bar">
      <span class="dr-label">${t("d_status_l")}</span>
      <div class="dw-status" role="group" aria-label="${t("d_set_status")}" style="--s:${STATUS_FLOW.indexOf(st)}"><span class="seg-ink" aria-hidden="true"></span>
        ${STATUS_FLOW.map((s) => `<button type="button" data-status="${s}" data-key="${esc(key)}" aria-pressed="${s === st}">${t("status")[s]}</button>`).join("")}
      </div>
      <span class="dr-msg" role="status"></span>
      ${kind === "case" && c.count > 1 ? `<span class="dr-note">${t("d_case_head")(c.count)}</span>` : ""}
    </div>
    <div class="dr-grid">
      ${panel(0, kind === "case" && c.count > 1 ? `${t("d_sec_citizen")} · ${t("d_lead")}` : t("d_sec_citizen"), `
        <blockquote class="dr-quote">“${esc(r.original_text)}”</blockquote>
        <dl class="dr-facts">
          <div><dt>${t("d_reporter_l")}</dt><dd>${esc(r.reporter?.name)} <span class="muted">· ${esc(r.reporter?.document)}${r.reporter?.phone ? ` · ${esc(r.reporter.phone)}` : ""}</span></dd></div>
          <div><dt>${t("d_location")}</dt><dd>${gps ? `<span class="mono">${r.location.lat}, ${r.location.lng}</span> <span class="muted">±${r.location.accuracy_m} m</span> · <a href="https://www.google.com/maps?q=${r.location.lat},${r.location.lng}" target="_blank" rel="noopener">${t("d_open_map")}</a>` : `<span class="muted">${t("d_no_gps")}</span>`}</dd></div>
        </dl>`)}
      ${panel(1, t("d_sec_ai"), `
        <dl class="rc-params">
          <div><dt>${t("d_severity")}</dt><dd><span class="sev-dot" style="--c:${SEV_COLOR[tri.severity]}"></span>${t("sev")[tri.severity]}</dd></div>
          <div><dt>${t("d_people")}</dt><dd>${kind === "case" ? peopleOf(c) : (tri.people_affected ?? r.guided_form?.people ?? "—")}</dd></div>
          <div><dt>${t("d_victim")}</dt><dd>${t("victim")[tri.victim_status] ?? "—"}</dd></div>
          <div><dt>${t("d_incident")}</dt><dd>${t("type")[tri.primary_incident] ?? esc(tri.primary_incident)}</dd></div>
          <div><dt>${t("d_explosion")}</dt><dd class="${tri.explosion_risk ? "warn-txt" : ""}">${tri.explosion_risk ? t("yes") : t("no")}</dd></div>
          <div><dt>${t("d_confidence")}</dt><dd>${conf}</dd></div>
        </dl>
        <dl class="dr-facts">
          <div><dt>${t("d_resources")}</dt><dd class="tags">${res.join("") || "—"}</dd></div>
          <div><dt>${t("d_risks")}</dt><dd class="tags">${risks.join("") || "—"}</dd></div>
        </dl>
        ${tri.summary_en ? `<p class="dr-summary">${esc(tri.summary_en)}</p>` : ""}`)}
      ${panel(2, t("d_sec_steps"), steps.length ? `<ol class="rc-steps">${steps.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>` : `<p class="muted">—</p>`)}
    </div>
    <p class="dr-meta mono"><span>${esc(r.report_id)}</span><span>${t("d_engine")}: ${t("src")[r.processed_by]}${r.cloud_triage ? ` · ☁ ${t("d_cloud")}` : ""}</span><span>${esc(r.timestamp.replace("T", " ").slice(0, 16))}</span></p>
  </div></div>${asCard ? "</div>" : "</td></tr>"}`;
}

// "Ver" on a case unfolds its detail AND lists all its reports; "Cerrar" folds everything back together.
function toggleRow(kind, id) {
  const key = rowKey(kind, id);
  if (openRows.has(key)) {
    const drop = () => {
      openRows.delete(key);
      if (kind === "case") {
        expanded.delete(id);
        const c = caseById(id);
        c?.reports.forEach((r) => openRows.delete(rowKey("report", r.report_id)));
      }
      if (closing === key) closing = null;
      render();
    };
    if (reduceMotion.matches) return drop();
    closing = key;
    const tr = document.querySelector(`.detail-row[data-key="${CSS.escape(key)}"]`);
    tr?.classList.add("leave");
    document.querySelector(`.bcard[data-case="${CSS.escape(id)}"]`)?.classList.add("folding");
    if (kind === "case") document.querySelectorAll(`#cases-body tr[data-case="${CSS.escape(id)}"]`).forEach((r) => r.classList.add("leave"));
    setTimeout(drop, 320);
    return;
  }
  openRows.add(key);
  justOpened = key;
  if (kind === "case") {
    const c = caseById(id);
    if (c && c.count > 1 && !expanded.has(id)) { expanded.add(id); justExpanded = id; }
  } else {
    const c = clusters.find((x) => x.reports.some((r) => r.report_id === id));
    if (c) expanded.add(c.id);
  }
  render();
}
// From the map: unfold the case in the table and bring it into view.
function openDetail({ kind, id }) {
  if (!openRows.has(rowKey(kind, id))) toggleRow(kind, id);
  document.querySelector(`.detail-row[data-key="${CSS.escape(rowKey(kind, id))}"]`)?.scrollIntoView({ behavior: reduceMotion.matches ? "auto" : "smooth", block: "center" });
}

function onCasesClick(e) {
  const mr = e.target.closest("[data-move-r]");
  if (mr) {
    const r = reports.find((x) => x.report_id === mr.dataset.moveR);
    const k = r ? STATUS_FLOW.indexOf(repStatus(r)) + Number(mr.dataset.dir) : -1;
    if (r && k >= 0 && k < STATUS_FLOW.length) setStatus([r], STATUS_FLOW[k]);
    return;
  }
  const mv = e.target.closest("[data-move]");
  if (mv) {
    const c = caseById(mv.dataset.move);
    const k = STATUS_FLOW.indexOf(statusOf(c)) + Number(mv.dataset.dir);
    if (c && k >= 0 && k < STATUS_FLOW.length) setStatus(c.reports, STATUS_FLOW[k]);
    return;
  }
  const card = e.target.closest(".bcard");
  if (card && !e.target.closest(".bc-detail, button, a")) return toggleRow("case", card.dataset.case);
  const xp = e.target.closest("[data-xp]");
  if (xp) {
    const id = xp.dataset.xp;
    if (expanded.has(id)) expanded.delete(id); else { expanded.add(id); justExpanded = id; }
    return render();
  }
  const v = e.target.closest("[data-toggle]");
  if (v) return toggleRow(v.dataset.toggle, v.dataset.id);
  const s = e.target.closest("[data-status]");
  if (s) {
    const [kind, id] = [s.dataset.key.slice(0, s.dataset.key.indexOf(":")), s.dataset.key.slice(s.dataset.key.indexOf(":") + 1)];
    const c = kind === "case" ? clusters.find((x) => x.id === id) : null;
    const list = c ? c.reports : reports.filter((r) => r.report_id === id);
    const seg = s.closest(".dw-status");
    seg.style.setProperty("--s", STATUS_FLOW.indexOf(s.dataset.status));
    seg.querySelectorAll("[data-status]").forEach((b) => b.setAttribute("aria-pressed", String(b === s)));
    setStatus(list, s.dataset.status, s.closest(".detail-row").querySelector(".dr-msg"));
  }
}
$("#cases-body").addEventListener("click", onCasesClick);
$("#board").addEventListener("click", onCasesClick);

async function setStatus(list, status, msg) {
  // Responders may only touch triage fields (see firestore.rules). A case moves all its reports; a report moves alone.
  const batch = writeBatch(db);
  for (const r of list) {
    batch.update(doc(db, "reports", r.report_id), {
      status, assigned_to: auth.currentUser.email ?? auth.currentUser.uid, updated_at: serverTimestamp(),
      [`stage_times.${status}`]: serverTimestamp(), // when it entered this stage: drives the live stopwatches
    });
  }
  try {
    await batch.commit();
    const m = msg && (document.querySelector(`.detail-row[data-key="${CSS.escape(msg.closest(".detail-row")?.dataset.key ?? "")}"] .dr-msg`) ?? msg);
    if (m) m.textContent = t("d_saved");
  } catch (e) {
    console.error(e);
    if (msg) msg.textContent = t("d_err");
  }
}


// ---------- board view (Kanban by status): default; the table stays one click away ----------
let view = (() => { try { return localStorage.getItem("aftershock.view") ?? "board"; } catch { return "board"; } })();
if (view !== "board" && view !== "table") view = "board";
function glide(seg, value, attr) {
  const on = seg.querySelector(`[${attr}="${value}"]`);
  seg.querySelectorAll(`[${attr}]`).forEach((b) => b.setAttribute("aria-pressed", String(b === on)));
  const g = seg.querySelector(".seg-glider");
  if (!on.offsetWidth) return requestAnimationFrame(() => on.offsetWidth && glide(seg, value, attr));
  g.style.width = `${on.offsetWidth}px`;
  g.style.transform = `translateX(${on.offsetLeft - 3}px)`;
}
function applyView() {
  $("#table-view").hidden = view !== "table";
  $("#board").hidden = view !== "board";
  glide($("#view-seg"), view, "data-view");
}
$("#view-seg").addEventListener("click", (e) => {
  const b = e.target.closest("[data-view]");
  if (!b || b.dataset.view === view) return;
  view = b.dataset.view;
  boardIntro = true;
  try { localStorage.setItem("aftershock.view", view); } catch {}
  applyView();
  render();
});

let boardIntro = true;
// ---------- stage stopwatches ----------
const ms = (v) => (v?.toMillis ? v.toMillis() : typeof v === "string" ? Date.parse(v) : Number.isFinite(v) ? v : NaN);
const firstReportAt = (c) => Math.min(...c.reports.map((r) => Date.parse(r.timestamp)));
// When the case reached a stage: the first of its reports to get there (fallback: updated_at for older data).
function reachedAt(c, stage) {
  if (stage === "new") return firstReportAt(c);
  const times = c.reports.map((r) => ms(r.stage_times?.[stage]) || (repStatus(r) === stage ? ms(r.updated_at) : NaN)).filter(Number.isFinite);
  return times.length ? Math.min(...times) : NaN;
}
// Time in the CURRENT stage starts when the last report needed for it arrived there.
function stageSince(c) {
  const st = statusOf(c);
  if (st === "new") return Math.max(...c.reports.map((r) => Date.parse(r.timestamp)));   // since the latest report
  const times = c.reports.filter((r) => repStatus(r) === st).map((r) => ms(r.stage_times?.[st]) || ms(r.updated_at)).filter(Number.isFinite);
  return times.length ? Math.max(...times) : firstReportAt(c);
}
const clock = (msecs) => {
  const s = Math.max(0, Math.floor(msecs / 1000));
  const p = (n) => String(n).padStart(2, "0");
  return `${s >= 86400 ? `${Math.floor(s / 86400)}d ` : ""}${p(Math.floor(s / 3600) % 24)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`;
};
// Urgency thresholds (minutes) per severity: a RED case waiting 5 min is already critical.
let SLA = { RED: [2, 5], ORANGE: [5, 15], YELLOW: [10, 30], GREEN: [15, 60] };
// Thresholds and instruction texts can be tuned live from Remote Config.
onRemoteConfig((get) => {
  const sla = get("sla_minutes");
  for (const k of Object.keys(SLA)) if (Array.isArray(sla[k]) && sla[k].length === 2) SLA[k] = sla[k].map(Number);
  setProtocolOverrides(get("protocols_v1"));
});
function tickTimers() {
  const now = Date.now();
  document.querySelectorAll("[data-since]").forEach((el) => {
    const since = Number(el.dataset.since);
    const until = el.dataset.until ? Number(el.dataset.until) : now;
    const elapsed = until - since;
    const out = el.querySelector(".bt-time");
    if (out) out.textContent = clock(elapsed);
    if (el.dataset.until) return;
    const [warn, crit] = SLA[el.dataset.sev] ?? SLA.ORANGE;
    const m = elapsed / 60000;
    el.classList.toggle("t-warn", m >= warn && m < crit);
    el.classList.toggle("t-crit", m >= crit);
  });
}
setInterval(tickTimers, 1000);
// Exact time of the report + how long ago; the "ago" part refreshes itself every 30 s (no re-render needed).
const fullTime = (iso) => new Date(iso).toLocaleString(lang === "es" ? "es-CO" : "en-US", { dateStyle: "medium", timeStyle: "short" });
function agoLabel(iso) {
  const d = new Date(iso);
  const mins = Math.max(0, Math.floor((Date.now() - d.getTime()) / 60000));
  const hhmm = d.toLocaleTimeString(lang === "es" ? "es-CO" : "en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
  const sameDay = d.toDateString() === new Date().toDateString();
  const day = sameDay ? "" : ` ${d.toLocaleDateString(lang === "es" ? "es-CO" : "en-US", { day: "2-digit", month: "2-digit" })}`;
  return `${hhmm}${day} · ${t("ago")(mins)}`;
}
setInterval(() => document.querySelectorAll("[data-ago]").forEach((el) => (el.textContent = agoLabel(el.dataset.ago))), 30_000);
const lastCol = new Map(); // case id → column it was drawn in
const STATUS_COLOR = { new: "#f43f5e", acknowledged: "#f59e0b", dispatched: "#38bdf8", resolved: "#10b981" };
// Board: one card per report (a new request always shows up as its own card in "New");
// the table, map and KPIs keep grouping duplicates of the same incident.
let boardCases = new Map();
const SEV_PRI = { RED: 1, ORANGE: 2, YELLOW: 3, GREEN: 4 };
const caseById = (id) => (view === "board" ? boardCases.get(id) : null) ?? clusters.find((x) => x.id === id);   // a grouped case id = its first report id
function renderBoard(grouped) {
  const board = $("#board");
  if (board.hidden) return;
  const list = grouped.flatMap((g) => g.reports.map((r) => {
    const sev = effectiveTriage(r).severity;
    return { id: r.report_id, reports: [r], lead: r, count: 1, severity: sev, priority: SEV_PRI[sev] ?? 2, latest: r.timestamp,
      center: r.location?.lat != null ? { lat: r.location.lat, lng: r.location.lng } : null };
  }));
  boardCases = new Map(list.map((c) => [c.id, c]));
  // FLIP: remember where each card was so moves between columns glide instead of jumping
  const before = new Map([...board.querySelectorAll(".bcard")].map((el) => [el.dataset.case, el.getBoundingClientRect()]));
  const now = Date.now();
  const byStatus = Object.fromEntries(STATUS_FLOW.map((s) => [s, []]));
  for (const c of list) {
    const st = statusOf(c);
    // A card that changes column (drag, ‹ ›, its own status buttons or another responder) folds back up.
    if (lastCol.has(c.id) && lastCol.get(c.id) !== st) openRows.delete(rowKey("case", c.id));
    lastCol.set(c.id, st);
    byStatus[st].push(c);
  }
  const card = (c, st) => {
    const tri = effectiveTriage(c.lead);
    const open = openRows.has(rowKey("case", c.id));
    const k = STATUS_FLOW.indexOf(st);
    return `<article class="bcard sev-${c.severity}${open ? " open" : ""}${justOpened === rowKey("case", c.id) ? " opening" : ""}" data-case="${esc(c.id)}" draggable="true" style="--c:${SEV_COLOR[c.severity]}" tabindex="0" aria-expanded="${open}">
      <header class="bc-head"><span class="sev-dot" style="--c:${SEV_COLOR[c.severity]}"></span><b class="mono">${esc(c.lead.emergency_code)}</b><time class="bc-ago mono" data-ago="${esc(c.latest)}" datetime="${esc(c.latest)}" title="${esc(fullTime(c.latest))}">${agoLabel(c.latest)}</time></header>
      ${stopwatch(c, st)}
      <p class="bc-type">${t("type")[tri.primary_incident]}</p>
      <p class="bc-quote">“${esc(c.lead.original_text)}”</p>
      <footer class="bc-foot">
        ${c.count > 1 ? `<span class="bc-pill">${c.count} ${t("noun_reports")[1]}</span>` : ""}
        <span class="bc-pill">${t("b_people")(peopleOf(c))}</span>
        <span class="src-tag src-${sourceOf(c)}">${t("src")[sourceOf(c)]}</span>
        <span class="bc-move">
          <button type="button" data-move="${esc(c.id)}" data-dir="-1" aria-label="${t("b_prev")}" ${k === 0 ? "disabled" : ""}>‹</button>
          <button type="button" data-move="${esc(c.id)}" data-dir="1" aria-label="${t("b_next")}" ${k === STATUS_FLOW.length - 1 ? "disabled" : ""}>›</button>
        </span>
      </footer>
      ${open ? cardDetail(c) : ""}
    </article>`;
  };
  board.innerHTML = STATUS_FLOW.map((s) => `
    <section class="bcol" data-col="${s}" style="--s:${STATUS_COLOR[s]}">
      <header class="bcol-head"><span class="bcol-dot"></span><h3>${t("status")[s]}</h3><span class="bcol-n mono">${byStatus[s].length}</span></header>
      <div class="bcol-body">${byStatus[s].sort((a, b) => a.priority - b.priority || b.latest.localeCompare(a.latest)).map((c) => card(c, s)).join("") || `<p class="bcol-empty">${t("b_empty")}</p>`}</div>
    </section>`).join("");
  board.classList.toggle("intro", boardIntro); // cards rise in only on first show / view switch, not on every live update
  boardIntro = false;
  if (reduceMotion.matches || !before.size) return;
  board.querySelectorAll(".bcard").forEach((el) => {
    const a = before.get(el.dataset.case);
    if (!a) return;
    const b = el.getBoundingClientRect();
    const dx = a.left - b.left, dy = a.top - b.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 460, easing: "cubic-bezier(.22, 1, .36, 1)" });
  });
}

function stopwatch(c, st) {
  const resolved = st === "resolved";
  const since = resolved ? firstReportAt(c) : stageSince(c);
  const until = resolved ? reachedAt(c, "resolved") : NaN;
  const frozen = resolved && Number.isFinite(until);
  const [warn, crit] = SLA[c.severity] ?? SLA.ORANGE;
  const m = ((frozen ? until : Date.now()) - since) / 60000;
  const level = resolved ? " t-done" : m >= crit ? " t-crit" : m >= warn ? " t-warn" : "";
  return `<div class="btimer${level}" data-since="${since}"${frozen ? ` data-until="${until}"` : ""} data-sev="${c.severity}">
    <span class="bt-label">${resolved ? t("t_total") : t("t_in")(t("status_short")[st])}</span>
    <span class="bt-time mono">${clock((frozen ? until : Date.now()) - since)}</span>
  </div>`;
}

// How long the case spent in each stage: New → Acknowledged → Dispatched → Resolved.
function stageTimeline(c) {
  const cur = STATUS_FLOW.indexOf(statusOf(c));
  const at = STATUS_FLOW.map((s) => reachedAt(c, s));
  return `<ol class="stl">${STATUS_FLOW.map((s, i) => {
    const start = at[i];
    const end = i < cur ? at.slice(i + 1).find(Number.isFinite) : NaN;
    const state = i < cur ? "past" : i === cur ? "now" : "next";
    const live = state === "now" && s !== "resolved" && Number.isFinite(start);
    const dur = state === "past" && Number.isFinite(start) && Number.isFinite(end) ? clock(end - start)
      : s === "resolved" && state === "now" ? "✓" : "—";
    return `<li class="stl-${state}" style="--s:${STATUS_COLOR[s]}"><span class="stl-name">${t("status_short")[s]}</span>${live
      ? `<span class="stl-dur mono" data-since="${start}" data-sev="${c.severity}"><span class="bt-time">${clock(Date.now() - start)}</span></span>`
      : `<span class="stl-dur mono">${dur}</span>`}</li>`;
  }).join("")}</ol>`;
}

// Compact detail inside a board card: only what the card doesn't already show.
function cardDetail(c) {
  const r = byNewest(c)[0];
  const key = rowKey("case", c.id);
  const tri = effectiveTriage(r);
  const st = statusOf(c);
  const conf = typeof tri.confidence === "number" ? `${Math.round(tri.confidence * (tri.confidence <= 1 ? 100 : 1))}%` : "—";
  const steps = instructionsFor(r.incident.protocols, lang);
  const gps = r.location?.lat != null;
  const fact = (label, value, cls = "") => `<span class="bd-fact ${cls}"><i>${label}</i>${value}</span>`;
  const cls = `detail-row bc-detail${justOpened === key ? " enter" : ""}${closing === key ? " leave" : ""}`;
  return `<div class="${cls}" data-key="${esc(key)}" data-case="${esc(c.id)}"><div class="dr"><div class="dr-in bd">
    <div class="dw-status bd-status" role="group" aria-label="${t("d_set_status")}" style="--s:${STATUS_FLOW.indexOf(st)}"><span class="seg-ink" aria-hidden="true"></span>
      ${STATUS_FLOW.map((s) => `<button type="button" data-status="${s}" data-key="${esc(key)}" aria-pressed="${s === st}">${t("status_short")[s]}</button>`).join("")}
    </div>
    <span class="dr-msg" role="status"></span>
    ${stageTimeline(c)}
    <p class="bd-line">${esc(r.reporter?.name)} <span class="muted">· ${esc(r.reporter?.document)}</span>${gps ? ` · <a href="https://www.google.com/maps?q=${r.location.lat},${r.location.lng}" target="_blank" rel="noopener">📍 ${t("d_map_short")}</a>` : ` · <span class="muted">${t("d_no_gps")}</span>`}</p>
    <div class="bd-facts">
      ${fact(t("d_victim"), t("victim")[tri.victim_status] ?? "—")}
      ${fact(t("d_explosion"), tri.explosion_risk ? t("yes") : t("no"), tri.explosion_risk ? "warn" : "")}
      ${fact(t("d_confidence"), conf)}
    </div>
    ${(tri.resources_needed ?? []).length ? `<div class="bd-tags">${tri.resources_needed.map((k) => `<span class="tag res">${esc(t("res")[k] ?? k)}</span>`).join("")}</div>` : ""}
    ${steps.length ? `<details class="bd-steps"><summary>${t("d_sec_steps")} <span class="mono">(${steps.length})</span></summary><ol class="rc-steps">${steps.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></details>` : ""}
    ${c.count > 1 ? `<ol class="bc-reports">${byNewest(c).map((x) => {
      const k = STATUS_FLOW.indexOf(repStatus(x));
      // each report moves on its own: ‹ › or drag the row onto another column
      return `<li draggable="true" data-rid="${esc(x.report_id)}" title="${esc(x.original_text)}"><span class="sev-dot" style="--c:${SEV_COLOR[effectiveTriage(x).severity]}"></span><span class="bc-r-txt">“${esc(x.original_text)}”</span>
        <span class="bc-r-move"><button type="button" data-move-r="${esc(x.report_id)}" data-dir="-1" aria-label="${t("b_prev")}" ${k === 0 ? "disabled" : ""}>‹</button><span class="st st-${repStatus(x)}">${t("status_short")[repStatus(x)]}</span><button type="button" data-move-r="${esc(x.report_id)}" data-dir="1" aria-label="${t("b_next")}" ${k === STATUS_FLOW.length - 1 ? "disabled" : ""}>›</button></span>
        <span class="mono muted">${esc(x.timestamp.slice(11, 16))}</span></li>`;
    }).join("")}</ol>` : ""}
  </div></div></div>`;
}

// drag a card to another column to change the status of every report in the case
let dragId = null, dragRid = null;
$("#board").addEventListener("dragstart", (e) => {
  const row = e.target.closest?.(".bc-reports li[data-rid]");
  if (row) {
    dragRid = row.dataset.rid;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", dragRid);
    requestAnimationFrame(() => row.classList.add("dragging"));
    return;
  }
  const el = e.target.closest?.(".bcard");
  if (!el || e.target.closest(".bc-detail")) return;
  dragId = el.dataset.case;
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", dragId);
  requestAnimationFrame(() => el.classList.add("dragging"));
});
$("#board").addEventListener("dragend", () => {
  dragId = dragRid = null;
  $("#board").querySelectorAll(".dragging, .drop-over").forEach((el) => el.classList.remove("dragging", "drop-over"));
});
$("#board").addEventListener("dragover", (e) => {
  const col = e.target.closest(".bcol");
  if (!col || !(dragId || dragRid)) return;
  e.preventDefault();
  $("#board").querySelectorAll(".drop-over").forEach((x) => x !== col && x.classList.remove("drop-over"));
  col.classList.add("drop-over");
});
$("#board").addEventListener("drop", (e) => {
  const col = e.target.closest(".bcol");
  if (!col || !(dragId || dragRid)) return;
  e.preventDefault();
  if (dragRid) {
    const r = reports.find((x) => x.report_id === dragRid);
    if (r && repStatus(r) !== col.dataset.col) setStatus([r], col.dataset.col);
    return;
  }
  const c = caseById(dragId);
  if (c && statusOf(c) !== col.dataset.col) setStatus(c.reports, col.dataset.col);
});
$("#board").addEventListener("keydown", (e) => {
  const el = e.target.closest(".bcard");
  if (el && e.target === el && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); toggleRow("case", el.dataset.case); }
});

// ---------- AI situation brief (hybrid: Gemini Nano on this machine if available, cloud otherwise) ----------
const briefModel = getGenerativeModel(ai, {
  mode: InferenceMode.PREFER_ON_DEVICE,
  inCloudParams: { model: CLOUD_MODEL, generationConfig: { temperature: 0.2, maxOutputTokens: 400 } },
});
$("#brief-btn").addEventListener("click", async () => {
  const box = $("#brief");
  const open = clusters.filter((c) => statusOf(c) !== "resolved").slice(0, 15);
  if (!open.length) { box.innerHTML = `<p class="muted">${t("no_data")}</p>`; return; }
  box.dataset.filled = "1";
  box.innerHTML = `<p class="muted">${t("brief_working")}</p>`;
  const lines = open.map((c, i) => {
    const tri = effectiveTriage(c.lead);
    return `${i + 1}. ${c.lead.emergency_code} | reports: ${c.count} | people: ${peopleOf(c)} | status: ${statusOf(c)} | ${tri.summary_en}`;
  }).join("\n");
  const prompt = `You are assisting an emergency operations center after an earthquake.
Write a situation brief in ${lang === "es" ? "Spanish" : "English"} with at most 5 short bullet points ("- "), most urgent first.
Mention case codes. Recommend which teams to dispatch first. Do not invent facts beyond the list.

Open cases (most urgent first):
${lines}`;
  try {
    const res = await briefModel.generateContent(prompt);
    const where = res.response.inferenceSource === "on_device" ? "on_device" : "in_cloud";
    const items = res.response.text().split("\n").map((l) => l.replace(/^[-*•]\s*/, "").trim()).filter(Boolean);
    box.innerHTML = `<ul>${items.map((l) => `<li>${esc(l.replace(/\*\*/g, ""))}</li>`).join("")}</ul>
      <p class="src-tag src-${where}">${t("src")[where]}</p>`;
  } catch (e) {
    console.error(e);
    box.innerHTML = `<p class="error">${t("brief_error")}</p>`;
  }
});

paintStatic();
loader.step(12, "ld_m_session", 0);
