import "./styles.css";
import { voiceSupported, unlock as unlockVoice, speakLines, stop as stopVoice } from "./voice.js";
import { t, lang, setLang } from "./i18n.js";
import { onRemoteConfig } from "./firebase.js";
import { setProtocolOverrides } from "./ai/protocols.js";
onRemoteConfig((get) => setProtocolOverrides(get("protocols_v1")));
import { icon } from "./icons.js";
import { instructionsFor } from "./ai/protocols.js";
import { triageReport, onDeviceStatus, prepareOnDeviceModel } from "./ai/triage.js";
import { assembleReport, getLocation } from "./ai/report.js";
import { enqueue, allReports, getReport, pendingCount, onQueueChange, ensureSignedIn, flush } from "./queue.js";

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const view = $("#view");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

// ---------- profile ----------
const PROFILE_KEY = "aftershock.profile.v1";
const loadProfile = () => { try { return JSON.parse(localStorage.getItem(PROFILE_KEY) || "null"); } catch { return null; } };
const saveProfile = (p) => { try { localStorage.setItem(PROFILE_KEY, JSON.stringify(p)); } catch {} };

// ---------- top bar & tabs ----------
const TABS = ["report", "history", "onboarding"];
function renderBar() {
  const n = pendingCount();
  const net = $("#net");
  net.className = `net ${navigator.onLine ? "ok" : "off"}`;
  net.lastElementChild.textContent = navigator.onLine ? t("online") : t("offline");
  $("#pending").hidden = !n;
  $("#pending").innerHTML = n ? `${icon("clock", 14)}${t("pending_short")(n)}` : "";
  $("#pending").title = n ? t("pending")(n) : "";
  $("#lang").textContent = lang === "es" ? "EN" : "ES";
  $("#tab-report").innerHTML = `${icon("alert", 22)}<span>${t("report_tab")}</span>`;
  $("#tab-history").innerHTML = `${icon("history", 22)}<span>${t("my_reports")}</span>`;
  $("#tab-profile").innerHTML = `${icon("user", 22)}<span>${t("edit_profile")}</span>`;
}
addEventListener("online", () => { renderBar(); renderStrip(); if (state.screen === "onboarding") checkReadiness(); });
addEventListener("offline", () => { renderBar(); renderStrip(); });
onQueueChange(() => { renderBar(); if (state.screen === "result") refreshResultStatus(); if (state.screen === "history") render(); });

$("#lang").addEventListener("click", () => { setLang(lang === "es" ? "en" : "es"); renderBar(); render(); });
$("#tab-report").addEventListener("click", () => go("report"));
$("#tab-history").addEventListener("click", () => go("history"));
$("#tab-profile").addEventListener("click", () => go("onboarding", { obStep: 1 }));

// ---------- state & router ----------
const FLAGS = ["trapped", "injured", "unconscious", "gas", "fire", "collapse", "flooding", "safe"];
const state = {
  screen: "report", draft: { text: "", form: {} }, current: null, question: null,
  aiStatus: "unavailable", aiProgress: 0, obStep: 1, obDraft: null,
};

// Screen changes animate with the View Transitions API when available (progressive enhancement).
function go(screen, extra = {}) {
  if (screen !== "result") stopVoice();
  const update = () => {
    Object.assign(state, { screen }, extra);
    // analyzing / question / result belong to the "Report" tab.
    const tab = TABS.includes(screen) ? screen : "report";
    document.querySelector(".tabs").style.setProperty("--tab", TABS.indexOf(tab));
    document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-current", String(b.dataset.screen === tab)));
    render();
  };
  if (!document.startViewTransition || reduceMotion.matches) { update(); view.focus({ preventScroll: true }); return; }
  const tr = document.startViewTransition(update);
  // A transition interrupted by the next one (fast offline triage) rejects; the DOM is updated anyway.
  tr.ready.catch(() => {});
  tr.finished.catch(() => {}).finally(() => view.focus({ preventScroll: true }));
}

