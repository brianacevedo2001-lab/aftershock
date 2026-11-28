import "../styles.css";
import "./command.css";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { signInWithEmailAndPassword, onAuthStateChanged, signOut } from "firebase/auth";
import { collection, doc, getDoc, onSnapshot, orderBy, query, limit, writeBatch, serverTimestamp } from "firebase/firestore";
import { getGenerativeModel, InferenceMode } from "firebase/ai";
import { auth, db, ai } from "../firebase.js";
import { CLOUD_MODEL } from "../ai/triage.js";
import { instructionsFor } from "../ai/protocols.js";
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
    const cls = `mk${hot ? " hot" : ""}${st === "resolved" ? " done" : ""}${sel && (sel.id === c.id || c.reports.some((r) => r.report_id === sel.id)) ? " sel" : ""}`;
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
let justExpanded = null;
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
  const caseRow = (c) => {
    const tri = effectiveTriage(c.lead);
    const st = statusOf(c);
    const exp = expanded.has(c.id);
    const count = c.count > 1
      ? `<button type="button" class="xp" data-xp="${esc(c.id)}" aria-expanded="${exp}" title="${t(exp ? "xp_hide" : "xp_show")}" aria-label="${t(exp ? "xp_hide" : "xp_show")}"><span class="mono">${c.count}</span><span class="chev" aria-hidden="true"></span></button>`
      : c.count;
    return `<tr class="case-row${exp ? " expanded" : ""}">
        <td><button class="btn small" data-open="${esc(c.id)}">${t("view")}</button></td>
        <td><span class="sev-dot" style="--c:${SEV_COLOR[c.severity]}"></span>${t("sev")[c.severity]}</td>
        <td class="mono">${esc(c.lead.emergency_code)}</td>
        <td>${t("type")[tri.primary_incident]}</td>
        <td class="num">${count}</td>
        <td class="num">${peopleOf(c)}</td>
        <td><span class="st st-${st}">${t("status")[st]}</span></td>
        <td><span class="src-tag src-${sourceOf(c)}">${t("src")[sourceOf(c)]}</span>${c.lead.cloud_triage ? " ☁" : ""}</td>
        <td class="mono">${fmtTime(c.latest)}</td>
      </tr>`;
  };
  const reportRow = (r, k, list, c) => {
    const tri = effectiveTriage(r);
    const st = repStatus(r);
    return `<tr class="sub-row${k === list.length - 1 ? " last" : ""}${justExpanded === c.id ? " enter" : ""}" style="--i:${k}">
        <td><button class="btn small ghost" data-open-r="${esc(r.report_id)}">${t("view")}</button></td>
        <td><span class="tree" aria-hidden="true"></span><span class="sev-dot" style="--c:${SEV_COLOR[tri.severity]}"></span>${t("sev")[tri.severity]}</td>
        <td class="mono">${esc(r.emergency_code)}</td>
        <td class="sub-txt" title="${esc(r.original_text)}">“${esc(r.original_text)}”</td>
        <td class="num"><span class="muted mono">${k + 1}/${list.length}</span></td>
        <td class="num">${tri.people_affected ?? r.guided_form?.people ?? "—"}</td>
        <td><span class="st st-${st}">${t("status")[st]}</span></td>
        <td><span class="src-tag src-${r.processed_by}">${t("src")[r.processed_by]}</span>${r.cloud_triage ? " ☁" : ""}</td>
        <td class="mono">${fmtTime(r.timestamp)}</td>
      </tr>`;
  };
  $("#cases-body").innerHTML = page.length
    ? page.map((c) => caseRow(c) + (expanded.has(c.id) ? byNewest(c).map((r, k, list) => reportRow(r, k, list, c)).join("") : "")).join("")
    : `<tr><td colspan="9" class="empty">${clusters.length ? t("none") : t("no_data")}</td></tr>`;
  justExpanded = null;
  if (sel) renderDetail();
  else markOpenRow();
}
$("#cases-body").addEventListener("click", (e) => {
  const xp = e.target.closest("[data-xp]");
  if (xp) {
    const id = xp.dataset.xp;
    if (expanded.has(id)) expanded.delete(id); else { expanded.add(id); justExpanded = id; }
    return render();
  }
  const b = e.target.closest("[data-open]");
  if (b) return openDetail({ kind: "case", id: b.dataset.open });
  const r = e.target.closest("[data-open-r]");
  if (r) openDetail({ kind: "report", id: r.dataset.openR });
});

// ---------- detail: side panel (aside) that slides in; the table and map stay usable next to it ----------
// sel = { kind: "case", id: <case id> } shows every report of the case and moves them together;
// sel = { kind: "report", id: <report id> } handles one report on its own, with ‹ › to walk the case.
let sel = null, shownKey = null, opener = null;
const drawer = $("#detail"), scrim = $("#scrim");

