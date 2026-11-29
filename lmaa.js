/* LMAA Browser Port – External Script (CSP-compliant for Chrome Extensions) */
/* All persistent data uses chrome.storage.local to survive extension reloads/updates */

/* Utils */
const $ = id => document.getElementById(id);
const escapeHtml = s => String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
const CORE = globalThis.LmaaCore;
const DATA = globalThis.LmaaData;
if (!CORE) throw new Error("LMAA_CORE_MISSING");

/* ───── Storage Layer (chrome.storage.local) ───── */
const STORAGE_SETTINGS = "lmaa_settings";
const STORAGE_BRIEFINGS = "lmaa_briefings";

const DEFAULT_STYLE_PROMPT = `Erstelle ein sachliches, informationsdichtes YouTube-Briefing auf Deutsch.
Nutze ausschließlich die bereitgestellten Inhalte und ergänze keine externen Fakten.
Trenne Aussagen des Videos klar von gesicherten technischen Metadaten. Erfinde keine
Aussagen, Quellen oder Zeitmarken. Markiere fehlende Belege, unverständliche Passagen,
Widersprüche und Unsicherheiten ausdrücklich. Verwende konkrete Zeitmarken nur, wenn
sie in den bereitgestellten Daten vorkommen, und verlinke sie mit der kanonischen Video-URL.

Gib das Ergebnis als kompaktes Markdown ohne HTML und ohne vorgeschaltete Einleitung
aus. Verwende exakt diese Überschriften in dieser Reihenfolge:
# Kernaussage
## Kurzfassung
## Wichtigste Punkte
## Argumentation und Belege
## Genannte Personen, Organisationen und Quellen
## Offene Fragen / Unsicherheiten
## Kapitel mit Zeitmarken`;

const DEFAULT_SETTINGS = {
  openaiKey: "",
  model: "gpt-5.6-sol",
  activeStyleId: "std",
  styles: [
    { id: "std", name: "Standard", prompt: DEFAULT_STYLE_PROMPT, isBuiltIn: true }
  ],
  rapidapiMode: "off",
  rapidapiKey: "",
  rapidapiEndpoint: CORE.DEFAULT_RAPIDAPI_ENDPOINT,
  rapidapiMethod: "GET",
  rapidapiBody: "", rapidapiTimeoutMs: 30000, rapidapiMaxBytes: 2000000, rapidapiSuccessCodes: [200],
  rapidapiHeaders: "X-RapidAPI-Host: youtube-transcripts.p.rapidapi.com\nX-RapidAPI-Key: {{rapidapi_key}}\nAccept: application/json",
  rapidapiUsage: { month: "", attempts: 0, successes: 0 }
};

let SET = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
let BRIEFINGS = []; /* in-memory cache, synced to chrome.storage.local */

/* Read from chrome.storage.local */
async function loadStorage() {
  const result = await chrome.storage.local.get([STORAGE_SETTINGS, STORAGE_BRIEFINGS]);
  if (result[STORAGE_SETTINGS]) Object.assign(SET, result[STORAGE_SETTINGS]);
  SET = CORE.migrateSettings(SET);
  if (!SET.styles?.length) SET.styles = structuredClone(DEFAULT_SETTINGS.styles);
  const standard = SET.styles.find(s => s.id === "std");
  if (standard) { standard.prompt = DEFAULT_STYLE_PROMPT; standard.isBuiltIn = true; }
  BRIEFINGS = result[STORAGE_BRIEFINGS] || [];
}

async function persistSettings() {
  await chrome.storage.local.set({ [STORAGE_SETTINGS]: SET });
  updateActiveStyle();
}
async function persistBriefings() {
  await chrome.storage.local.set({ [STORAGE_BRIEFINGS]: BRIEFINGS });
}
async function mutateBriefings(update) {
  return navigator.locks.request("lmaa-history", async () => {
    const stored = await chrome.storage.local.get(STORAGE_BRIEFINGS);
    const next = structuredClone(stored[STORAGE_BRIEFINGS] || []);
    await update(next);
    await chrome.storage.local.set({ [STORAGE_BRIEFINGS]: next });
    BRIEFINGS = next;
    if (currentBriefing) currentBriefing = next.find(b => b.id === currentBriefing.id) || null;
  });
}

/* Migrate old localStorage / IndexedDB data (one-time) */
async function migrateOldData() {
  let migrated = false;

  /* 1. Migrate settings from localStorage */
  try {
    const oldSettings = JSON.parse(localStorage.getItem("lmaa_settings_v1"));
    if (oldSettings && !SET.openaiKey) {
      Object.assign(SET, oldSettings);
      if (!SET.styles || !SET.styles.length) SET.styles = [...DEFAULT_SETTINGS.styles];
      await persistSettings();
      localStorage.removeItem("lmaa_settings_v1");
      migrated = true;
    }
  } catch(e) {}

  /* 2. Migrate briefings from IndexedDB */
  if (BRIEFINGS.length === 0) {
    try {
      const oldBriefings = await readOldIndexedDB();
      if (oldBriefings.length > 0) {
        BRIEFINGS = oldBriefings;
        await persistBriefings();
        migrated = true;
        /* Clean up old DB */
        indexedDB.deleteDatabase("lmaa_db_v1");
      }
    } catch(e) {}
  }

  return migrated;
}

function readOldIndexedDB() {
  return new Promise(resolve => {
    try {
      const req = indexedDB.open("lmaa_db_v1", 1);
      req.onupgradeneeded = () => { req.result.close(); resolve([]); };
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("briefings")) { db.close(); resolve([]); return; }
        const tx = db.transaction("briefings", "readonly");
        const all = tx.objectStore("briefings").getAll();
        all.onsuccess = () => { db.close(); resolve(all.result || []); };
        all.onerror = () => { db.close(); resolve([]); };
      };
      req.onerror = () => resolve([]);
    } catch(e) { resolve([]); }
  });
}

/* ───── Briefing CRUD (in-memory + chrome.storage.local) ───── */

async function saveBriefing(b) {
  await mutateBriefings(list => list.push(b));
}

function getBriefingsSorted() {
  return BRIEFINGS.slice().sort((a, b) => b.ts - a.ts);
}

async function deleteBriefing(id) {
  const wasCurrent = currentBriefing?.id === id;
  await mutateBriefings(list => { const i = list.findIndex(b => b.id === id); if (i >= 0) list.splice(i, 1); });
  CORE.clearChatDraft(chatDrafts, id);
  dismissBriefingToast(id);
  if (wasCurrent && !currentBriefing) $("chatInput").value = "";
  updateUrlInputEnhancements({ preservePendingForSameVideo: true });
}

/* ───── Settings ───── */

function getActiveStyle() {
  return SET.styles.find(s => s.id === SET.activeStyleId) || SET.styles[0];
}

async function saveSettings() {
  const replacementOpenAiKey = $("cfgOpenai").value.trim();
  if (replacementOpenAiKey) SET.openaiKey = replacementOpenAiKey;
  SET.model = CORE.EXACT_MODEL;

  const currentStyleId = $("cfgStyleSelect").value;
  const styleIdx = SET.styles.findIndex(s => s.id === currentStyleId);
  if (styleIdx >= 0) {
    if (!SET.styles[styleIdx].isBuiltIn) {
      SET.styles[styleIdx].name = $("cfgStyleName").value.trim() || "Unbenannt";
    }
    if (!SET.styles[styleIdx].isBuiltIn) {
      const prompt = $("cfgStylePrompt").value.trim();
      if (!prompt || prompt.length > 8000) return alert("Bitte eine Stil-Anweisung mit 1–8000 Zeichen eingeben.");
      SET.styles[styleIdx].prompt = prompt;
      SET.styles[styleIdx].outputLanguage = $("cfgStyleLanguage").value.trim() || "Deutsch";
    }
  }
  SET.activeStyleId = currentStyleId;

  SET.rapidapiMode = $("cfgRapidapiMode").value;
  const replacementRapidApiKey = $("cfgRapidapiKey").value.trim();
  if (replacementRapidApiKey) SET.rapidapiKey = replacementRapidApiKey;
  SET.rapidapiEndpoint = $("cfgRapidapiEndpoint").value.trim();
  SET.rapidapiMethod = $("cfgRapidapiMethod").value;
  SET.rapidapiHeaders = $("cfgRapidapiHeaders").value.trim();

  SET.rapidapiBody = $("cfgRapidapiBody").value;
  SET.rapidapiTimeoutMs = Number($("cfgRapidapiTimeout").value);
  SET.rapidapiMaxBytes = Number($("cfgRapidapiLimit").value);
  SET.rapidapiSuccessCodes = $("cfgRapidapiCodes").value.split(",").map(x => Number(x.trim()));
  try { CORE.buildRapidApiRequest({ ...SET, rapidapiKey: SET.rapidapiKey || "validation-only" }, "abcdefghijk", "de"); }
  catch (_) { return alert("Ungültiges RapidAPI-Profil. Bitte Endpoint, Header, Body und Grenzen prüfen."); }
  await persistSettings();
  $("manageOverlay").classList.remove("on");
}