function render() {
  view.dataset.screen = state.screen;
  ({ onboarding, report, analyzing, question, result, history })[state.screen]();
}

// ---------- onboarding: 2 short steps, each fits on one screen ----------
function onboarding() {
  const p = state.obDraft ?? loadProfile() ?? { name: "", docType: "CC", docNumber: "", phone: "" };
  state.obDraft = p;
  const step = state.obStep;
  const dots = `<div class="steps-dots" aria-label="${t("step_of")(step, 2)}">${[1, 2].map((i) => `<i class="${i <= step ? "on" : ""}"></i>`).join("")}</div>`;
  if (step === 1) {
    view.innerHTML = `
      <section class="screen ob">
        <header class="ob-head stagger">
          ${dots}
          <h1>${t("ob_title")}</h1>
          <p class="muted">${t("ob_sub")}</p>
        </header>
        <form class="card glass stagger" id="profile" novalidate>
          <h2>${icon("user", 18)} ${t("ob_profile")}</h2>
          <label class="field"><span>${t("name")}</span><input name="name" required autocomplete="name" value="${esc(p.name)}"></label>
          <div class="row">
            <label class="field narrow"><span>${t("doc_type")}</span>
              <select name="docType">${["CC", "TI", "CE", "PA", "ID"].map((d) => `<option ${d === p.docType ? "selected" : ""}>${d}</option>`).join("")}</select>
            </label>
            <label class="field"><span>${t("doc_number")}</span><input name="docNumber" required inputmode="numeric" autocomplete="off" value="${esc(p.docNumber)}"></label>
          </div>
          <label class="field"><span>${t("phone")}</span><input name="phone" type="tel" autocomplete="tel" value="${esc(p.phone)}"></label>
          <p class="hint">${icon("lock", 14)} ${t("doc_hint")}</p>
        </form>
        <button class="btn primary big stagger" id="next" type="submit" form="profile">${t("next")} ${icon("arrow", 20)}</button>
      </section>`;
    $("#profile").addEventListener("submit", (e) => {
      e.preventDefault();
      const form = e.target;
      const f = Object.fromEntries(new FormData(form));
      const bad = [...form.querySelectorAll("[required]")].find((i) => !i.value.trim());
      if (bad) { bad.focus(); bad.closest(".field").classList.add("invalid"); return; }
      state.obDraft = { ...f, name: f.name.trim(), docNumber: f.docNumber.replace(/\D/g, "") };
      go("onboarding", { obStep: 2 });
    });
    view.querySelectorAll("input").forEach((i) => i.addEventListener("input", () => i.closest(".field").classList.remove("invalid")));
    return;
  }
  view.innerHTML = `
    <section class="screen ob">
      <header class="ob-head stagger">
        ${dots}
        <h1>${t("ob_ready")}</h1>
        <p class="muted">${t("ob_sub")}</p>
      </header>
      <ul class="checks card glass stagger" id="checks"></ul>
      <div class="ob-actions stagger">
        <button class="btn ghost" id="back" type="button">${icon("back", 18)} ${t("back")}</button>
        <button class="btn primary big" id="start" type="button">${t("start")} ${icon("check", 20)}</button>
      </div>
    </section>`;
  $("#back").addEventListener("click", () => go("onboarding", { obStep: 1 }));
  $("#start").addEventListener("click", () => {
    saveProfile({ ...state.obDraft, ready: true });
    go("report");
  });
  renderChecks();
}

