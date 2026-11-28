import "./styles.css";
import { t, lang, setLang } from "./i18n.js";
import { instructionsFor } from "./ai/protocols.js";
import { triageReport, onDeviceStatus, prepareOnDeviceModel } from "./ai/triage.js";
import { assembleReport, getLocation } from "./ai/report.js";
import { enqueue, allReports, getReport, pendingCount, onQueueChange, ensureSignedIn, flush } from "./queue.js";

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const view = $("#view");

// ---------- profile ----------
const PROFILE_KEY = "aftershock.profile.v1";
const loadProfile = () => { try { return JSON.parse(localStorage.getItem(PROFILE_KEY) || "null"); } catch { return null; } };
const saveProfile = (p) => { try { localStorage.setItem(PROFILE_KEY, JSON.stringify(p)); } catch {} };

// ---------- top bar ----------
function renderBar() {
  const n = pendingCount();
  $("#net").className = `pill ${navigator.onLine ? "ok" : "off"}`;
  $("#net").textContent = navigator.onLine ? t("online") : t("offline");
  $("#pending").hidden = !n;
  $("#pending").textContent = n ? t("pending")(n) : "";
  $("#lang").textContent = lang === "es" ? "EN" : "ES";
  $("#tab-report").textContent = t("report_tab");
  $("#tab-history").textContent = t("my_reports");
  $("#tab-profile").textContent = t("edit_profile");
}
addEventListener("online", renderBar);
addEventListener("offline", renderBar);
onQueueChange(() => { renderBar(); if (state.screen === "result" || state.screen === "history") render(); });

$("#lang").addEventListener("click", () => { setLang(lang === "es" ? "en" : "es"); renderBar(); render(); });
$("#tab-report").addEventListener("click", () => go("report"));
$("#tab-history").addEventListener("click", () => go("history"));
$("#tab-profile").addEventListener("click", () => go("onboarding"));

// ---------- state & router ----------
const FLAGS = ["trapped", "injured", "unconscious", "gas", "fire", "collapse", "flooding", "safe"];
const ICON = { trapped: "🧱", injured: "🩹", unconscious: "😶", gas: "💨", fire: "🔥", collapse: "🏚️", flooding: "🌊", safe: "✅" };
const state = { screen: "report", draft: { text: "", form: {} }, current: null, question: null, aiStatus: "unavailable", aiProgress: 0 };

function go(screen, extra = {}) {
  Object.assign(state, { screen }, extra);
  document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-current", String(b.dataset.screen === screen)));
  render();
  scrollTo(0, 0);
}

function render() {
  ({ onboarding, report, analyzing, question, result, history })[state.screen]();
}

// ---------- onboarding ----------
function onboarding() {
  // Keep whatever the person already typed if the screen is redrawn (e.g. language switch).
  const typed = $("#profile") ? Object.fromEntries(new FormData($("#profile"))) : null;
  const p = typed ?? loadProfile() ?? { name: "", docType: "CC", docNumber: "", phone: "" };
  view.innerHTML = `
    <section class="card">
      <h1>${t("ob_title")}</h1>
      <p class="muted">${t("ob_sub")}</p>
    </section>
    <form class="card" id="profile">
      <h2>${t("ob_profile")}</h2>
      <label>${t("name")}<input name="name" required autocomplete="name" value="${esc(p.name)}"></label>
      <div class="row">
        <label class="narrow">${t("doc_type")}
          <select name="docType">${["CC", "TI", "CE", "PA", "ID"].map((d) => `<option ${d === p.docType ? "selected" : ""}>${d}</option>`).join("")}</select>
        </label>
        <label>${t("doc_number")}<input name="docNumber" required inputmode="numeric" autocomplete="off" value="${esc(p.docNumber)}"></label>
      </div>
      <p class="hint">🔒 ${t("doc_hint")}</p>
      <label>${t("phone")}<input name="phone" type="tel" autocomplete="tel" value="${esc(p.phone)}"></label>
    </form>
    <section class="card">
      <h2>${t("ob_ready")}</h2>
      <ul class="checks" id="checks"></ul>
    </section>
    <button class="btn primary big" id="start" type="submit" form="profile">${t("start")}</button>`;

  $("#profile").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    saveProfile({ ...f, name: f.name.trim(), docNumber: f.docNumber.replace(/\D/g, ""), ready: true });
    go("report");
  });
  renderChecks();
}