/* ───── Styles UI ───── */

function renderStyleSelect() {
  const sel = $("cfgStyleSelect");
  sel.innerHTML = SET.styles.map(s => '<option value="' + s.id + '"' + (s.id === SET.activeStyleId ? " selected" : "") + '>' + escapeHtml(s.name) + '</option>').join("");
  loadSelectedStyle();
}

function loadSelectedStyle() {
  const id = $("cfgStyleSelect").value;
  const style = SET.styles.find(s => s.id === id);
  if (!style) return;

  $("cfgStyleName").value = style.name;
  $("cfgStyleName").maxLength = 80;
  $("cfgStylePrompt").value = style.prompt;
  $("cfgStylePrompt").disabled = !!style.isBuiltIn;
  $("cfgStyleLanguage").value = style.outputLanguage || "Deutsch";
  $("cfgStyleLanguage").disabled = !!style.isBuiltIn;

  if (style.isBuiltIn) {
    $("cfgStyleName").disabled = true;
    $("btnDeleteStyle").style.display = "none";
  } else {
    $("cfgStyleName").disabled = false;
    $("btnDeleteStyle").style.display = "inline-block";
  }
}

$("cfgStyleSelect").addEventListener("change", loadSelectedStyle);

$("btnNewStyle").addEventListener("click", () => {
  const newId = "style_" + Date.now();
  SET.styles.push({ id: newId, name: "Neuer Stil", prompt: "", isBuiltIn: false });
  SET.activeStyleId = newId;
  renderStyleSelect();
});

$("btnDeleteStyle").addEventListener("click", () => {
  const id = $("cfgStyleSelect").value;
  const style = SET.styles.find(s => s.id === id);
  if (!style || style.isBuiltIn) return;
  if (!confirm("Stil '" + style.name + "' wirklich löschen?")) return;

  SET.styles = SET.styles.filter(s => s.id !== id);
  SET.activeStyleId = "std";
  renderStyleSelect();
});

/* ───── Markdown Renderer ───── */

function renderMarkdown(src, videoId) {
  return CORE.renderMarkdown(src, videoId);
}

function renderMath(container) {
  container.querySelectorAll("[data-tex]").forEach(element => {
    katex.render(element.dataset.tex, element, {
      displayMode: element.classList.contains("math-display"),
      throwOnError: false,
      strict: "warn",
      trust: false
    });
  });
}

/* ───── UI Logic ───── */

function displayBriefingTitle(briefing) {
  const sanitized = CORE.sanitizeVideoTitle(briefing && briefing.title);
  if (sanitized) return sanitized;
  try {
    return CORE.fallbackVideoTitle(briefing && briefing.videoId);
  } catch (_) {
    return "Unbekannt";
  }
}

function renderHistory() {
  const list = getBriefingsSorted();
  const query = $("historySearch").value;
  const el = $("historyList");
  if (!list.length) {
    el.replaceChildren();
    el.textContent = "Keine Briefings vorhanden.";
    return;
  }
  const visible = list.filter(b => CORE.matchesHistoryQuery(b, query));
  const items = visible.map(b => {
    const item = document.createElement("div");
    item.className = "history-item";

    const info = document.createElement("div");
    info.className = "history-info";

    const titleEl = document.createElement("div");
    titleEl.className = "history-title";
    titleEl.textContent = displayBriefingTitle(b);

    const metaEl = document.createElement("div");
    metaEl.className = "history-meta";
    metaEl.textContent = CORE.formatHistoryMeta({
      channel: b.channel,
      videoId: b.videoId,
      styleName: b.styleName || "",
      dateText: new Date(b.ts).toLocaleString()
    });

    info.append(titleEl, metaEl);

    const actions = document.createElement("div");
    actions.className = "history-actions";

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "btn ghost";
    openBtn.dataset.action = "open";
    openBtn.dataset.id = b.id;
    openBtn.textContent = "Öffnen";

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "btn danger";
    deleteBtn.dataset.action = "delete";
    deleteBtn.dataset.id = b.id;
    deleteBtn.title = "Löschen";
    deleteBtn.textContent = "✕";

    actions.append(openBtn, deleteBtn);
    item.append(info, actions);
    return item;
  });
  el.textContent = "";
  el.replaceChildren(...items);
}

$("historySearch").addEventListener("input", renderHistory);

/* Event delegation for history buttons */
$("historyList").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-action]");
  if (!btn) return;
  const action = btn.dataset.action;
  const id = btn.dataset.id;
  if (action === "open") {
    openBriefing(id);
  } else if (action === "delete") {
    const title = displayBriefingTitle(BRIEFINGS.find(b => b.id === id));
    if (confirm('Briefing "' + title + '" wirklich löschen?')) {
      await deleteBriefing(id);
      renderHistory();
    }
  }
});

let currentBriefing = null;
let duplicateResolver = null;
let editingMetaState = null;
let savingMetadataEdit = false;
const chatDrafts = new Map();

function persistCurrentChatDraft() {
  if (!currentBriefing) return;
  CORE.saveChatDraft(chatDrafts, currentBriefing.id, $("chatInput").value);
}

$("chatInput").addEventListener("input", persistCurrentChatDraft);

function hasOpenModal() {
  return Array.from(document.querySelectorAll(".overlay")).some(el => {
    if (el.hidden) return false;
    if (el.classList.contains("on")) return true;
    const style = globalThis.getComputedStyle ? getComputedStyle(el) : null;
    return style ? style.display !== "none" : false;
  });
}

function dismissBriefingToast(briefingId) {
  const container = $("toastContainer");
  if (!container || typeof briefingId !== "string" || !briefingId) return;
  for (const el of Array.from(container.children)) {
    if (el.dataset.briefingId === briefingId) el.remove();
  }
}

function pruneRemovedBriefings(briefings) {
  const validIds = new Set((Array.isArray(briefings) ? briefings : []).map(b => b && b.id).filter(Boolean));
  for (const id of Array.from(chatDrafts.keys())) {
    if (!validIds.has(id)) CORE.clearChatDraft(chatDrafts, id);
  }
  const container = $("toastContainer");
  if (container) {
    for (const el of Array.from(container.children)) {
      const id = el.dataset.briefingId;
      if (id && !validIds.has(id)) el.remove();
    }
  }
}

function syncToastTitles(briefings) {
  const container = $("toastContainer");
  if (!container) return;
  const byId = new Map((Array.isArray(briefings) ? briefings : []).map(b => [b.id, b]));
  for (const card of Array.from(container.children)) {
    const b = byId.get(card.dataset.briefingId);
    if (!b) continue;
    const titleEl = card.children[0] && card.children[0].children[1];
    if (titleEl && titleEl.classList.contains("toast-title")) {
      titleEl.textContent = displayBriefingTitle(b);
    }
  }
}

function openToastBriefing(briefingId) {
  dismissBriefingToast(briefingId);
  if (BRIEFINGS.some(item => item.id === briefingId)) {
    openBriefing(briefingId);
  }
}