// Only the checklist is redrawn while checks run.
function renderChecks() {
  const ul = $("#checks");
  if (!ul) return;
  const ai = state.aiStatus;
  const aiText = ai === "downloading" ? `${t("ai_downloading")} ${state.aiProgress}%` : t(`ai_${ai}`);
  const row = (done, ic, title, extra = "") =>
    `<li class="${done === true ? "done" : done === "info" ? "info" : ""}">
      <span class="check-ic">${done === true ? icon("check", 16, "draw") : icon(ic, 16)}</span>
      <span class="check-tx">${title}${extra}</span></li>`;
  ul.innerHTML =
    row(Boolean(state.swReady), "download", t("chk_app")) +
    row(Boolean(state.signedIn), "lock", t("chk_session"), !state.signedIn && !navigator.onLine ? ` <small>(${t("needs_signal")})</small>` : "") +
    row(state.geo === "granted", "pin", t("chk_location"), state.geo !== "granted" ? `<button type="button" class="btn tiny" id="geo">${t("allow_location")}</button>` : "") +
    row(ai === "available" ? true : "info", "on_device", `${t("chk_ai")}<small>${aiText}</small>`,
      (ai === "downloadable" ? `<button type="button" class="btn tiny" id="dl">${t("download_ai")}</button>` : "") +
      (ai === "downloading" ? `<progress max="100" value="${state.aiProgress}"></progress>` : ""));
  $("#geo")?.addEventListener("click", () => getLocation().then(() => checkReadiness()));
  $("#dl")?.addEventListener("click", () => {
    state.aiStatus = "downloading";
    prepareOnDeviceModel((pct) => {
      state.aiProgress = pct;
      if (pct >= 100) checkReadiness();
      else renderChecks();
    });
    renderChecks();
  });
}

async function checkReadiness() {
  state.aiStatus = await onDeviceStatus();
  try { state.geo = (await navigator.permissions.query({ name: "geolocation" })).state; } catch {}
  try { state.signedIn = Boolean(await ensureSignedIn()); } catch { state.signedIn = false; }
  state.swReady = Boolean(navigator.serviceWorker?.controller) || state.swReady;
  renderChecks();
  renderStrip();
}

// ---------- report ----------
function report() {
  const d = state.draft;
  view.innerHTML = `
    <section class="screen rep">
      <div class="compose card glass stagger">
        <label class="compose-title" for="txt">${t("what_happening")}</label>
        <textarea id="txt" rows="2" maxlength="1000" placeholder="${t("placeholder")}">${esc(d.text)}</textarea>
        <div class="voice">
          <button class="mic" id="mic" type="button" aria-describedby="voice-tx">
            <span class="mic-ring" aria-hidden="true"></span><span class="mic-ring r2" aria-hidden="true"></span>
            ${icon("mic", 30)}<span class="sr-only">${t("dictate")}</span>
          </button>
          <span class="voice-tx" id="voice-tx"><b>${t("tap_to_speak")}</b><small>${t("voice_sub")}</small></span>
        </div>
      </div>
      <p class="hint mic-msg" id="mic-msg" hidden></p>
      <div class="strip stagger" id="strip" aria-live="polite"></div>
      <div class="flags stagger" role="group" aria-label="${t("quick")}">
        ${FLAGS.map((k, i) => `<button type="button" class="flag f-${k}" style="--i:${i}" aria-pressed="${Boolean(d.form[k])}" data-k="${k}">
            <span class="flag-ic">${icon(k, 26)}</span><span class="flag-tx">${t("f_" + k)}</span></button>`).join("")}
      </div>
      <div class="people card glass stagger">
        <span class="people-l">${icon("people", 18)} ${t("people")}</span>
        <button type="button" class="round" data-step="-1" aria-label="−">${icon("minus", 18)}</button>
        <output id="ppl" aria-live="polite">${d.form.people ?? 0}</output>
        <button type="button" class="round" data-step="1" aria-label="+">${icon("plus", 18)}</button>
      </div>
      <p class="error" id="err" role="alert" hidden>${t("need_input")}</p>
      <div class="sos-wrap stagger">
        <button class="sos" id="send" type="button" style="view-transition-name: orb">
          <span class="sos-ring" aria-hidden="true"></span>
          ${icon("send", 22)}<span>${t("send")}</span>
        </button>
        <span class="sos-hint">${icon("local_rules", 13)} ${t("sos_hint")}</span>
      </div>
    </section>`;

  $("#txt").addEventListener("input", (e) => { d.text = e.target.value; $("#err").hidden = true; });
  view.querySelectorAll(".flag").forEach((b) => b.addEventListener("click", () => {
    const k = b.dataset.k;
    d.form[k] = !d.form[k];
    if (k === "safe" && d.form.safe) FLAGS.filter((x) => x !== "safe").forEach((x) => (d.form[x] = false));
    if (k !== "safe" && d.form[k]) d.form.safe = false;
    view.querySelectorAll(".flag").forEach((f) => f.setAttribute("aria-pressed", String(Boolean(d.form[f.dataset.k]))));
    $("#err").hidden = true;
    navigator.vibrate?.(12);
  }));
  view.querySelectorAll("[data-step]").forEach((b) => b.addEventListener("click", () => {
    d.form.people = Math.max(0, Math.min(99, (d.form.people ?? 0) + +b.dataset.step));
    const out = $("#ppl");
    out.textContent = d.form.people;
    out.classList.remove("bump"); void out.offsetWidth; out.classList.add("bump");
  }));
  $("#mic").addEventListener("click", dictate);
  $("#send").addEventListener("click", () => { unlockVoice(); submit(); });
  renderStrip();
}