// Only the checklist is redrawn while checks run, so typing in the form is never lost.
function renderChecks() {
  const ul = $("#checks");
  if (!ul) return;
  const ai = state.aiStatus;
  const aiText = ai === "downloading" ? `${t("ai_downloading")} ${state.aiProgress}%` : t(`ai_${ai}`);
  ul.innerHTML = `
    <li class="${state.swReady ? "done" : ""}">${t("chk_app")}</li>
    <li class="${state.signedIn ? "done" : ""}">${t("chk_session")}${!state.signedIn && !navigator.onLine ? ` <small>(${t("needs_signal")})</small>` : ""}</li>
    <li class="${state.geo === "granted" ? "done" : ""}">${t("chk_location")}
      ${state.geo !== "granted" ? `<button type="button" class="btn small" id="geo">${t("allow_location")}</button>` : ""}</li>
    <li class="${ai === "available" ? "done" : "info"}">${t("chk_ai")}: <strong>${aiText}</strong>
      ${ai === "downloadable" ? `<button type="button" class="btn small" id="dl">${t("download_ai")}</button>` : ""}
      ${ai === "downloading" ? `<progress max="100" value="${state.aiProgress}"></progress>` : ""}</li>`;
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
}

// ---------- report ----------
function report() {
  const d = state.draft;
  view.innerHTML = `
    <section class="card">
      <label for="txt"><h2>${t("what_happening")}</h2></label>
      <textarea id="txt" rows="3" maxlength="1000" placeholder="${t("placeholder")}">${esc(d.text)}</textarea>
      <button class="btn ghost" id="mic" type="button">🎙️ ${t("dictate")}</button>
      <p class="hint" id="mic-msg" hidden></p>
    </section>
    <section class="card">
      <h2>${t("quick")}</h2>
      <div class="flags">
        ${FLAGS.map((k) => `<button type="button" class="flag ${k === "safe" ? "safe" : ""}" aria-pressed="${Boolean(d.form[k])}" data-k="${k}"><span>${ICON[k]}</span>${t("f_" + k)}</button>`).join("")}
      </div>
      <div class="people">
        <span>${t("people")}</span>
        <button type="button" class="btn round" data-step="-1" aria-label="-">−</button>
        <output id="ppl">${d.form.people ?? 0}</output>
        <button type="button" class="btn round" data-step="1" aria-label="+">+</button>
      </div>
    </section>
    <p class="error" id="err" hidden>${t("need_input")}</p>
    <button class="btn primary big sos" id="send">${t("send")}</button>`;

  $("#txt").addEventListener("input", (e) => (d.text = e.target.value));
  view.querySelectorAll(".flag").forEach((b) => b.addEventListener("click", () => {
    const k = b.dataset.k;
    d.form[k] = !d.form[k];
    if (k === "safe" && d.form.safe) FLAGS.filter((x) => x !== "safe").forEach((x) => (d.form[x] = false));
    if (k !== "safe" && d.form[k]) d.form.safe = false;
    report();
  }));
  view.querySelectorAll("[data-step]").forEach((b) => b.addEventListener("click", () => {
    d.form.people = Math.max(0, Math.min(99, (d.form.people ?? 0) + +b.dataset.step));
    $("#ppl").textContent = d.form.people;
  }));
  $("#mic").addEventListener("click", dictate);
  $("#send").addEventListener("click", submit);
}

function dictate() {
  const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
  const msg = $("#mic-msg");
  if (!SR) { msg.hidden = false; msg.textContent = t("dictation_unavailable"); return; }
  const rec = new SR();
  rec.lang = lang === "es" ? "es-CO" : "en-US";
  rec.interimResults = false;
  $("#mic").textContent = `🎙️ ${t("listening")}`;
  rec.onresult = (e) => {
    const said = Array.from(e.results).map((r) => r[0].transcript).join(" ");
    state.draft.text = [state.draft.text, said].filter(Boolean).join(" ");
    $("#txt").value = state.draft.text;
  };
  rec.onerror = () => { msg.hidden = false; msg.textContent = t("dictation_unavailable"); };
  rec.onend = () => { $("#mic").textContent = `🎙️ ${t("dictate")}`; };
  rec.start();
}