function showBriefingReadyToast(briefing) {
  const container = $("toastContainer");
  if (!container || !briefing || typeof briefing.id !== "string" || !briefing.id) return;
  const briefingId = briefing.id;
  dismissBriefingToast(briefingId);

  const card = document.createElement("div");
  card.className = "toast-card";
  card.dataset.briefingId = briefingId;
  card.setAttribute("role", "status");

  const body = document.createElement("div");
  body.className = "toast-body";

  const kicker = document.createElement("div");
  kicker.className = "toast-kicker";
  kicker.textContent = "Briefing fertig";

  const title = document.createElement("div");
  title.className = "toast-title";
  title.textContent = displayBriefingTitle(briefing);

  const actions = document.createElement("div");
  actions.className = "toast-actions";

  const openBtn = document.createElement("button");
  openBtn.type = "button";
  openBtn.className = "btn primary toast-open-btn";
  openBtn.textContent = "Öffnen";
  openBtn.addEventListener("click", event => {
    event.stopPropagation();
    openToastBriefing(briefingId);
  });

  actions.append(openBtn);
  body.append(kicker, title, actions);

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "toast-close";
  closeBtn.setAttribute("aria-label", "Benachrichtigung schließen");
  closeBtn.textContent = "✕";
  closeBtn.addEventListener("click", event => {
    event.stopPropagation();
    dismissBriefingToast(briefingId);
  });

  card.addEventListener("click", () => openToastBriefing(briefingId));
  card.append(body, closeBtn);
  container.append(card);
}

function closeDuplicateDialog(decision) {
  $("duplicateOverlay").classList.remove("on");
  const resolver = duplicateResolver;
  duplicateResolver = null;
  if (resolver) resolver(decision);
}

function chooseExistingOrNew(existing) {
  $("duplicateOpenLink").textContent =
    displayBriefingTitle(existing) + " · " + new Date(existing.ts).toLocaleString();
  $("duplicateOverlay").classList.add("on");
  return new Promise(resolve => { duplicateResolver = resolve; });
}

$("duplicateOpenLink").addEventListener("click", event => {
  event.preventDefault();
  closeDuplicateDialog("open");
});
$("duplicateNewBtn").addEventListener("click", () => closeDuplicateDialog("new"));
$("duplicateCancelBtn").addEventListener("click", () => closeDuplicateDialog("cancel"));

function bindEditableMetaAction(el, field) {
  el.addEventListener("click", () => openEditMetaModal(field));
  el.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openEditMetaModal(field);
    }
  });
}

function renderDetailHeader(b) {
  if (!b) return;
  const titleEl = $("detailTitle");
  titleEl.textContent = displayBriefingTitle(b);
  titleEl.setAttribute("role", "button");
  titleEl.setAttribute("tabindex", "0");
  titleEl.setAttribute("title", "Titel bearbeiten");
  titleEl.title = "Titel bearbeiten";

  const detailMeta = $("detailMeta");
  const link = document.createElement("a");
  link.href = CORE.canonicalUrl(b.videoId);
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "YouTube-Link";

  const sepBeforeChannel = document.createElement("span");
  sepBeforeChannel.textContent = " · ";

  const channel = CORE.sanitizeVideoChannel(b.channel);
  const channelEl = document.createElement("span");
  channelEl.dataset.editField = "channel";
  channelEl.setAttribute("role", "button");
  channelEl.setAttribute("tabindex", "0");
  if (channel) {
    channelEl.className = "editable-meta";
    channelEl.textContent = "Kanal: " + channel;
    channelEl.setAttribute("title", "Kanal bearbeiten");
    channelEl.title = "Kanal bearbeiten";
  } else {
    channelEl.className = "editable-meta is-placeholder";
    channelEl.textContent = "Kanal hinzufügen";
    channelEl.setAttribute("title", "Kanal hinzufügen");
    channelEl.title = "Kanal hinzufügen";
  }
  bindEditableMetaAction(channelEl, "channel");

  const restMeta = CORE.formatDetailMeta({
    channel: "",
    videoId: b.videoId,
    dateText: new Date(b.ts).toLocaleString(),
    styleName: b.styleName || "Unbekannt",
    model: b.model || ""
  });
  const metaNodes = [link, sepBeforeChannel, channelEl];
  if (restMeta) {
    const restSpan = document.createElement("span");
    restSpan.textContent = " · " + restMeta;
    metaNodes.push(restSpan);
  }
  detailMeta.textContent = "";
  detailMeta.replaceChildren(...metaNodes);
}

function updateEditMetaValidity() {
  if (!editingMetaState) return;
  const check = CORE.validateMetadataEdit(editingMetaState.field, $("editMetaInput").value);
  $("editMetaSaveBtn").disabled = savingMetadataEdit || !check.valid;
}

function openEditMetaModal(field) {
  if (!currentBriefing || savingMetadataEdit) return;
  if (field !== "title" && field !== "channel") return;
  editingMetaState = { field, videoId: currentBriefing.videoId };
  const isTitle = field === "title";
  $("editMetaHeading").textContent = isTitle ? "Titel bearbeiten" : "Kanal bearbeiten";
  $("editMetaLabel").textContent = isTitle ? "Videotitel" : "Kanalname (optional)";
  const input = $("editMetaInput");
  input.maxLength = isTitle ? 300 : 200;
  input.setAttribute("maxlength", isTitle ? "300" : "200");
  input.placeholder = isTitle ? "Videotitel eingeben" : "Kanalname (leer zum Entfernen)";
  input.value = isTitle ? displayBriefingTitle(currentBriefing) : CORE.sanitizeVideoChannel(currentBriefing.channel);
  const overlay = $("editMetaOverlay");
  overlay.hidden = false;
  overlay.classList.add("on");
  updateEditMetaValidity();
  input.focus();
  if (typeof input.select === "function") input.select();
}

function closeEditMetaModal(options = {}) {
  const previousField = editingMetaState ? editingMetaState.field : null;
  editingMetaState = null;
  const overlay = $("editMetaOverlay");
  if (!overlay) return;
  overlay.classList.remove("on");
  overlay.hidden = true;
  if (options.restoreFocus && currentBriefing && previousField) {
    if (previousField === "title") {
      $("detailTitle").focus();
    } else if (previousField === "channel") {
      const channelSlot = Array.from($("detailMeta").children).find(el => el.dataset && el.dataset.editField === "channel");
      if (channelSlot && typeof channelSlot.focus === "function") channelSlot.focus();
    }
  }
}

async function updateVideoMetadata(videoId, patch) {
  let resultCount = 0;
  await navigator.locks.request("lmaa-history", async () => {
    const stored = await chrome.storage.local.get(STORAGE_BRIEFINGS);
    const currentList = stored[STORAGE_BRIEFINGS] || [];
    const { briefings: next, updatedCount } = CORE.applyVideoMetadataUpdate(currentList, videoId, patch);
    resultCount = updatedCount;
    if (updatedCount > 0) {
      await chrome.storage.local.set({ [STORAGE_BRIEFINGS]: next });
    }
    BRIEFINGS = next;
    if (currentBriefing) currentBriefing = next.find(b => b.id === currentBriefing.id) || null;
  });
  if (currentBriefing) renderDetailHeader(currentBriefing);
  syncToastTitles(BRIEFINGS);
  renderHistory();
  updateUrlInputEnhancements({ preservePendingForSameVideo: true });
  return resultCount;
}

async function saveEditMetaModal() {
  if (!editingMetaState || savingMetadataEdit) return;
  const { field, videoId } = editingMetaState;
  const check = CORE.validateMetadataEdit(field, $("editMetaInput").value);
  if (!check.valid) {
    updateEditMetaValidity();
    return;
  }
  savingMetadataEdit = true;
  updateEditMetaValidity();
  try {
    const patch = field === "title" ? { title: check.value } : { channel: check.value };
    await updateVideoMetadata(videoId, patch);
    closeEditMetaModal({ restoreFocus: true });
  } finally {
    savingMetadataEdit = false;
    if (editingMetaState) updateEditMetaValidity();
  }
}

bindEditableMetaAction($("detailTitle"), "title");
$("editMetaInput").addEventListener("input", updateEditMetaValidity);
$("editMetaInput").addEventListener("keydown", event => {
  if (event.key === "Enter") {
    event.preventDefault();
    saveEditMetaModal();
  } else if (event.key === "Escape" && !savingMetadataEdit) {
    event.preventDefault();
    closeEditMetaModal({ restoreFocus: true });
  }
});
$("editMetaSaveBtn").addEventListener("click", saveEditMetaModal);
$("editMetaCancelBtn").addEventListener("click", () => {
  if (!savingMetadataEdit) closeEditMetaModal({ restoreFocus: true });
});
$("editMetaOverlay").addEventListener("click", event => {
  if (event.target === $("editMetaOverlay") && !savingMetadataEdit) {
    closeEditMetaModal({ restoreFocus: true });
  }
});
addEventListener("keydown", event => {
  if (event.key === "Escape" && editingMetaState && !savingMetadataEdit) {
    event.preventDefault();
    closeEditMetaModal({ restoreFocus: true });
  }
});