// Which engine will process the report right now, and whether GPS is on: honest and visible.
function engineNow() {
  return state.aiStatus === "available" ? "on_device" : navigator.onLine ? "in_cloud" : "local_rules";
}
function renderStrip() {
  const el = $("#strip");
  if (!el) return;
  const eng = engineNow();
  const gps = state.geo === "granted";
  el.innerHTML = `
    <span class="strip-item eng-${eng}">${icon(eng, 15)}<span>${t("processed")[eng]}</span></span>
    <span class="strip-item ${gps ? "gps-on" : "gps-off"}">${icon("pin", 15)}<span>GPS${gps ? "" : " —"}</span></span>`;
}

function setMicLive(on) {
  $("#mic")?.classList.toggle("live", on);
  const b = $("#voice-tx b");
  if (b) b.textContent = t(on ? "listening" : "tap_to_speak");
  if (on) navigator.vibrate?.(20);
}

function dictate() {
  const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
  const msg = $("#mic-msg");
  if (!SR) { msg.hidden = false; msg.textContent = t("dictation_unavailable"); return; }
  const rec = new SR();
  rec.lang = lang === "es" ? "es-CO" : "en-US";
  rec.interimResults = false;
  setMicLive(true);
  rec.onresult = (e) => {
    const said = Array.from(e.results).map((r) => r[0].transcript).join(" ");
    state.draft.text = [state.draft.text, said].filter(Boolean).join(" ");
    $("#txt").value = state.draft.text;
  };
  rec.onerror = () => { msg.hidden = false; msg.textContent = t("dictation_unavailable"); };
  rec.onend = () => setMicLive(false);
  rec.start();
}

const minDelay = (ms) => new Promise((r) => setTimeout(r, reduceMotion.matches ? 0 : ms));

async function submit() {
  const { text, form } = state.draft;
  const hasForm = FLAGS.some((k) => form[k]);
  if (!text.trim() && !hasForm) {
    const err = $("#err");
    err.hidden = false;
    err.classList.remove("shake"); void err.offsetWidth; err.classList.add("shake");
    return;
  }
  const expected = state.aiStatus === "available" ? "on_device" : navigator.onLine ? "in_cloud" : "local_rules";
  go("analyzing", { expected });

  // A short minimum so the person sees what is happening; never more than ~1 s of added wait.
  const [[{ triage, processedBy }, location]] = await Promise.all([
    Promise.all([triageReport(text, form), getLocation()]),
    minDelay(1100),
  ]);
  if (triage.follow_up_question && !state.asked) {
    go("question", { question: triage.follow_up_question, pending: { triage, processedBy, location } });
    return;
  }
  finish(triage, processedBy, location);
}

function finish(triage, processedBy, location) {
  const r = assembleReport({ triage, processedBy, text: state.draft.text, form: state.draft.form, profile: loadProfile(), location });
  enqueue(r);
  state.draft = { text: "", form: {} };
  state.asked = false;
  navigator.vibrate?.([30, 40, 30]);
  go("result", { current: r.report_id, speakNext: true });
}