async function submit() {
  const { text, form } = state.draft;
  const hasForm = FLAGS.some((k) => form[k]);
  if (!text.trim() && !hasForm) { $("#err").hidden = false; return; }
  const expected = state.aiStatus === "available" ? "on_device" : navigator.onLine ? "in_cloud" : "local_rules";
  go("analyzing", { expected });

  const [{ triage, processedBy }, location] = await Promise.all([triageReport(text, form), getLocation()]);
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
  go("result", { current: r.report_id });
}

// ---------- analyzing ----------
function analyzing() {
  view.innerHTML = `<section class="card center"><div class="spinner" aria-hidden="true"></div><p class="big-text">${t("analyzing")[state.expected]}</p></section>`;
}

// ---------- follow-up question (only one, Nano is single-turn) ----------
function question() {
  view.innerHTML = `
    <section class="card">
      <h2>${t("one_question")}</h2>
      <p class="big-text">${esc(state.question)}</p>
      <div class="answers">
        ${["yes", "no", "dont_know"].map((a) => `<button class="btn big" data-a="${a}">${t(a)}</button>`).join("")}
      </div>
      <button class="btn ghost" data-a="skip">${t("skip")}</button>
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
function result() {
  const r = getReport(state.current);
  if (!r) return go("report");
  const inc = r.cloud_triage ?? r.incident;
  const steps = instructionsFor(r.incident.protocols, lang);
  const loc = r.location?.lat != null
    ? `${r.location.lat}, ${r.location.lng} (±${r.location.accuracy_m} m)`
    : t("no_location");
  view.innerHTML = `
    <section class="sev sev-${r.incident.severity}">
      <p class="sev-label">${t("sev")[r.incident.severity]}</p>
      <p class="code" aria-label="${t("code")}">${esc(r.emergency_code)}</p>
    </section>
    <section class="card">
      <h2>${t("do_now")}</h2>
      <ol class="steps">${steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
    </section>
    <section class="card">
      <p class="sync sync-${r.sync_status}">${t("sync")[r.sync_status] ?? r.sync_status}</p>
      <p class="badge src-${r.processed_by}">${t("processed")[r.processed_by]}${r.cloud_triage ? ` · ${t("cloud_checked")}` : ""}</p>
      ${inc.resources_needed.length ? `<h3>${t("resources")}</h3><p class="chips">${inc.resources_needed.map((x) => `<span>${t("resources_l")[x]}</span>`).join("")}</p>` : ""}
      <dl class="meta">
        <dt>${t("location")}</dt><dd>${loc}</dd>
        <dt>${t("report_id")}</dt><dd class="mono">${esc(r.report_id)}</dd>
      </dl>
      ${inc.summary_en ? `<p class="muted small">${esc(inc.summary_en)}</p>` : ""}
    </section>
    <button class="btn big" id="again">${t("new_report")}</button>`;
  $("#again").addEventListener("click", () => go("report"));
}

// ---------- history ----------
function history() {
  const list = allReports();
  view.innerHTML = list.length
    ? `<ul class="history">${list.map((r) => `
        <li><button data-id="${esc(r.report_id)}" class="hist sev-border-${r.incident.severity}">
          <span class="code small">${esc(r.emergency_code)}</span>
          <span class="muted">${esc(r.timestamp.replace("T", " ").slice(0, 16))}</span>
          <span class="sync sync-${r.sync_status}">${t("sync")[r.sync_status]}</span>
        </button></li>`).join("")}</ul>`
    : `<section class="card center"><p>${t("no_reports")}</p></section>`;
  view.querySelectorAll("[data-id]").forEach((b) => b.addEventListener("click", () => go("result", { current: b.dataset.id })));
}

// ---------- boot ----------
setLang(lang);
renderBar();
go(loadProfile()?.ready ? "report" : "onboarding");
checkReadiness();
flush();
navigator.serviceWorker?.ready.then(() => { state.swReady = true; renderChecks(); });