function openBriefing(id, options = {}) {
  const b = BRIEFINGS.find(x => x.id === id);
  if (!b) return;
  const previousId = currentBriefing ? currentBriefing.id : null;
  const sameBriefing = previousId === b.id;
  if (previousId && !sameBriefing) {
    CORE.saveChatDraft(chatDrafts, previousId, $("chatInput").value);
    closeEditMetaModal();
  }
  currentBriefing = b;
  dismissBriefingToast(b.id);
  $("view-home").style.display = "none";
  $("view-detail").style.display = "block";
  renderDetailHeader(b);
  $("detailContent").innerHTML = renderMarkdown(b.markdown, b.videoId);
  renderMath($("detailContent"));
  if (!sameBriefing) {
    $("chatInput").value = CORE.getChatDraft(chatDrafts, b.id);
  }
  renderChat();
  if (options.pushHistory !== false) history.pushState({ view: "detail", id }, "");
}

$("backBtn").addEventListener("click", () => {
  history.back();
});

function showHome() {
  persistCurrentChatDraft();
  closeEditMetaModal();
  $("view-detail").style.display = "none";
  $("view-home").style.display = "block";
  currentBriefing = null;
  renderHistory();
  updateUrlRunningHint();
  updateUrlInputEnhancements({ preservePendingForSameVideo: true });
}

addEventListener("popstate", event => {
  if (event.state?.view === "detail" && event.state.id) {
    openBriefing(event.state.id, { pushHistory: false });
  } else {
    showHome();
  }
});

const buildShareText = b => CORE.formatBriefingExportText(b);

$("copyBtn").addEventListener("click", () => {
  if (!currentBriefing) return;
  navigator.clipboard.writeText(buildShareText(currentBriefing)).then(() => alert("In die Zwischenablage kopiert!"));
});

$("deleteBtn").addEventListener("click", async () => {
  if (!currentBriefing) return;
  if (confirm("Löschen?")) {
    await deleteBriefing(currentBriefing.id);
    $("backBtn").click();
  }
});

/* ───── Settings UI ───── */

$("manageBtn").addEventListener("click", () => {
  $("cfgOpenai").value = "";
  $("cfgOpenai").placeholder = SET.openaiKey ? "**** (leer lassen zum Beibehalten)" : "sk-...";
  $("cfgModel").value = CORE.EXACT_MODEL;

  $("cfgRapidapiMode").value = SET.rapidapiMode;
  $("cfgRapidapiKey").value = "";
  $("cfgRapidapiKey").placeholder = SET.rapidapiKey ? "**** (leer lassen zum Beibehalten)" : "Dein RapidAPI-Key";
  $("cfgRapidapiEndpoint").value = SET.rapidapiEndpoint;
  $("cfgRapidapiMethod").value = SET.rapidapiMethod;
  $("cfgRapidapiHeaders").value = SET.rapidapiHeaders;
  $("cfgRapidapiBody").value = SET.rapidapiBody || "";
  $("cfgRapidapiTimeout").value = SET.rapidapiTimeoutMs || 30000;
  $("cfgRapidapiLimit").value = SET.rapidapiMaxBytes || 2000000;
  $("cfgRapidapiCodes").value = (SET.rapidapiSuccessCodes || [200]).join(",");

  renderStyleSelect();
  $("rapidapiUsage").textContent = "RapidAPI: " + (SET.rapidapiUsage?.attempts || 0) + " Versuche / " + (SET.rapidapiUsage?.successes || 0) + " Erfolge (Basic-Hinweis: /100; Dashboard maßgeblich)";
  $("manageOverlay").classList.add("on");
});
$("manageClose").addEventListener("click", () => $("manageOverlay").classList.remove("on"));
$("cfgSave").addEventListener("click", saveSettings);
$("wipeBtn").addEventListener("click", () => {
  if (confirm("ALLE lokalen Daten (Keys + Historie) löschen? Das kann NICHT rückgängig gemacht werden.")) {
    chrome.storage.local.clear(() => location.reload());
  }
});

/* ───── Analysis Logic ───── */

function log(msg) {
  const el = $("statusLog");
  el.style.display = "block";
  el.textContent += msg + "\n";
  el.scrollTop = el.scrollHeight;
}

/* YouTube URL parser – shared in lmaa-core.js */
function extractVideoId(input) {
  return CORE.extractVideoId(input);
}

function providerError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isNativeFallbackAllowed(error) {
  return new Set([
    "YOUTUBE_REQUEST_FAILED",
    "YOUTUBE_DATA_UNPARSABLE",
    "YOUTUBE_EMPTY_TRANSCRIPT"
  ]).has(error && error.code);
}

async function readUtf8Response(response, maxBytes, providerName) {
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > maxBytes) {
    throw providerError(providerName + "_RESPONSE_TOO_LARGE", providerName + "-Antwort ist zu groß");
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch (_) {
    throw providerError(providerName + "_INVALID_UTF8", providerName + "-Antwort ist kein gültiges UTF-8");
  }
}

// 1. Native Local Chrome Ext Fetch (Primär)
async function fetchTranscriptNative(videoId) {
  log("Versuche nativen direkten Abruf via YouTube (Extension erforderlich)...");
  let htmlRes;
  try {
    htmlRes = await fetch(CORE.canonicalUrl(videoId), {
      headers: { "Accept-Language": "de,en;q=0.9" }
    });
  } catch (_) {
    throw providerError("YOUTUBE_REQUEST_FAILED", "YouTube-Watch-Seite konnte nicht geladen werden");
  }
  if (!htmlRes.ok) {
    throw providerError("YOUTUBE_REQUEST_FAILED", "YouTube HTTP Fehler: " + htmlRes.status);
  }
  const html = await htmlRes.text();

  let innertubeRequest;
  try {
    innertubeRequest = CORE.buildInnertubeRequest(CORE.extractInnertubeApiKey(html), videoId);
  } catch (_) {
    throw providerError("YOUTUBE_DATA_UNPARSABLE", "Innertube-Konfiguration nicht gefunden");
  }

  let playerRes;
  try {
    playerRes = await fetch(innertubeRequest.url, innertubeRequest.options);
  } catch (_) {
    throw providerError("YOUTUBE_REQUEST_FAILED", "YouTube-Playerdaten konnten nicht geladen werden");
  }
  if (!playerRes.ok) {
    throw providerError("YOUTUBE_REQUEST_FAILED", "YouTube Player HTTP Fehler: " + playerRes.status);
  }

  let playerResponse;
  try {
    playerResponse = await playerRes.json();
  } catch (_) {
    throw providerError("YOUTUBE_DATA_UNPARSABLE", "Ungültige YouTube-Playerantwort");
  }
  const playability = playerResponse?.playabilityStatus?.status;
  if (playability && playability !== "OK") {
    const reason = playerResponse?.playabilityStatus?.reason || playability;
    throw providerError("YOUTUBE_VIDEO_UNPLAYABLE", "Video nicht abspielbar: " + reason);
  }

  let embeddedMetadata = null;
  try {
    embeddedMetadata = CORE.extractEmbeddedVideoMetadata(playerResponse);
  } catch (_) {
    embeddedMetadata = null;
  }

  const tracks = playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
  let track;
  try {
    track = CORE.selectCaptionTrack(tracks);
  } catch (_) {
    throw providerError("TRANSCRIPTS_DISABLED", "Keine Untertitel verfügbar (TRANSCRIPTS_DISABLED)");
  }

  log("Lade nativen Track: " + track.languageCode + " (" + (track.kind === "asr" ? "automatisch" : "manuell") + ")");
  let transcriptRes;
  try {
    transcriptRes = await fetch(CORE.captionTrackUrl(track));
  } catch (error) {
    if (error && error.message === "YOUTUBE_CAPTION_URL_NOT_ALLOWED") throw error;
    throw providerError("YOUTUBE_REQUEST_FAILED", "YouTube-Untertitel konnten nicht geladen werden");
  }
  if (!transcriptRes.ok) {
    throw providerError("YOUTUBE_REQUEST_FAILED", "YouTube Caption HTTP Fehler: " + transcriptRes.status);
  }
  const transcriptXml = await readUtf8Response(transcriptRes, 5_000_000, "YOUTUBE");
  if (!transcriptXml.trim()) {
    throw providerError("YOUTUBE_EMPTY_TRANSCRIPT", "YouTube lieferte einen leeren Caption-Body");
  }

  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(transcriptXml, "text/xml");
  if (xmlDoc.getElementsByTagName("parsererror").length) {
    throw providerError("YOUTUBE_DATA_UNPARSABLE", "Ungültiges YouTube-Caption-XML");
  }
  const textNodes = xmlDoc.getElementsByTagName("text");
  const segments = [];
  for (let i = 0; i < textNodes.length; i++) {
    segments.push({
      start: textNodes[i].getAttribute("start"),
      text: textNodes[i].textContent
    });
  }
  const content = CORE.formatTranscriptSegments(segments);
  if (!content) {
    throw providerError("YOUTUBE_EMPTY_TRANSCRIPT", "YouTube lieferte keine Caption-Segmente");
  }
  return { content, label: "TRANSKRIPT", embeddedMetadata };
}