// ---------- analyzing ----------
function analyzing() {
  const steps = t("an_steps");
  view.innerHTML = `
    <section class="screen analyzing">
      <div class="orb" style="view-transition-name: orb" aria-hidden="true">
        <i class="wave"></i><i class="wave w2"></i><i class="wave w3"></i>
        <span class="orb-core">${icon(state.expected, 34)}</span>
      </div>
      <p class="an-title" role="status">${t("analyzing")[state.expected]}</p>
      <ol class="an-steps">${steps.map((s, i) => `<li style="--i:${i}"><span class="an-dot">${icon("check", 14)}</span>${s}</li>`).join("")}</ol>
    </section>`;
}

// ---------- follow-up question (only one: Gemini Nano is single-turn) ----------
function question() {
  view.innerHTML = `
    <section class="screen q">
      <div class="card glass q-card stagger">
        <p class="eyebrow">${icon("info", 16)} ${t("one_question")}</p>
        <p class="q-text">${esc(state.question)}</p>
      </div>
      <div class="answers stagger">
        ${["yes", "no", "dont_know"].map((a) => `<button class="btn answer" data-a="${a}">${t(a)}</button>`).join("")}
      </div>
      <button class="btn ghost stagger" data-a="skip">${t("skip")}</button>
    </section>`;
  view.querySelectorAll("[data-a]").forEach((b) => b.addEventListener("click", async () => {
    const a = b.dataset.a;
    const { triage, processedBy, location } = state.pending;
    state.asked = true;
    if (a === "skip") return finish(triage, processedBy, location);
    state.draft.text = `${state.draft.text}\nQ: ${state.question} A: ${t(a)}`.trim();
    go("analyzing");
    const again = await triageReport(state.draft.text, state.draft.form);
    finish(again.triage, again.processedBy, location);
  }));
}

// ---------- result ----------
const SYNC_ICON = { queued_offline: "clock", sending: "sending", sent: "sent", error: "clock" };
function syncHtml(r) {
  return `${icon(SYNC_ICON[r.sync_status] ?? "clock", 18, r.sync_status === "sending" ? "spin" : "")}<span>${t("sync")[r.sync_status] ?? r.sync_status}</span>`;
}
function refreshResultStatus() {
  const r = getReport(state.current);
  const el = $("#sync");
  if (!r || !el) return;
  el.className = `sync sync-${r.sync_status}`;
  el.innerHTML = syncHtml(r);
  const b = $("#src");
  if (b && r.cloud_triage && !b.dataset.cloud) { b.dataset.cloud = "1"; b.insertAdjacentHTML("beforeend", ` · ${icon("in_cloud", 13)}`); b.title = t("cloud_checked"); }
}