function openDetail(next) {
  // "Ver" on the row that is already open closes the panel (toggle).
  if (!drawer.hidden && sel?.kind === next.kind && sel?.id === next.id) { closeDetail(); return; }
  if (drawer.hidden) opener = document.activeElement;
  sel = next;
  renderDetail();
  if (drawer.hidden) {
    drawer.hidden = false; scrim.hidden = false;
    document.body.classList.add("aside-open");
    requestAnimationFrame(() => requestAnimationFrame(() => { drawer.classList.add("in"); scrim.classList.add("in"); }));
    drawer.focus({ preventScroll: true });
  }
}
function closeDetail() {
  if (drawer.hidden) return;
  sel = shownKey = null;
  drawer.classList.remove("in"); scrim.classList.remove("in");
  document.body.classList.remove("aside-open");
  const done = () => { if (!drawer.classList.contains("in")) { drawer.hidden = true; scrim.hidden = true; } };
  reduceMotion.matches ? done() : drawer.addEventListener("transitionend", done, { once: true });
  markOpenRow();
  opener?.focus?.({ preventScroll: true });
}
$("#d-close").addEventListener("click", closeDetail);
scrim.addEventListener("click", closeDetail);
addEventListener("keydown", (e) => {
  if (drawer.hidden) return;
  if (e.key === "Escape") closeDetail();
  if (sel?.kind === "report" && (e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.target.closest("input, select, textarea")) step(e.key === "ArrowRight" ? 1 : -1);
});
function markOpenRow() {
  const attr = sel?.kind === "report" ? "data-open-r" : "data-open";
  $("#cases-body").querySelectorAll("tr").forEach((tr) => {
    const on = Boolean(sel) && tr.querySelector(`[${attr}="${CSS.escape(sel.id)}"]`) != null;
    tr.classList.toggle("is-open", on);
    const b = tr.querySelector("[data-open], [data-open-r]");
    b?.setAttribute("aria-pressed", String(on));
    if (b) b.textContent = t(on ? "hide" : "view");
  });
}
let navDir = 0;
function step(dir) {
  const c = clusters.find((x) => x.reports.some((r) => r.report_id === sel.id));
  if (!c) return;
  const list = byNewest(c);
  const k = list.findIndex((r) => r.report_id === sel.id);
  navDir = dir;
  openDetail({ kind: "report", id: list[(k + dir + list.length) % list.length].report_id });
}
$("#d-prev").addEventListener("click", () => step(-1));
$("#d-next").addEventListener("click", () => step(1));

function reportCard(r, i, total) {
  const tri = effectiveTriage(r);
  const loc = r.location?.lat != null
    ? `${r.location.lat}, ${r.location.lng} <span class="muted">±${r.location.accuracy_m} m</span> · <a href="https://www.google.com/maps?q=${r.location.lat},${r.location.lng}" target="_blank" rel="noopener">${t("d_open_map")}</a>`
    : t("d_no_gps");
  const tag = (txt, cls = "") => `<span class="tag ${cls}">${esc(txt)}</span>`;
  const conf = typeof tri.confidence === "number" ? `${Math.round(tri.confidence * (tri.confidence <= 1 ? 100 : 1))}%` : "—";
  const risks = (tri.secondary_risks ?? []).map((k) => tag(t("type")[k] ?? k));
  const res = (tri.resources_needed ?? []).map((k) => tag(t("res")[k] ?? k, "res"));
  const steps = instructionsFor(r.incident.protocols, lang);
  const time = esc(r.timestamp.replace("T", " ").slice(5, 16));
  const body = `
      <p class="rc-loc"><span class="pin" aria-hidden="true">📍</span>${loc}</p>
      <figure class="rc-quote">
        <figcaption>${t("d_says")}</figcaption>
        <blockquote>“${esc(r.original_text)}”</blockquote>
        <p class="rc-who">${esc(r.reporter?.name)} · ${esc(r.reporter?.document)}${r.reporter?.phone ? ` · ${esc(r.reporter.phone)}` : ""}</p>
      </figure>
      <dl class="rc-params">
        <div><dt>${t("d_severity")}</dt><dd><span class="sev-dot" style="--c:${SEV_COLOR[tri.severity]}"></span>${t("sev")[tri.severity]}</dd></div>
        <div><dt>${t("d_people")}</dt><dd>${tri.people_affected ?? r.guided_form?.people ?? "—"}</dd></div>
        <div><dt>${t("d_victim")}</dt><dd>${t("victim")[tri.victim_status] ?? "—"}</dd></div>
        <div><dt>${t("d_incident")}</dt><dd>${t("type")[tri.primary_incident] ?? esc(tri.primary_incident)}</dd></div>
        <div><dt>${t("d_explosion")}</dt><dd class="${tri.explosion_risk ? "warn-txt" : ""}">${tri.explosion_risk ? t("yes") : t("no")}</dd></div>
        <div><dt>${t("d_confidence")}</dt><dd>${conf}</dd></div>
      </dl>
      ${risks.length || res.length ? `<div class="rc-tags">${res.join("")}${risks.length ? `<span class="rc-tags-sep" aria-hidden="true"></span>${risks.join("")}` : ""}</div>` : ""}
      ${tri.summary_en ? `<p class="rc-summary"><b>${t("d_summary")}</b> ${esc(tri.summary_en)}</p>` : ""}
      ${steps.length ? `<p class="rc-sub">${t("d_protocols")}</p><ol class="rc-steps">${steps.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>` : ""}
      <p class="rc-id mono">${esc(r.report_id)}</p>`;
  const head = `<span class="mono rc-code">${esc(r.emergency_code)}</span>
      <span class="src-tag src-${r.processed_by}">${t("src")[r.processed_by]}</span>${r.cloud_triage ? `<span class="src-tag src-in_cloud">☁</span>` : ""}
      <span class="rc-time mono">${time}</span>`;
  if (total === 1) return `<article class="rep-card" style="--i:${i}"><header class="rc-head">${head}</header>${body}</article>`;
  // Several reports of the same incident: each one folds, the newest opens first.
  return `<details class="rep-card" style="--i:${i}" data-rid="${esc(r.report_id)}" ${i === 0 ? "open" : ""}>
      <summary class="rc-head">${head}<span class="chev" aria-hidden="true"></span><span class="rc-snip">“${esc(r.original_text)}”</span></summary>
      <div class="rc-inner">${body}</div></details>`;
}

function renderDetail() {
  const c = sel.kind === "case"
    ? clusters.find((x) => x.id === sel.id)
    : clusters.find((x) => x.reports.some((r) => r.report_id === sel.id));
  if (!c) { closeDetail(); return; }
  const list = byNewest(c);
  const one = sel.kind === "report" ? list.find((r) => r.report_id === sel.id) : null;
  const key = `${sel.kind}:${sel.id}`;
  const fresh = shownKey !== key; // another case/report: animate in; a live update: keep scroll and folds
  const st = one ? repStatus(one) : statusOf(c);
  const tri = effectiveTriage(one ?? c.lead);
  const sev = one ? tri.severity : c.severity;
  $("#dw-head").className = `dw-head sev-${sev}`;
  $("#d-kicker").textContent = one
    ? `${t("d_report_of")(list.indexOf(one) + 1, list.length)} · ${t("type")[tri.primary_incident]}`
    : `${t("sev")[c.severity]} · ${t("type")[tri.primary_incident]} · ${c.count} ${t("noun_reports")[c.count === 1 ? 0 : 1]}`;
  $("#d-title").textContent = (one ?? c.lead).emergency_code;
  $("#d-close").setAttribute("aria-label", t("d_close"));
  $("#d-nav").hidden = !one || list.length < 2;
  $("#d-pos").textContent = one ? `${list.indexOf(one) + 1}/${list.length}` : "";
  $("#d-prev").setAttribute("aria-label", t("d_prev"));
  $("#d-next").setAttribute("aria-label", t("d_next"));
  $("#d-status").setAttribute("aria-label", t("d_set_status"));
  $("#d-status").title = one ? "" : t("d_case_note");
  $("#d-status").style.setProperty("--s", STATUS_FLOW.indexOf(st));
  $("#d-status").innerHTML = `<span class="seg-ink" aria-hidden="true"></span>` + STATUS_FLOW.map((s) =>
    `<button type="button" data-status="${s}" aria-pressed="${s === st}">${t("status")[s]}</button>`).join("");
  const body = $("#detail-body");
  const keepOpen = new Set([...body.querySelectorAll("details[open]")].map((d) => d.dataset.rid));
  const scroll = body.scrollTop;
  body.innerHTML = (one ? [one] : list).map((r, i, arr) => reportCard(r, i, arr.length)).join("")
    + (one && list.length > 1 ? `<button type="button" class="btn small dw-case" id="d-case">${t("d_whole_case")} (${list.length})</button>` : "");
  $("#d-case")?.addEventListener("click", () => openDetail({ kind: "case", id: c.id }));
  if (fresh) {
    $("#d-msg").textContent = "";
    body.scrollTop = 0;
    drawer.classList.remove("swap", "go-next", "go-prev"); void drawer.offsetWidth;
    drawer.classList.add("swap", navDir > 0 ? "go-next" : navDir < 0 ? "go-prev" : "swap");
  } else {
    body.querySelectorAll("details").forEach((d) => (d.open = keepOpen.has(d.dataset.rid)));
    body.scrollTop = scroll;
  }
  navDir = 0;
  shownKey = key;
  $("#d-status").querySelectorAll("[data-status]").forEach((b) => b.addEventListener("click", () => setStatus(one ? [one] : c.reports, b.dataset.status)));
  if (one && !expanded.has(c.id)) { expanded.add(c.id); render(); return; } // show the report's row in the table
  markOpenRow();
}

async function setStatus(list, status) {
  $("#d-status").style.setProperty("--s", STATUS_FLOW.indexOf(status));
  // Responders may only touch triage fields (see firestore.rules). A case moves all its reports; a report moves alone.
  const batch = writeBatch(db);
  for (const r of list) {
    batch.update(doc(db, "reports", r.report_id), { status, assigned_to: auth.currentUser.email ?? auth.currentUser.uid, updated_at: serverTimestamp() });
  }
  try {
    await batch.commit();
    $("#d-msg") && ($("#d-msg").textContent = t("d_saved"));
  } catch (e) {
    console.error(e);
    $("#d-msg") && ($("#d-msg").textContent = t("d_err"));
  }
}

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