async function fetchOEmbed(videoId, options = {}) {
  const signal = options && options.signal ? options.signal : undefined;
  try {
    const url = "https://www.youtube.com/oembed?url=" + encodeURIComponent(CORE.canonicalUrl(videoId)) + "&format=json";
    const response = signal ? await fetch(url, { signal }) : await fetch(url);
    if (!response.ok) return null;
    const data = await response.json();
    if (!data || typeof data !== "object") return null;
    const title = CORE.sanitizeVideoTitle(data.title);
    const channel = CORE.sanitizeVideoChannel(data.author_name);
    if (!title && !channel) return null;
    return { title, channel };
  } catch (_) {
    return null;
  }
}

function findExistingVideoMetadata(briefings, videoId) {
  const matches = (Array.isArray(briefings) ? briefings : [])
    .filter(item => item && item.videoId === videoId)
    .sort((left, right) => Number(right.ts || 0) - Number(left.ts || 0));
  let title = "";
  let channel = "";
  for (const item of matches) {
    if (!title && !CORE.isFallbackVideoTitle(item.title, videoId)) {
      title = CORE.sanitizeVideoTitle(item.title);
    }
    if (!channel) {
      const candidate = CORE.sanitizeVideoChannel(item.channel);
      if (candidate && candidate !== "Unbekannt") channel = candidate;
    }
    if (title && channel) break;
  }
  return title || channel ? { videoId, title, channel } : null;
}

// 2. RapidAPI Fetch
async function fetchTranscriptRapidAPI(videoId) {
  log("Versuche Abruf via konfiguriertem RapidAPI Provider...");
  const request = CORE.buildRapidApiRequest(SET, videoId, "en");
  const month = new Date().toISOString().slice(0, 7);
  if (!SET.rapidapiUsage || SET.rapidapiUsage.month !== month) {
    SET.rapidapiUsage = { month, attempts: 0, successes: 0 };
  }
  SET.rapidapiUsage.attempts += 1;
  await persistSettings();

  const res = await fetch(request.url, { ...request.options, signal: AbortSignal.timeout(request.timeoutMs) });
  if (!request.successCodes.includes(res.status)) throw new Error("RapidAPI HTTP Fehler: " + res.status);
  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  if (!contentType.includes("application/json") && !contentType.startsWith("text/")) {
    throw new Error("RapidAPI Content-Type nicht erlaubt: " + (contentType || "fehlend"));
  }
  const content = await readUtf8Response(res, request.maxBytes, "RAPIDAPI");
  if (!content.trim()) throw new Error("RapidAPI lieferte eine leere Antwort");
  SET.rapidapiUsage.successes += 1;
  await persistSettings();
  log("RapidAPI-Nutzung " + month + ": " + SET.rapidapiUsage.attempts + " Versuche / " + SET.rapidapiUsage.successes + " Erfolge (Basic-Hinweis: /100)");
  return { content, label: "RAPIDAPI_RAW_RESPONSE" };
}

async function analyze(url = $("ytUrl").value.trim(), question = "", checkDuplicate = true, recovered = null) {
  const id = recovered?.id || crypto.randomUUID();
  return navigator.locks.request("lmaa-analysis-" + id, async () => {
    const latest = (await chrome.storage.local.get(STORAGE_BRIEFINGS))[STORAGE_BRIEFINGS] || [];
    if (latest.some(b => b.id === id)) { await chrome.storage.local.remove("lmaa_job_" + id); return; }
    return runAnalysis(url, question, checkDuplicate, { ...recovered, id });
  });
}
async function runAnalysis(url, question, checkDuplicate, recovered) {
  const vid = extractVideoId(url);
  if (!vid) return alert("Ungültige YouTube URL");

  const existing = CORE.findNewestBriefing(BRIEFINGS, vid);
  if (checkDuplicate && existing) {
    const decision = await chooseExistingOrNew(existing);
    if (decision === "open") {
      openBriefing(existing.id);
      return;
    }
    if (decision !== "new") return;
  }

  if (!SET.openaiKey) return alert("OpenAI API-Key fehlt. Bitte klicke auf 'Verwaltung'.");

  const job = { id: recovered.id, videoId: vid, url, question, style: structuredClone(recovered.style || getActiveStyle()), phase: "fetching", status: "running", paused: !$("focusPanel").hidden && !question, background: false, cancelled: false, failed: false };
  activeJob = job;
  $("statusLog").textContent = "";
  $("analyzeBtn").disabled = true;
  $("cancelAnalysisBtn").hidden = false;
  updateUrlRunningHint();

  let completed = false;
  try {
    await chrome.storage.local.set({ ["lmaa_job_" + job.id]: { id: job.id, videoId: vid, url, question, style: job.style, status: "running", ts: Date.now() } });
    // 1. YouTube oEmbed
    log("Lade Video-Metadaten...");
    const oembed = await fetchOEmbed(vid);

    // 2. Transcript
    let transcript = null;
    const mode = SET.rapidapiMode;

    if (mode === "primary") {
      try {
        transcript = await fetchTranscriptRapidAPI(vid);
      } catch (e) {
        log("Primär-RapidAPI gescheitert: " + e.message);
        if (e.message && e.message.startsWith("RAPIDAPI_")) throw e;
        transcript = await fetchTranscriptNative(vid);
      }
    } else {
      try {
        transcript = await fetchTranscriptNative(vid);
      } catch (e) {
        log("Nativer lokaler Abruf gescheitert: " + e.message);
        if (mode === "fallback" && isNativeFallbackAllowed(e)) {
          transcript = await fetchTranscriptRapidAPI(vid);
        } else {
          throw e;
        }
      }
    }

    if (!transcript || !transcript.content || transcript.content.trim().length === 0) {
      throw new Error("Erhaltenes Transkript ist leer.");
    }

    const resolvedMeta = CORE.resolveVideoMetadata({
      videoId: vid,
      oembed,
      embedded: transcript.embeddedMetadata || null,
      existing: findExistingVideoMetadata(BRIEFINGS, vid)
    });
    const title = resolvedMeta.title;
    const channel = resolvedMeta.channel;
    if (!oembed || !oembed.title) {
      if (transcript.embeddedMetadata && transcript.embeddedMetadata.title) {
        log("Hinweis: oEmbed fehlgeschlagen, nutze eingebettete YouTube-Metadaten.");
      } else {
        log("Warnung: oEmbed fehlgeschlagen, nutze Fallback-Titel.");
      }
    }

    if (job.paused) await new Promise(resolve => { job.resume = resolve; });
    if (job.cancelled) return;
    const activeStyle = job.style;
    const instructions = activeStyle.prompt + "\nAusgabesprache: " + (activeStyle.outputLanguage || "Deutsch") + (question ? "\n\nGezielte Frage (hat redaktionell Vorrang):\n" + question : "");
    job.phase = "generating";

    // 3. OpenAI Briefing
    log("Generiere Briefing via OpenAI (" + CORE.EXACT_MODEL + ", Stil: " + activeStyle.name + ")...");
    const chunks = CORE.chunkSource(transcript.content);
    const summaries = [];
    const ask = async (prompt, input) => {
      const request = CORE.buildOpenAiRequest(SET.openaiKey, prompt, input);
      const response = await fetch(request.url, { ...request.options, redirect: "error", signal: AbortSignal.timeout(240000) });
      if (!response.ok) throw new Error("OpenAI HTTP Fehler: " + response.status);
      const text = CORE.extractOpenAiOutputText(await response.json());
      if (!text) throw new Error("OpenAI lieferte eine leere Antwort");
      return text;
    };
    if (chunks.length > 1) {
      for (let i = 0; i < chunks.length; i++) {
        if (job.cancelled) return;
        log("Verarbeite Transkriptteil " + (i + 1) + " / " + chunks.length);
        summaries.push(await ask("Bereite diesen chronologischen Teil für die spätere Gesamtausgabe vor. Die folgende Stilvorgabe bestimmt die Auswahl und Darstellung:\n" + instructions,
          CORE.buildBriefingInput(vid, title, channel, transcript.label, chunks[i])));
      }
    }
    if (job.cancelled) return;
    const input = CORE.buildBriefingInput(vid, title, channel,
      chunks.length > 1 ? "CHRONOLOGISCHE_TEILZUSAMMENFASSUNGEN" : transcript.label,
      chunks.length > 1 ? summaries.join("\n\n") : transcript.content);
    const markdown = await ask(instructions, input);
    if (!markdown) throw new Error("OpenAI lieferte ein leeres Briefing");
    const loweredMarkdown = markdown.toLowerCase();
    if (loweredMarkdown.includes("<script") || loweredMarkdown.includes("javascript:")) {
      throw new Error("OpenAI lieferte unsicheres aktives Markup");
    }

    // 4. Speichern
    log("Speichere Ergebnis...");
    if (job.cancelled) return;
    const b = { id: job.id, videoId: vid, title, channel, markdown, ts: Date.now(),
      styleName: activeStyle.name, styleInstructions: instructions, styleOutputLanguage: activeStyle.outputLanguage || "Deutsch",
      model: CORE.EXACT_MODEL,
      transcript: {
        content: transcript.content,
        label: transcript.label,
        language: transcript.language || "",
        provider: transcript.provider || (transcript.label === "RAPIDAPI_RAW_RESPONSE" ? "rapidapi" : "primary")
      },
      messages: [] };
    await saveBriefing(b);
    completed = true;

    log("Fertig!");
    renderHistory();
    updateUrlInputEnhancements({ preservePendingForSameVideo: true });
    const shouldAutoOpen = CORE.shouldAutoOpenCompletedBriefing({
      isBackground: Boolean(job.background),
      isPaused: Boolean(job.paused),
      isFocusPanelOpen: !$("focusPanel").hidden,
      hasOpenBriefing: currentBriefing !== null,
      hasOpenModal: hasOpenModal()
    });
    if (shouldAutoOpen) openBriefing(b.id);
    else showBriefingReadyToast(b);

  } catch (err) {
    job.failed = true;
    job.status = "failed";
    if (!job.cancelled) {
      try {
        await chrome.storage.local.set({ ["lmaa_job_" + job.id]: { id: job.id, videoId: vid, url, question, style: job.style, status: "failed", ts: Date.now() } });
      } catch (_) {}
    }
    log("Fehler: " + err.message);
  } finally {
    if (completed) {
      job.done = true;
      job.status = "done";
    } else if (job.cancelled) {
      job.status = "cancelled";
    }
    if (completed || job.cancelled) await chrome.storage.local.remove("lmaa_job_" + job.id);
    if (activeJob === job) {
      activeJob = null;
      $("analyzeBtn").disabled = false;
      $("cancelAnalysisBtn").hidden = true;
    }
    updateUrlRunningHint();
    setTimeout(renderRecovery, 0);
  }
}