function result() {
  const r = getReport(state.current);
  if (!r) return go("report");
  const sev = r.incident.severity;
  const inc = r.cloud_triage ?? r.incident;
  const steps = instructionsFor(r.incident.protocols, lang);
  const loc = r.location?.lat != null ? `${r.location.lat}, ${r.location.lng} · ±${r.location.accuracy_m} m` : t("no_location");
  view.innerHTML = `
    <section class="screen res">
      <header class="hero sev-${sev}" style="view-transition-name: orb">
        ${sev === "RED" ? '<i class="hero-pulse" aria-hidden="true"></i>' : ""}
        <div class="hero-top">
          <span class="hero-tag">${t("sev_short")[sev]}</span>
          <span class="src" id="src" title="${t("processed")[r.processed_by]}">${icon(r.processed_by, 13)} ${t("processed")[r.processed_by]}${r.cloud_triage ? ` · ${icon("in_cloud", 13)}` : ""}</span>
        </div>
        <p class="hero-code" aria-label="${t("code")}">${esc(r.emergency_code)}</p>
        <p class="hero-label">${t("sev")[sev]}</p>
      </header>
      <section class="card glass todo">
        <div class="todo-head">
          <h2>${t("do_now")}</h2>
          ${voiceSupported ? `<button type="button" class="speak-btn" id="speak" aria-pressed="false">${icon("volume", 16)}<span>${t("listen")}</span><i class="eq" aria-hidden="true"><b></b><b></b><b></b></i></button>` : ""}
        </div>
        <ol class="todo-list">${steps.map((s, i) => `<li style="--i:${i}"><span class="step-num">${i + 1}</span><span>${esc(s)}</span></li>`).join("")}</ol>
      </section>
      <section class="card glass status-card stagger">
        <p class="sync sync-${r.sync_status}" id="sync" role="status">${syncHtml(r)}</p>
        ${inc.resources_needed.length ? `<p class="chips">${inc.resources_needed.map((x) => `<span>${t("resources_l")[x]}</span>`).join("")}</p>` : ""}
        <details class="more">
          <summary>${t("details")}</summary>
          <dl class="meta">
            <dt>${icon("pin", 14)}</dt><dd>${loc}</dd>
            <dt>#</dt><dd class="mono">${esc(r.report_id)}</dd>
          </dl>
        </details>
      </section>
      <button class="btn big stagger" id="again">${icon("plus", 20)} ${t("new_report")}</button>
    </section>`;
  $("#again").addEventListener("click", () => go("report"));
  if (voiceSupported) {
    $("#speak").addEventListener("click", () => ($("#speak").getAttribute("aria-pressed") === "true" ? stopVoice() || setSpeaking(false) : readAloud(r, steps)));
    if (state.speakNext) { state.speakNext = false; readAloud(r, steps); }
  }
}

// Read the alert and every instruction aloud, highlighting the line being read.
function readAloud(r, steps) {
  const sev = r.incident.severity;
  const lines = [
    `${t("sev")[sev].replace(/\s*—\s*/, ". ")}. ${t("do_now")}.`,
    ...steps.map((x, i) => `${t("step_n")(i + 1)} ${x}`),
  ];
  setSpeaking(true);
  speakLines(lines, {
    lang: lang === "es" ? "es-CO" : "en-US",
    onLine: (i) => view.querySelectorAll(".todo-list li").forEach((li, k) => li.classList.toggle("speaking", k === i - 1)),
    onEnd: () => setSpeaking(false),
  });
}
function setSpeaking(on) {
  const b = $("#speak");
  if (!b) return;
  b.setAttribute("aria-pressed", String(on));
  b.querySelector("span").textContent = t(on ? "stop_voice" : "listen");
  b.querySelector("svg").outerHTML = icon(on ? "stop" : "volume", 16);
  if (!on) view.querySelectorAll(".todo-list li.speaking").forEach((li) => li.classList.remove("speaking"));
}

// ---------- history ----------
function history() {
  const list = allReports();
  view.innerHTML = list.length
    ? `<section class="screen hist-screen"><h1 class="stagger">${t("my_reports")}</h1><ul class="history">${list.map((r, i) => `
        <li style="--i:${Math.min(i, 8)}"><button data-id="${esc(r.report_id)}" class="hist sev-border-${r.incident.severity}">
          <span class="hist-code">${esc(r.emergency_code)}</span>
          <span class="hist-time">${esc(r.timestamp.replace("T", " ").slice(5, 16))}</span>
          <span class="sync sync-${r.sync_status}">${icon(SYNC_ICON[r.sync_status] ?? "clock", 15)}${t("sync")[r.sync_status]}</span>
        </button></li>`).join("")}</ul></section>`
    : `<section class="screen empty-screen"><div class="empty-ic">${icon("history", 40)}</div><p class="muted">${t("no_reports")}</p></section>`;
  view.querySelectorAll("[data-id]").forEach((b) => b.addEventListener("click", () => go("result", { current: b.dataset.id })));
}

// ---------- boot ----------
setLang(lang);
renderBar();
go(loadProfile()?.ready ? "report" : "onboarding", { obStep: 1 });
checkReadiness();
flush();
navigator.serviceWorker?.ready.then(() => { state.swReady = true; renderChecks(); });