/* Focus, running-job & URL preview state (declared before init to avoid TDZ). */
let activeJob = null;
let focusUrl = "";
let urlRunningHintSeq = 0;

const URL_PREVIEW_DEBOUNCE_MS = 250;
const URL_PREVIEW_CACHE_MAX = 64;
const DEFAULT_YT_URL_LABEL = "YouTube-Link (Direkteingabe):";
const urlPreviewCache = new Map();
let urlPreviewTimer = null;
let urlPreviewAbortController = null;
let urlPreviewSeq = 0;
let urlPreviewPendingVideoId = null;

function cancelPendingUrlPreview() {
  if (urlPreviewTimer !== null) {
    clearTimeout(urlPreviewTimer);
    urlPreviewTimer = null;
  }
  if (urlPreviewAbortController) {
    urlPreviewAbortController.abort();
    urlPreviewAbortController = null;
  }
  urlPreviewPendingVideoId = null;
}

function setUrlPreviewLabel(preview) {
  const labelEl = $("ytUrlLabel");
  if (!labelEl) return;
  const formatted = CORE.formatVideoPreviewLabel(preview, DEFAULT_YT_URL_LABEL);
  const hasPreview = Boolean(preview && CORE.sanitizeVideoTitle(preview.title));
  labelEl.textContent = formatted;
  if (hasPreview) {
    labelEl.setAttribute("title", formatted);
    labelEl.classList.add("has-preview");
  } else {
    if (typeof labelEl.removeAttribute === "function") labelEl.removeAttribute("title");
    else labelEl.title = "";
    labelEl.classList.remove("has-preview");
  }
}

function updateUrlOpenLink(videoId) {
  const openLink = $("ytUrlOpenLink");
  const urlEl = $("ytUrl");
  if (!openLink) return;
  const canonical = CORE.canonicalYoutubeUrl(videoId);
  if (canonical) {
    openLink.setAttribute("href", canonical);
    openLink.hidden = false;
    if (urlEl) urlEl.classList.add("has-open-link");
  } else {
    openLink.hidden = true;
    if (typeof openLink.removeAttribute === "function") openLink.removeAttribute("href");
    if (urlEl) urlEl.classList.remove("has-open-link");
  }
}

function scheduleUrlPreview(videoId) {
  const seq = ++urlPreviewSeq;
  urlPreviewPendingVideoId = videoId;
  urlPreviewTimer = setTimeout(async () => {
    urlPreviewTimer = null;
    if (seq !== urlPreviewSeq) return;
    const urlEl = $("ytUrl");
    if (!urlEl || CORE.extractVideoId(urlEl.value) !== videoId) {
      urlPreviewPendingVideoId = null;
      return;
    }

    const controller = typeof AbortController === "function" ? new AbortController() : null;
    urlPreviewAbortController = controller;
    const result = await fetchOEmbed(videoId, controller ? { signal: controller.signal } : {});
    if (urlPreviewAbortController === controller) {
      urlPreviewAbortController = null;
    }
    if (seq !== urlPreviewSeq || (controller && controller.signal.aborted)) return;
    urlPreviewPendingVideoId = null;

    const preview = result && result.title
      ? { title: result.title, channel: result.channel || "" }
      : null;
    CORE.setPreviewCacheEntry(urlPreviewCache, videoId, preview, URL_PREVIEW_CACHE_MAX);

    if (CORE.extractVideoId(urlEl.value) === videoId) {
      setUrlPreviewLabel(preview);
    }
  }, URL_PREVIEW_DEBOUNCE_MS);
}

function updateUrlInputEnhancements(options = {}) {
  const urlEl = $("ytUrl");
  if (!urlEl) return;
  const preservePending = Boolean(options && options.preservePendingForSameVideo);
  const videoId = CORE.extractVideoId(urlEl.value);
  updateUrlOpenLink(videoId);

  if (!videoId) {
    cancelPendingUrlPreview();
    urlPreviewSeq += 1;
    setUrlPreviewLabel(null);
    return;
  }

  // Stage 1: Instant hit from local BRIEFINGS (0 ms, 0 network)
  const localPreview = CORE.findLocalVideoPreview(BRIEFINGS, videoId);
  if (localPreview) {
    cancelPendingUrlPreview();
    urlPreviewSeq += 1;
    setUrlPreviewLabel(localPreview);
    return;
  }

  // Stage 2: In-memory LRU cache (0 ms, 0 network; includes negative null hits)
  const cached = CORE.getPreviewCacheEntry(urlPreviewCache, videoId);
  if (cached !== undefined) {
    cancelPendingUrlPreview();
    urlPreviewSeq += 1;
    setUrlPreviewLabel(cached);
    return;
  }

  // Stage 3: Async debounced oEmbed fetch with AbortController
  if (
    preservePending &&
    urlPreviewPendingVideoId === videoId &&
    (urlPreviewTimer !== null || urlPreviewAbortController !== null)
  ) {
    return;
  }
  cancelPendingUrlPreview();
  urlPreviewSeq += 1;
  setUrlPreviewLabel(null);
  scheduleUrlPreview(videoId);
}

async function getActiveAnalysisLockNames() {
  try {
    if (!navigator.locks || typeof navigator.locks.query !== "function") return null;
    const state = await navigator.locks.query();
    return (state && Array.isArray(state.held) ? state.held : [])
      .map(lock => lock && lock.name)
      .filter(Boolean);
  } catch (_) {
    return null;
  }
}

function updateUrlRunningHint() {
  const hintEl = $("urlRunningHint");
  const urlEl = $("ytUrl");
  if (!hintEl || !urlEl) return;
  const seq = ++urlRunningHintSeq;
  const videoId = extractVideoId(urlEl.value);
  if (!videoId) {
    hintEl.hidden = true;
    return;
  }
  if (CORE.hasRunningJobForVideo(videoId, { activeJob })) {
    hintEl.hidden = false;
    return;
  }
  Promise.all([
    chrome.storage.local.get(null).catch(() => ({})),
    getActiveAnalysisLockNames()
  ]).then(([allStorage, activeLockNames]) => {
    if (seq !== urlRunningHintSeq) return;
    const latestVideoId = extractVideoId(urlEl.value);
    const isRunning = Boolean(latestVideoId) && CORE.hasRunningJobForVideo(latestVideoId, {
      activeJob,
      storageJobs: allStorage,
      activeLockNames
    });
    hintEl.hidden = !isRunning;
  });
}

function handleUrlFieldChanged() {
  updateUrlRunningHint();
  updateUrlInputEnhancements();
}

$("ytUrl").addEventListener("input", handleUrlFieldChanged);
$("ytUrl").addEventListener("change", handleUrlFieldChanged);

/* ───── Init ───── */
(async () => {
  await loadStorage();
  await migrateOldData();
  renderHistory();
  updateActiveStyle();
  await renderRecovery();
  updateUrlRunningHint();
  updateUrlInputEnhancements();
  history.replaceState({ view: "home" }, "");

  const requestedUrl = new URL(location.href).searchParams.get("youtubeUrl");
  if (extractVideoId(requestedUrl || "")) {
    $("ytUrl").value = requestedUrl;
    updateUrlRunningHint();
    updateUrlInputEnhancements();
    return;
  }

  try {
    const clipboardText = await navigator.clipboard.readText();
    const clipboardVideoId = extractVideoId(clipboardText);
    if (clipboardVideoId && confirm("Soll ich die YouTube-URL aus der Zwischenablage benutzen?")) {
      $("ytUrl").value = CORE.canonicalUrl(clipboardVideoId);
      updateUrlRunningHint();
      updateUrlInputEnhancements();
      $("analyzeBtn").click();
    }
  } catch (_) {
    // An unavailable or denied clipboard must not prevent the extension from opening.
  }
})();

/* Focus control: stop before the first model request, otherwise preserve regular result. */
$("analyzeBtn").addEventListener("click", () => { if (!activeJob) analyze(); });
$("focusedBtn").addEventListener("click", () => {
  if (duplicateResolver) closeDuplicateDialog("cancel");
  focusUrl = activeJob?.url || $("ytUrl").value.trim();
  if (!extractVideoId(focusUrl)) return alert("Bitte zuerst einen gültigen YouTube-Link eingeben.");
  if (activeJob) { activeJob.paused = true; activeJob.background = activeJob.phase === "generating"; }
  $("focusPanel").hidden = false;
  $("focusInput").focus();
});
$("focusSubmit").addEventListener("click", () => {
  const question = $("focusInput").value.trim();
  if (!question) return $("focusInput").focus();
  if (activeJob?.phase === "fetching") { activeJob.cancelled = true; activeJob.resume?.(); }
  else if (activeJob) activeJob.background = true;
  $("focusPanel").hidden = true;
  $("focusInput").value = "";
  analyze(focusUrl, question, false);
});
$("focusCancel").addEventListener("click", () => {
  $("focusPanel").hidden = true;
  if (activeJob) { activeJob.paused = false; activeJob.background = false; activeJob.resume?.(); }
});
$("cancelAnalysisBtn").addEventListener("click", () => {
  const cancelledJob = activeJob;
  if (cancelledJob) {
    cancelledJob.cancelled = true;
    cancelledJob.status = "cancelled";
    cancelledJob.paused = false;
    cancelledJob.resume?.();
  }
  activeJob = null;
  $("analyzeBtn").disabled = false;
  $("cancelAnalysisBtn").hidden = true;
  if (cancelledJob?.id) {
    Promise.resolve(chrome.storage.local.remove("lmaa_job_" + cancelledJob.id))
      .catch(() => {})
      .finally(updateUrlRunningHint);
  } else {
    updateUrlRunningHint();
  }
  log("Analyse abgebrochen.");
});
function updateActiveStyle() { $("activeStyleLabel").textContent = "Aktiver Stil: " + getActiveStyle().name; }
$("regenerateBtn").addEventListener("click", () => {
  if (!currentBriefing || activeJob) return;
  const url = CORE.canonicalUrl(currentBriefing.videoId);
  showHome(); $("ytUrl").value = url;
  updateUrlRunningHint();
  updateUrlInputEnhancements();
  analyze(url, "", false);
});
function downloadFile(text, name, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$("shareBtn").addEventListener("click", async () => {
  if (!currentBriefing) return;
  const text = buildShareText(currentBriefing);
  if (navigator.share) { try { await navigator.share({ title: displayBriefingTitle(currentBriefing), text }); } catch (_) {} }
  else downloadFile(text, "lmaa-briefing.txt", "text/plain");
});
for (const [button, key, field] of [["deleteOpenaiKey", "openaiKey", "cfgOpenai"], ["deleteRapidapiKey", "rapidapiKey", "cfgRapidapiKey"]]) {
  $(button).addEventListener("click", async () => {
    SET[key] = ""; if (key === "rapidapiKey") { SET.rapidapiMode = "off"; $("cfgRapidapiMode").value = "off"; }
    await persistSettings(); $(field).value = ""; $(field).placeholder = "Kein Key gespeichert";
  });
}

/* Durable per-briefing chat. A reload retains user input and offers explicit retry. */
const chatting = new Set();
const submittingChat = new Set();
function renderChat() {
  if (!currentBriefing) return;
  const messages = currentBriefing.messages || [];
  $("chatMessages").innerHTML = messages.map(m => '<section><strong>' + (m.role === "user" ? "Du" : "LMAA") + '</strong>' + renderMarkdown(m.content, currentBriefing.videoId) + '</section>').join("");
  renderMath($("chatMessages"));
  const busy = chatting.has(currentBriefing.id) || submittingChat.has(currentBriefing.id);
  $("chatSend").disabled = busy;
  $("chatInput").disabled = busy;
  $("chatRetry").hidden = busy || messages.at(-1)?.role !== "user";
  $("chatStatus").textContent = busy ? "Antwort wird erstellt …" : (currentBriefing.chatError || "");
}
async function sendChat(briefingId) {
  if (chatting.has(briefingId)) return;
  chatting.add(briefingId); renderChat();
  await navigator.locks.request("lmaa-chat-" + briefingId, async () => {
    try {
      const fresh = (await chrome.storage.local.get(STORAGE_BRIEFINGS))[STORAGE_BRIEFINGS] || [];
      const b = fresh.find(x => x.id === briefingId);
      if (!b || b.messages?.at(-1)?.role !== "user") return;
      const pending = b.messages.at(-1);
      const { input, omitted } = DATA.chatContext(b, b.messages);
      const request = CORE.buildOpenAiRequest(SET.openaiKey, "", input);
      const payload = JSON.parse(request.options.body);
      payload.instructions = DATA.CHAT_INSTRUCTIONS;
      payload.tools = [{ type: "web_search" }];
      payload.tool_choice = "auto";
      request.options.body = JSON.stringify(payload);
      const response = await fetch(request.url, { ...request.options, signal: AbortSignal.timeout(240000) });
      if (!response.ok) throw new Error("OpenAI HTTP " + response.status);
      const content = CORE.extractOpenAiOutputText(await response.json(), true);
      if (!content) throw new Error("Leere Antwort");
      await mutateBriefings(list => {
        const target = list.find(x => x.id === briefingId);
        if (!target || target.messages.some(m => m.id === pending.id + "-reply")) return;
        target.messages.push({ id: pending.id + "-reply", role: "assistant", content, ts: Math.max(Date.now(), pending.ts + 1) });
        target.chatError = omitted ? omitted + " ältere Nachrichten wurden für diese Antwort nicht mitgesendet." : "";
      });
    } catch (e) {
      await mutateBriefings(list => {
        const b = list.find(x => x.id === briefingId);
        if (b) b.chatError = e.message === "CHAT_CONTEXT_TOO_LARGE" ? "Transkript, Briefing und letzte Frage überschreiten das Kontextbudget. Es wurde nichts gekürzt oder gesendet." : "Antwort fehlgeschlagen: " + e.message;
      });
    } finally { chatting.delete(briefingId); renderChat(); }
  });
}
$("chatForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!currentBriefing || chatting.has(currentBriefing.id) || submittingChat.has(currentBriefing.id)) return;
  const content = $("chatInput").value.trim(); if (!content) return;
  const id = currentBriefing.id;
  submittingChat.add(id);
  $("chatSend").disabled = true;
  try {
    await mutateBriefings(list => {
      const b = list.find(x => x.id === id); if (!b) throw new Error("Briefing gelöscht");
      b.messages ||= [];
      b.messages.push({ id: crypto.randomUUID(), role: "user", content, ts: Math.max(Date.now(), (b.messages.at(-1)?.ts || 0) + 1) });
      b.chatError = "";
    });
    CORE.clearChatDraft(chatDrafts, id);
    if (currentBriefing?.id === id) $("chatInput").value = "";
    await sendChat(id);
  } catch (_) {
    if (currentBriefing?.id === id) {
      $("chatStatus").textContent = "Nachricht konnte nicht gespeichert werden.";
      $("chatSend").disabled = false;
    }
  }
  finally { submittingChat.delete(id); }
});
$("chatRetry").addEventListener("click", () => { if (currentBriefing) sendChat(currentBriefing.id); });

$("exportHistory").addEventListener("click", async () => {
  try {
    const latest = await chrome.storage.local.get([STORAGE_BRIEFINGS, STORAGE_SETTINGS]);
    const text = DATA.exportArchive(latest[STORAGE_BRIEFINGS] || [], latest[STORAGE_SETTINGS]?.styles || SET.styles);
    downloadFile(text, "lmaa-verlauf.json", "application/json");
    $("transferStatus").textContent = "Export erstellt. Auf dem anderen Gerät ‚Verlauf importieren‘ wählen.";
  } catch (_) { $("transferStatus").textContent = "Export fehlgeschlagen. Es wurden keine Daten geändert."; }
});
$("importHistory").addEventListener("change", async event => {
  try {
    const file = event.target.files[0]; if (!file) return;
    if (file.size > DATA.ARCHIVE_LIMIT) throw new Error("ARCHIVE_TOO_LARGE");
    const archive = DATA.validateArchive(await file.text());
    await navigator.locks.request("lmaa-history", async () => {
      const latest = await chrome.storage.local.get([STORAGE_BRIEFINGS, STORAGE_SETTINGS]);
      const merged = DATA.mergeArchive(latest[STORAGE_BRIEFINGS] || [], archive);
      const settings = structuredClone(latest[STORAGE_SETTINGS] || SET);
      for (const style of archive.styles || []) {
        if (settings.styles.some(s => s.prompt === style.instructions && (s.outputLanguage || "Deutsch") === style.outputLanguage)) continue;
        let name = style.name, suffix = 1;
        while (settings.styles.some(s => s.name.toLowerCase() === name.toLowerCase())) name = style.name.slice(0, 60) + " (Import " + suffix++ + ")";
        settings.styles.push({ id: crypto.randomUUID(), name, prompt: style.instructions, outputLanguage: style.outputLanguage, isBuiltIn: false });
      }
      await chrome.storage.local.set({ [STORAGE_BRIEFINGS]: merged.briefings, [STORAGE_SETTINGS]: settings });
      BRIEFINGS = merged.briefings; SET = settings;
      $("transferStatus").textContent = `Import abgeschlossen. Neue Briefings: ${merged.addedBriefings} · Neue Chatnachrichten: ${merged.addedMessages}`;
    });
    renderHistory(); updateActiveStyle(); renderStyleSelect();
    updateUrlInputEnhancements({ preservePendingForSameVideo: true });

  } catch (_) { $("transferStatus").textContent = "Import abgelehnt: ungültige, zu große oder widersprüchliche Datei. Bestehende Daten bleiben erhalten."; }
  finally { event.target.value = ""; }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes[STORAGE_SETTINGS]?.newValue) { SET = changes[STORAGE_SETTINGS].newValue; updateActiveStyle(); }
  if (changes[STORAGE_BRIEFINGS]) {
    const previousId = currentBriefing?.id || null;
    BRIEFINGS = changes[STORAGE_BRIEFINGS].newValue || [];
    pruneRemovedBriefings(BRIEFINGS);
    if (previousId) {
      currentBriefing = BRIEFINGS.find(b => b.id === previousId) || null;
      if (currentBriefing) {
        renderDetailHeader(currentBriefing);
        renderChat();
      } else {
        closeEditMetaModal();
        $("chatInput").value = "";
        showHome();
      }
    }
    syncToastTitles(BRIEFINGS);
    renderHistory();
    updateUrlInputEnhancements({ preservePendingForSameVideo: true });
  }
  if (Object.keys(changes).some(key => key.startsWith("lmaa_job_"))) {
    updateUrlRunningHint();
  }
});

$("importCurl").addEventListener("click", () => {
  try {
    const parsed = CORE.parseRapidApiCurl($("cfgCurl").value);
    $("cfgRapidapiEndpoint").value = parsed.settings.rapidapiEndpoint;
    $("cfgRapidapiMethod").value = parsed.settings.rapidapiMethod;
    $("cfgRapidapiHeaders").value = parsed.settings.rapidapiHeaders;
    $("cfgRapidapiBody").value = parsed.settings.rapidapiBody;
    if (parsed.key) $("cfgRapidapiKey").value = parsed.key;
    $("cfgCurl").value = "";
  } catch (_) { alert("cURL nicht unterstützt. Erlaubt sind nur GET/POST, URL, Header und Body ohne Shell-Kommandos."); }
});
$("rapidapiDefaults").addEventListener("click", () => {
  $("cfgRapidapiEndpoint").value = DEFAULT_SETTINGS.rapidapiEndpoint;
  $("cfgRapidapiHeaders").value = DEFAULT_SETTINGS.rapidapiHeaders;
  $("cfgRapidapiMethod").value = "GET"; $("cfgRapidapiMode").value = "off";
  $("cfgRapidapiBody").value = ""; $("cfgRapidapiTimeout").value = 30000;
  $("cfgRapidapiLimit").value = 2000000; $("cfgRapidapiCodes").value = "200";
});

async function renderRecovery() {
  const all = await chrome.storage.local.get(null);
  const held = (await navigator.locks.query()).held || [];
  const container = $("recoveryActions"); container.replaceChildren();
  for (const [key, job] of Object.entries(all)) {
    if (!key.startsWith("lmaa_job_") || !job?.id || held.some(lock => lock.name === "lmaa-analysis-" + job.id)) continue;
    const row = document.createElement("p");
    const resume = document.createElement("button"); resume.className = "btn ghost";
    resume.textContent = "Unterbrochene Analyse fortsetzen (" + (job.style?.name || "Stil") + ")";
    resume.addEventListener("click", () => { if (activeJob) return; row.remove(); $("ytUrl").value = job.url; updateUrlRunningHint(); updateUrlInputEnhancements(); analyze(job.url, job.question || "", false, job); });
    const discard = document.createElement("button"); discard.className = "btn ghost"; discard.textContent = "Verwerfen";
    discard.addEventListener("click", async () => { await chrome.storage.local.remove(key); row.remove(); });
    row.append(resume, discard); container.append(row);
  }
}
