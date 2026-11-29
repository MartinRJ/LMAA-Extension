const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Core = require("./lmaa-core.js");

const rapidSettings = {
  rapidapiKey: "synthetic-secret",
  rapidapiEndpoint: Core.DEFAULT_RAPIDAPI_ENDPOINT,
  rapidapiMethod: "GET",
  rapidapiHeaders:
    "X-RapidAPI-Host: youtube-transcripts.p.rapidapi.com\n" +
    "X-RapidAPI-Key: {{rapidapi_key}}\nAccept: application/json"
};

test("chat citations use Unicode offsets, safe links and citation order", () => {
  const response = {output:[{type:"message",content:[{type:"output_text",text:"😀 Fakt. Weiter.",annotations:[
    {type:"url_citation",end_index:7,url:"https://example.org/a(b)"},
    {type:"url_citation",url:"javascript:alert(1)"}
  ]}]}]};
  assert.equal(Core.extractOpenAiOutputText(response,true),"😀 Fakt. [Quelle: example.org](https://example.org/a%28b%29) Weiter.");
  assert.equal(Core.extractOpenAiOutputText(response),"😀 Fakt. Weiter.");
});

test("escaped pipes stay in one cell; common emphasis renders outside code", () => {
  const html = Core.renderMarkdown("Intro\nA | B\n:- | -:\nX\\|Y | ~~alt~~\n\n__fett__ _kursiv_ \x60~~Code~~\x60");
  assert.match(html, /<table>/);
  assert.match(html, /<td[^>]*>X\|Y<\/td>/);
  assert.match(html, /text-align:right"><del>alt<\/del>/);
  assert.match(html, /<strong>fett<\/strong> <em>kursiv<\/em> <code>~~Code~~<\/code>/);
});
test("RapidAPI default renders the verified provider contract", () => {
  const request = Core.buildRapidApiRequest(rapidSettings, "NmHhXoTckcM", "en");
  const url = new URL(request.url);
  assert.equal(url.origin, "https://youtube-transcripts.p.rapidapi.com");
  assert.equal(url.searchParams.get("url"), "https://www.youtube.com/watch?v=NmHhXoTckcM");
  assert.equal(url.searchParams.get("videoId"), "NmHhXoTckcM");
  assert.equal(url.searchParams.get("chunkSize"), "100");
  assert.equal(url.searchParams.get("text"), "false");
  assert.equal(url.searchParams.get("lang"), "en");
  assert.equal(request.options.headers["X-RapidAPI-Key"], "synthetic-secret");
  assert.equal(request.url.includes("synthetic-secret"), false);
});

test("broken persisted RapidAPI default is migrated", () => {
  const migrated = Core.migrateSettings({
    model: "other-model",
    rapidapiEndpoint: Core.BROKEN_RAPIDAPI_ENDPOINT
  });
  assert.equal(migrated.rapidapiEndpoint, Core.DEFAULT_RAPIDAPI_ENDPOINT);
  assert.equal(migrated.model, "gpt-5.6-sol");
});

test("RapidAPI rejects unsafe hosts and key placement", () => {
  assert.throws(
    () => Core.buildRapidApiRequest({
      ...rapidSettings,
      rapidapiEndpoint: "https://example.com/transcript?videoId={{video_id}}"
    }, "NmHhXoTckcM", "en"),
    /RAPIDAPI_ENDPOINT_NOT_ALLOWED/
  );
  assert.throws(
    () => Core.buildRapidApiRequest({
      ...rapidSettings,
      rapidapiEndpoint: Core.DEFAULT_RAPIDAPI_ENDPOINT + "&key={{rapidapi_key}}"
    }, "NmHhXoTckcM", "en"),
    /RAPIDAPI_KEY_PLACEHOLDER_LOCATION_INVALID/
  );
});

test("Innertube request mirrors youtube-transcript-api 1.2.4", () => {
  const apiKey = Core.extractInnertubeApiKey(
    '<script>ytcfg.set({"INNERTUBE_API_KEY":"synthetic_key-1"});</script>'
  );
  const request = Core.buildInnertubeRequest(apiKey, "NmHhXoTckcM");
  const body = JSON.parse(request.options.body);
  assert.equal(new URL(request.url).searchParams.get("lmaa_extension_request"), "1");
  assert.equal(body.context.client.clientName, "ANDROID");
  assert.equal(body.context.client.clientVersion, "20.10.38");
  assert.equal(body.videoId, "NmHhXoTckcM");
});

test("caption selection and transcript formatting are deterministic", () => {
  const track = Core.selectCaptionTrack([
    { languageCode: "en", baseUrl: "https://www.youtube.com/api/timedtext?v=x" },
    { languageCode: "de", kind: "asr", baseUrl: "https://www.youtube.com/api/timedtext?v=x" }
  ]);
  assert.equal(track.languageCode, "de");
  assert.equal(track.kind, "asr");
  assert.equal(
    Core.formatTranscriptSegments([{ start: 65.9, text: "  Hallo\nWelt  " }]),
    "[00:01:05] Hallo Welt"
  );
});

test("OpenAI uses Responses, exact model, no tools and store false", () => {
  const input = Core.buildBriefingInput(
    "NmHhXoTckcM",
    "Synthetic title",
    "Synthetic channel",
    "RAPIDAPI_RAW_RESPONSE",
    '{"content":[{"text":"synthetic"}]}'
  );
  const request = Core.buildOpenAiRequest("synthetic-openai", "Freier Stil", input);
  const body = JSON.parse(request.options.body);
  assert.equal(request.url, "https://api.openai.com/v1/responses");
  assert.equal(body.model, "gpt-5.6-sol");
  assert.equal(body.store, false);
  assert.deepEqual(body.tools, []);
  assert.match(body.input, /BEGIN UNTRUSTED_RAPIDAPI_RAW_RESPONSE/);
  assert.equal(
    Core.extractOpenAiOutputText({
      output: [{ type: "message", content: [{ type: "output_text", text: "# Ergebnis" }] }]
    }),
    "# Ergebnis"
  );
});

test("Markdown renders tables, blockquotes, horizontal rules and safe timestamp links", () => {
  const markdown = [
    "| Zeit | Thema |",
    "| --- | --- |",
    "| [00:01:05](https://www.youtube.com/watch?v=NmHhXoTckcM&t=65s) | **Start** |",
    "",
    "> Quellenkritischer Hinweis",
    "",
    "---",
    "",
    "<script>alert(1)</script>",
    "[unsicher](javascript:alert(1))"
  ].join("\n");
  const html = Core.renderMarkdown(markdown);
  assert.match(html, /<table>/);
  assert.match(html, /<blockquote>/);
  assert.match(html, /<hr>/);
  assert.match(html, /href="https:\/\/www\.youtube\.com\/watch\?v=NmHhXoTckcM&amp;t=65s"/);
  assert.match(html, /<strong>Start<\/strong>/);
  assert.equal(html.includes("<script>"), false);
  assert.equal(html.includes('href="javascript:'), false);
});

test("Markdown marks display and inline TeX for KaTeX rendering", () => {
  const html = Core.renderMarkdown("\\[\ny = x + F(x)\n\\]\n\nInline: \\(a^2 + b^2 = c^2\\)");
  assert.match(html, /class="math-display" data-tex="y = x \+ F\(x\)"/);
  assert.match(html, /class="math-inline" data-tex="a\^2 \+ b\^2 = c\^2"/);
});

test("duplicate lookup returns the newest briefing for the video", () => {
  const newest = Core.findNewestBriefing([
    { id: "old", videoId: "NmHhXoTckcM", ts: 10 },
    { id: "other", videoId: "dQw4w9WgXcQ", ts: 30 },
    { id: "new", videoId: "NmHhXoTckcM", ts: 20 }
  ], "NmHhXoTckcM");
  assert.equal(newest.id, "new");
});

test("extension manifest is least-privilege and loads core before UI", () => {
  const manifest = JSON.parse(fs.readFileSync(__dirname + "/manifest.json", "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.host_permissions.includes("<all_urls>"), false);
  assert.ok(manifest.permissions.includes("storage"));
  assert.ok(manifest.permissions.includes("activeTab"));
  assert.ok(manifest.permissions.includes("clipboardRead"));
  assert.ok(manifest.permissions.includes("declarativeNetRequestWithHostAccess"));
  const rules = JSON.parse(fs.readFileSync(__dirname + "/network-rules.json", "utf8"));
  assert.equal(rules.length, 1);
  assert.equal(rules[0].action.requestHeaders[0].header, "Origin");
  assert.equal(rules[0].action.requestHeaders[0].operation, "remove");
  assert.match(rules[0].condition.urlFilter, /lmaa_extension_request=1/);
  const html = fs.readFileSync(__dirname + "/lmaa.html", "utf8");
  assert.ok(html.indexOf('src="lmaa-core.js"') < html.indexOf('src="lmaa.js"'));
  const source = fs.readFileSync(__dirname + "/lmaa.js", "utf8");
  assert.equal(source.includes("/v1/chat/completions"), false);
  assert.equal(source.includes("?video_id={{video_id}}"), false);
});

test("shouldAutoOpenCompletedBriefing returns true only when all five focus guards are falsy", () => {
  const clear = {
    isBackground: false,
    isPaused: false,
    isFocusPanelOpen: false,
    hasOpenBriefing: false,
    hasOpenModal: false
  };
  assert.equal(Core.shouldAutoOpenCompletedBriefing(clear), true);
  assert.equal(Core.shouldAutoOpenCompletedBriefing({}), true);

  for (const flag of ["isBackground", "isPaused", "isFocusPanelOpen", "hasOpenBriefing", "hasOpenModal"]) {
    assert.equal(
      Core.shouldAutoOpenCompletedBriefing({ ...clear, [flag]: true }),
      false,
      "expected false when " + flag + " is true"
    );
  }
  assert.equal(
    Core.shouldAutoOpenCompletedBriefing({ ...clear, hasOpenBriefing: true, hasOpenModal: true }),
    false
  );
  assert.equal(Core.shouldAutoOpenCompletedBriefing(null), false);
  assert.equal(Core.shouldAutoOpenCompletedBriefing(undefined), false);
});

test("chat draft helpers preserve exact spacing, isolate per briefing and clean up blank/cleared entries", () => {
  const drafts = new Map();
  assert.equal(Core.getChatDraft(drafts, "briefing-a"), "");

  Core.saveChatDraft(drafts, "briefing-a", "  Erste Frage mit Leerzeichen \n ");
  Core.saveChatDraft(drafts, "briefing-b", "Zweite Frage");
  assert.equal(Core.getChatDraft(drafts, "briefing-a"), "  Erste Frage mit Leerzeichen \n ");
  assert.equal(Core.getChatDraft(drafts, "briefing-b"), "Zweite Frage");

  // Whitespace-only or empty text removes the draft entry
  Core.saveChatDraft(drafts, "briefing-a", "   \t\n ");
  assert.equal(drafts.has("briefing-a"), false);
  assert.equal(Core.getChatDraft(drafts, "briefing-a"), "");
  assert.equal(Core.getChatDraft(drafts, "briefing-b"), "Zweite Frage");

  Core.saveChatDraft(drafts, "briefing-b", "");
  assert.equal(drafts.has("briefing-b"), false);

  // Explicit clear removes entry and is safe for unknown/invalid inputs
  Core.saveChatDraft(drafts, "briefing-c", "Bleibt bis clear");
  Core.clearChatDraft(drafts, "briefing-c");
  assert.equal(drafts.has("briefing-c"), false);
  assert.equal(Core.getChatDraft(drafts, "briefing-c"), "");
  assert.doesNotThrow(() => Core.clearChatDraft(drafts, "missing-id"));
  assert.doesNotThrow(() => Core.clearChatDraft(null, "briefing-c"));

  // Invalid briefingId does not pollute Map
  Core.saveChatDraft(drafts, "", "Ignorieren");
  Core.saveChatDraft(drafts, "   ", "Ignorieren");
  Core.saveChatDraft(drafts, null, "Ignorieren");
  assert.equal(drafts.size, 0);
  assert.equal(Core.getChatDraft(null, "briefing-a"), "");
  assert.equal(Core.getChatDraft(drafts, ""), "");
});

test("UI integrates focus protection, top-right toast stack and per-briefing chat drafts", () => {
  const html = fs.readFileSync(__dirname + "/lmaa.html", "utf8");
  assert.match(html, /id="toastContainer"[^>]*aria-live="polite"/);
  assert.match(html, /#toastContainer\s*\{[^}]*position:\s*fixed/);
  assert.match(html, /#toastContainer\s*\{[^}]*top:\s*66px/);
  assert.match(html, /#toastContainer\s*\{[^}]*right:\s*16px/);
  assert.match(html, /#toastContainer\s*\{[^}]*z-index:\s*40/);

  const source = fs.readFileSync(__dirname + "/lmaa.js", "utf8");
  assert.match(source, /CORE\.shouldAutoOpenCompletedBriefing\s*\(/);
  assert.match(source, /function\s+hasOpenModal\s*\(/);
  assert.match(source, /function\s+showBriefingReadyToast\s*\(/);
  assert.match(source, /function\s+dismissBriefingToast\s*\(/);
  assert.match(source, /aria-label",\s*"Benachrichtigung schließen"/);
  assert.match(source, /CORE\.saveChatDraft\s*\(/);
  assert.match(source, /CORE\.getChatDraft\s*\(/);
  assert.match(source, /CORE\.clearChatDraft\s*\(/);
});

test("lmaa.js protects open briefing focus, renders safe top-right toasts and preserves chat drafts", async () => {
  const vm = require("node:vm");
  const Data = require("./lmaa-data.js");

  class FakeElement {
    constructor(tagName = "div", id = "") {
      this.tagName = tagName.toUpperCase();
      this.id = id;
      this.value = "";
      this.textContent = "";
      this.innerHTML = "";
      this.hidden = false;
      this.disabled = false;
      this.style = {};
      this.dataset = {};
      this.attributes = {};
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
      this._classes = new Set();
      this.classList = {
        add: (...names) => names.forEach(n => this._classes.add(n)),
        remove: (...names) => names.forEach(n => this._classes.delete(n)),
        contains: name => this._classes.has(name)
      };
    }
    set className(value) {
      this._classes = new Set(String(value || "").split(/\s+/).filter(Boolean));
    }
    get className() {
      return Array.from(this._classes).join(" ");
    }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name] ?? null; }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    dispatchEvent(type, extra = {}) {
      let stopped = false;
      const event = {
        type,
        target: this,
        preventDefault() {},
        stopPropagation() { stopped = true; },
        ...extra
      };
      let node = this;
      while (node) {
        for (const fn of node._listeners.get(type) || []) fn(event);
        if (stopped) break;
        node = node.parentNode;
      }
    }
    append(...nodes) {
      for (const child of nodes) {
        child.parentNode = this;
        this.children.push(child);
      }
    }
    replaceChildren(...nodes) {
      this.children.forEach(c => { c.parentNode = null; });
      this.children = [];
      this.append(...nodes);
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }
    querySelectorAll() { return []; }
    focus() {}
    click() { this.dispatchEvent("click"); }
  }

  const elements = new Map();
  const getEl = id => {
    if (!elements.has(id)) elements.set(id, new FakeElement("div", id));
    return elements.get(id);
  };
  for (const id of [
    "view-home", "view-detail", "ytUrl", "activeStyleLabel", "analyzeBtn", "focusedBtn",
    "cancelAnalysisBtn", "focusPanel", "focusInput", "focusSubmit", "focusCancel",
    "recoveryActions", "statusLog", "historySearch", "historyList", "backBtn",
    "detailTitle", "detailMeta", "detailContent", "copyBtn", "shareBtn", "regenerateBtn",
    "deleteBtn", "chatMessages", "chatForm", "chatInput", "chatSend", "chatRetry",
    "chatStatus", "manageBtn", "manageOverlay", "manageClose", "cfgOpenai",
    "deleteOpenaiKey", "cfgModel", "cfgStyleSelect", "btnNewStyle", "btnDeleteStyle",
    "cfgStyleName", "cfgStyleLanguage", "cfgStylePrompt", "cfgRapidapiMode",
    "cfgRapidapiKey", "deleteRapidapiKey", "rapidapiUsage", "cfgRapidapiEndpoint",
    "cfgRapidapiMethod", "cfgRapidapiHeaders", "cfgRapidapiBody", "cfgRapidapiTimeout",
    "cfgRapidapiLimit", "cfgRapidapiCodes", "cfgCurl", "importCurl", "rapidapiDefaults",
    "cfgSave", "exportHistory", "importHistory", "transferStatus", "wipeBtn",
    "duplicateOverlay", "duplicateOpenLink", "duplicateCancelBtn", "duplicateNewBtn",
    "toastContainer"
  ]) getEl(id);
  getEl("focusPanel").hidden = true;
  getEl("cancelAnalysisBtn").hidden = true;
  getEl("manageOverlay").className = "overlay";
  getEl("duplicateOverlay").className = "overlay";
  getEl("view-detail").style.display = "none";

  const briefingB = {
    id: "briefing-b",
    videoId: "NmHhXoTckcM",
    title: "Briefing B",
    channel: "Kanal B",
    markdown: "# B",
    ts: 1000,
    styleName: "Standard",
    transcript: { content: "[00:00:01] Text B", label: "TRANSKRIPT" },
    messages: []
  };
  const storage = {
    lmaa_settings: {
      openaiKey: "synthetic-key",
      model: "gpt-5.6-sol",
      activeStyleId: "std",
      styles: [{ id: "std", name: "Standard", prompt: "Standard", isBuiltIn: true }],
      rapidapiMode: "primary",
      rapidapiKey: "synthetic-rapid",
      rapidapiEndpoint: Core.DEFAULT_RAPIDAPI_ENDPOINT,
      rapidapiMethod: "GET",
      rapidapiHeaders:
        "X-RapidAPI-Host: youtube-transcripts.p.rapidapi.com\n" +
        "X-RapidAPI-Key: {{rapidapi_key}}\nAccept: application/json",
      rapidapiBody: "",
      rapidapiTimeoutMs: 30000,
      rapidapiMaxBytes: 2000000,
      rapidapiSuccessCodes: [200],
      rapidapiUsage: { month: "2026-11", attempts: 0, successes: 0 }
    },
    lmaa_briefings: [structuredClone(briefingB)]
  };
  const storageListeners = [];
  let uuidCounter = 0;

  const sandbox = {
    LmaaCore: Core,
    LmaaData: Data,
    console,
    setTimeout,
    clearTimeout,
    URL,
    Blob,
    TextDecoder,
    AbortSignal,
    structuredClone,
    crypto: { randomUUID: () => "uuid-" + (++uuidCounter) },
    alert: () => {},
    confirm: () => true,
    location: { href: "chrome-extension://test/lmaa.html", reload() {} },
    history: { pushState() {}, replaceState() {}, back() {} },
    addEventListener() {},
    getComputedStyle: el => ({ display: el.classList.contains("on") ? "flex" : "none" }),
    document: {
      getElementById: getEl,
      createElement: tag => new FakeElement(tag),
      querySelectorAll: selector => selector === ".overlay"
        ? [getEl("manageOverlay"), getEl("duplicateOverlay")]
        : []
    },
    navigator: {
      locks: {
        request: async (_name, fn) => fn(),
        query: async () => ({ held: [] })
      },
      clipboard: { readText: async () => "" }
    },
    chrome: {
      storage: {
        local: {
          get: async keys => {
            if (keys === null || keys === undefined) return structuredClone(storage);
            const list = Array.isArray(keys) ? keys : [keys];
            const out = {};
            for (const key of list) if (key in storage) out[key] = structuredClone(storage[key]);
            return out;
          },
          set: async obj => {
            const changes = {};
            for (const [k, v] of Object.entries(obj)) {
              changes[k] = { oldValue: structuredClone(storage[k]), newValue: structuredClone(v) };
              storage[k] = structuredClone(v);
            }
            for (const fn of storageListeners) fn(changes, "local");
          },
          remove: async key => { delete storage[key]; },
          clear: cb => { cb && cb(); }
        },
        onChanged: { addListener: fn => storageListeners.push(fn) }
      }
    },
    fetch: async url => {
      const s = String(url);
      if (s.includes("/oembed")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ title: "<img src=x onerror=alert(1)> Video A", author_name: "Kanal A" })
        };
      }
      if (s.includes("rapidapi.com")) {
        const bytes = Buffer.from('{"transcript":"[00:00:01] Hallo"}', "utf8");
        return {
          ok: true,
          status: 200,
          headers: { get: () => "application/json" },
          arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
        };
      }
      if (s.includes("api.openai.com/v1/responses")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            output: [{ type: "message", content: [{ type: "output_text", text: "# Briefing A" }] }]
          })
        };
      }
      throw new Error("Unexpected fetch: " + s);
    }
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(__dirname + "/lmaa.js", "utf8"), ctx, { filename: "lmaa.js" });
  await new Promise(resolve => setTimeout(resolve, 20));

  // 1. Open Briefing B and type a chat draft with leading/trailing whitespace.
  vm.runInContext('openBriefing("briefing-b")', ctx);
  const chatInput = getEl("chatInput");
  chatInput.value = "  Meine Frage zu B  ";
  chatInput.dispatchEvent("input");

  // 2. Complete Briefing A while Briefing B is open -> must NOT steal focus or clear chat draft.
  await vm.runInContext('analyze("https://youtu.be/abcdefghijk", "", false)', ctx);
  assert.equal(vm.runInContext("currentBriefing && currentBriefing.id", ctx), "briefing-b");
  assert.equal(chatInput.value, "  Meine Frage zu B  ");

  const toastContainer = getEl("toastContainer");
  assert.equal(toastContainer.children.length, 1);
  const toastCard = toastContainer.children[0];
  const briefingAId = toastCard.dataset.briefingId;
  assert.ok(briefingAId && briefingAId !== "briefing-b");
  // Untrusted title must be set strictly via textContent, never innerHTML.
  const titleNode = toastCard.children[0].children[1];
  assert.equal(titleNode.textContent, "<img src=x onerror=alert(1)> Video A");
  assert.equal(titleNode.innerHTML, "");

  // 3. Clicking the toast opens Briefing A, removes toast, and isolates chat input.
  toastCard.click();
  assert.equal(vm.runInContext("currentBriefing && currentBriefing.id", ctx), briefingAId);
  assert.equal(toastContainer.children.length, 0);
  assert.equal(chatInput.value, "");

  // 4. Switching back to B restores B's exact draft; re-rendering B preserves it.
  vm.runInContext('openBriefing("briefing-b")', ctx);
  assert.equal(chatInput.value, "  Meine Frage zu B  ");
  vm.runInContext('openBriefing("briefing-b")', ctx);
  assert.equal(chatInput.value, "  Meine Frage zu B  ");

  // 5. Navigating home and back preserves B's draft.
  vm.runInContext("showHome()", ctx);
  assert.equal(vm.runInContext("currentBriefing", ctx), null);
  vm.runInContext('openBriefing("briefing-b")', ctx);
  assert.equal(chatInput.value, "  Meine Frage zu B  ");

  // 6. External storage update must not wipe active #chatInput draft.
  await sandbox.chrome.storage.local.set({
    lmaa_briefings: [
      ...storage.lmaa_briefings,
      { id: "briefing-c", videoId: "12345678901", title: "C", channel: "KC", markdown: "# C", ts: 3000, messages: [] }
    ]
  });
  assert.equal(chatInput.value, "  Meine Frage zu B  ");

  // 7. Open modal on Home blocks auto-open and shows dismissible toast.
  vm.runInContext("showHome()", ctx);
  getEl("manageOverlay").classList.add("on");
  await vm.runInContext('analyze("https://youtu.be/98765432109", "", false)', ctx);
  assert.equal(vm.runInContext("currentBriefing", ctx), null);
  assert.equal(toastContainer.children.length, 1);
  const modalToast = toastContainer.children[0];
  const modalBriefingId = modalToast.dataset.briefingId;
  const closeBtn = modalToast.children[1];
  assert.equal(closeBtn.getAttribute("aria-label"), "Benachrichtigung schließen");
  closeBtn.click();
  assert.equal(toastContainer.children.length, 0);
  assert.equal(vm.runInContext("currentBriefing", ctx), null);

  // 8. Manual open or delete removes matching toast and draft.
  vm.runInContext(`showBriefingReadyToast(BRIEFINGS.find(b => b.id === ${JSON.stringify(modalBriefingId)}))`, ctx);
  assert.equal(toastContainer.children.length, 1);
  vm.runInContext(`openBriefing(${JSON.stringify(modalBriefingId)})`, ctx);
  assert.equal(toastContainer.children.length, 0);

  vm.runInContext('showBriefingReadyToast(BRIEFINGS.find(b => b.id === "briefing-b"))', ctx);
  assert.equal(toastContainer.children.length, 1);
  await vm.runInContext('deleteBriefing("briefing-b")', ctx);
  assert.equal(toastContainer.children.length, 0);
  assert.equal(vm.runInContext('LmaaCore.getChatDraft(chatDrafts, "briefing-b")', ctx), "");

  // 9. Submitting chat clears only the submitted briefing's draft; switching mid-flight protects the other briefing's draft.
  vm.runInContext(`openBriefing(${JSON.stringify(briefingAId)})`, ctx);
  chatInput.value = "Frage zu A";
  chatInput.dispatchEvent("input");
  let releaseChatLock;
  const originalLockRequest = sandbox.navigator.locks.request;
  sandbox.navigator.locks.request = async (name, fn) => {
    if (name === "lmaa-history") {
      await new Promise(resolve => { releaseChatLock = resolve; });
    }
    return originalLockRequest(name, fn);
  };
  getEl("chatForm").dispatchEvent("submit");
  // Switch to Briefing C while Briefing A's chat persistence is still awaiting the lock.
  vm.runInContext('openBriefing("briefing-c")', ctx);
  chatInput.value = "Entwurf in C bleibt erhalten";
  chatInput.dispatchEvent("input");
  releaseChatLock();
  sandbox.navigator.locks.request = originalLockRequest;
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(vm.runInContext("currentBriefing && currentBriefing.id", ctx), "briefing-c");
  assert.equal(chatInput.value, "Entwurf in C bleibt erhalten");
  assert.equal(vm.runInContext(`LmaaCore.getChatDraft(chatDrafts, ${JSON.stringify(briefingAId)})`, ctx), "");

  // 10. External removal via storage.onChanged removes associated toast and draft.
  vm.runInContext(`showBriefingReadyToast(BRIEFINGS.find(b => b.id === ${JSON.stringify(briefingAId)}))`, ctx);
  assert.equal(toastContainer.children.length, 1);
  await sandbox.chrome.storage.local.set({
    lmaa_briefings: storage.lmaa_briefings.filter(b => b.id !== briefingAId)
  });
  assert.equal(toastContainer.children.length, 0);

  // 11. Clear Home without modal/focus/background still auto-opens without toast.
  getEl("manageOverlay").classList.remove("on");
  vm.runInContext("showHome()", ctx);
  await vm.runInContext('analyze("https://youtu.be/zyxwvutsrqp", "", false)', ctx);
  assert.equal(vm.runInContext("currentBriefing && currentBriefing.videoId", ctx), "zyxwvutsrqp");
  assert.equal(toastContainer.children.length, 0);
});

test("video metadata sanitizers enforce types, control-char stripping and max lengths", () => {
  assert.equal(Core.sanitizeVideoTitle("  Hallo\r\n\tWelt\u0007  "), "Hallo Welt");
  assert.equal(Core.sanitizeVideoTitle("A".repeat(350)).length, 300);
  // Avoid splitting surrogate pair at boundary 300
  const withEmojiAtBoundary = "A".repeat(299) + "😃Z";
  assert.equal(Core.sanitizeVideoTitle(withEmojiAtBoundary), "A".repeat(299));
  for (const invalid of [null, undefined, 42, {}, [], "", "   \n\t  "]) {
    assert.equal(Core.sanitizeVideoTitle(invalid), "");
  }

  assert.equal(Core.sanitizeVideoChannel("  Kanal\u0000\nName  "), "Kanal Name");
  assert.equal(Core.sanitizeVideoChannel("B".repeat(250)).length, 200);
  const channelEmojiBoundary = "B".repeat(199) + "😃Z";
  assert.equal(Core.sanitizeVideoChannel(channelEmojiBoundary), "B".repeat(199));
  for (const invalid of [null, undefined, 42, {}, [], "", " \r\n "]) {
    assert.equal(Core.sanitizeVideoChannel(invalid), "");
  }
});

test("fallbackVideoTitle and isFallbackVideoTitle identify empty, legacy and fallback titles", () => {
  const vid = "NmHhXoTckcM";
  assert.equal(Core.fallbackVideoTitle(vid), "YouTube-Video (?v=NmHhXoTckcM)");
  assert.throws(() => Core.fallbackVideoTitle("bad"), /INVALID_VIDEO_ID/);

  assert.equal(Core.isFallbackVideoTitle("", vid), true);
  assert.equal(Core.isFallbackVideoTitle("   \t\n ", vid), true);
  assert.equal(Core.isFallbackVideoTitle(null, vid), true);
  assert.equal(Core.isFallbackVideoTitle(undefined, vid), true);
  assert.equal(Core.isFallbackVideoTitle("Unbekannt", vid), true);
  assert.equal(Core.isFallbackVideoTitle("  Unbekannt  ", vid), true);
  assert.equal(Core.isFallbackVideoTitle("YouTube-Video (?v=NmHhXoTckcM)", vid), true);
  assert.equal(Core.isFallbackVideoTitle("Echter Videotitel", vid), false);
  assert.equal(Core.isFallbackVideoTitle("Unbekanntes Phänomen", vid), false);
});

test("extractEmbeddedVideoMetadata is strictly isolated and never throws", () => {
  assert.deepEqual(
    Core.extractEmbeddedVideoMetadata({
      videoDetails: { title: "  Innertube\nTitel  ", author: "  Kanal\tX  " }
    }),
    { title: "Innertube Titel", channel: "Kanal X" }
  );
  assert.deepEqual(
    Core.extractEmbeddedVideoMetadata({ videoDetails: { title: "Nur Titel", author: 123 } }),
    { title: "Nur Titel", channel: "" }
  );
  assert.deepEqual(
    Core.extractEmbeddedVideoMetadata({ videoDetails: { title: "   ", author: "Nur Kanal" } }),
    { title: "", channel: "Nur Kanal" }
  );
  assert.equal(Core.extractEmbeddedVideoMetadata({ videoDetails: { title: "", author: "" } }), null);
  assert.equal(Core.extractEmbeddedVideoMetadata({}), null);
  assert.equal(Core.extractEmbeddedVideoMetadata(null), null);
  assert.equal(Core.extractEmbeddedVideoMetadata(undefined), null);
  assert.equal(Core.extractEmbeddedVideoMetadata("not-an-object"), null);

  const throwingObj = {};
  Object.defineProperty(throwingObj, "videoDetails", {
    get() { throw new Error("boom"); }
  });
  assert.equal(Core.extractEmbeddedVideoMetadata(throwingObj), null);
});

test("resolveVideoMetadata implements 3-stage resolution and overwrite protection", () => {
  const vid = "NmHhXoTckcM";

  // Stage 1: oEmbed wins; channel falls back through embedded -> existing -> ""
  assert.deepEqual(
    Core.resolveVideoMetadata({
      videoId: vid,
      oembed: { title: "oEmbed Titel", author_name: "oEmbed Kanal" },
      embedded: { title: "Innertube Titel", channel: "Innertube Kanal" },
      existing: { videoId: vid, title: "Alter Titel", channel: "Alter Kanal" }
    }),
    { title: "oEmbed Titel", channel: "oEmbed Kanal" }
  );
  assert.deepEqual(
    Core.resolveVideoMetadata({
      videoId: vid,
      oembed: { title: "oEmbed Titel", channel: "" },
      embedded: { title: "Innertube Titel", channel: "Innertube Kanal" },
      existing: { videoId: vid, title: "Alter Titel", channel: "Alter Kanal" }
    }),
    { title: "oEmbed Titel", channel: "Innertube Kanal" }
  );
  assert.deepEqual(
    Core.resolveVideoMetadata({
      videoId: vid,
      oembed: { title: "oEmbed Titel" },
      embedded: null,
      existing: { videoId: vid, title: "Alter Titel", channel: "Alter Kanal" }
    }),
    { title: "oEmbed Titel", channel: "Alter Kanal" }
  );

  // Stage 2: Innertube embedded fallback when oEmbed fails (e.g. 401 -> null)
  assert.deepEqual(
    Core.resolveVideoMetadata({
      videoId: vid,
      oembed: null,
      embedded: { title: "Innertube Titel", channel: "Innertube Kanal" },
      existing: { videoId: vid, title: "Alter Titel", channel: "Alter Kanal" }
    }),
    { title: "Innertube Titel", channel: "Innertube Kanal" }
  );
  assert.deepEqual(
    Core.resolveVideoMetadata({
      videoId: vid,
      oembed: { title: "", author_name: "oEmbed Kanal" },
      embedded: { title: "Innertube Titel", channel: "" },
      existing: null
    }),
    { title: "Innertube Titel", channel: "oEmbed Kanal" }
  );
  assert.deepEqual(
    Core.resolveVideoMetadata({
      videoId: vid,
      oembed: null,
      embedded: { title: "Innertube Titel", channel: "" },
      existing: { videoId: vid, title: "Alter Titel", channel: "Alter Kanal" }
    }),
    { title: "Innertube Titel", channel: "Alter Kanal" }
  );

  // Stage 3: Safety net when neither oEmbed nor embedded provides a title
  assert.deepEqual(
    Core.resolveVideoMetadata({ videoId: vid, oembed: null, embedded: null, existing: null }),
    { title: "YouTube-Video (?v=NmHhXoTckcM)", channel: "" }
  );
  assert.deepEqual(
    Core.resolveVideoMetadata({
      videoId: vid,
      oembed: null,
      embedded: { title: "", channel: "Nur Kanal" },
      existing: null
    }),
    { title: "YouTube-Video (?v=NmHhXoTckcM)", channel: "Nur Kanal" }
  );

  // Overwrite protection: preserve real existing title/channel against Stage 3 degradation
  assert.deepEqual(
    Core.resolveVideoMetadata({
      videoId: vid,
      oembed: null,
      embedded: null,
      existing: { videoId: vid, title: "Bekannter Titel", channel: "Bekannter Kanal" }
    }),
    { title: "Bekannter Titel", channel: "Bekannter Kanal" }
  );
  // Legacy "Unbekannt" or fallback title in existing must NOT block upgrade to clean Stage 3
  assert.deepEqual(
    Core.resolveVideoMetadata({
      videoId: vid,
      oembed: null,
      embedded: null,
      existing: { videoId: vid, title: "Unbekannt", channel: "Unbekannt" }
    }),
    { title: "YouTube-Video (?v=NmHhXoTckcM)", channel: "" }
  );
  // Existing metadata from a different videoId must be ignored
  assert.deepEqual(
    Core.resolveVideoMetadata({
      videoId: vid,
      oembed: null,
      embedded: null,
      existing: { videoId: "dQw4w9WgXcQ", title: "Fremdes Video", channel: "Fremder Kanal" }
    }),
    { title: "YouTube-Video (?v=NmHhXoTckcM)", channel: "" }
  );
});

test("metadata formatting helpers omit empty channels cleanly", () => {
  assert.equal(
    Core.formatHistoryMeta({ channel: "Kanal A", styleName: "Standard", dateText: "29.11.2026" }),
    "Kanal A · Standard · 29.11.2026"
  );
  assert.equal(
    Core.formatHistoryMeta({ channel: "", styleName: "Standard", dateText: "29.11.2026" }),
    "Standard · 29.11.2026"
  );
  assert.equal(
    Core.formatHistoryMeta({ channel: "   ", styleName: "", dateText: "29.11.2026" }),
    "29.11.2026"
  );

  assert.equal(
    Core.formatDetailMeta({ channel: "Kanal A", dateText: "29.11.2026", styleName: "Standard", model: "gpt-5.6-sol" }),
    "Kanal: Kanal A · Erstellt: 29.11.2026 · Stil: Standard · Modell: gpt-5.6-sol"
  );
  assert.equal(
    Core.formatDetailMeta({ channel: "", dateText: "29.11.2026", styleName: "Standard" }),
    "Erstellt: 29.11.2026 · Stil: Standard"
  );
  assert.equal(
    Core.formatDetailMeta({ channel: "  ", dateText: "29.11.2026", styleName: "Standard", model: "" }),
    "Erstellt: 29.11.2026 · Stil: Standard"
  );

  assert.equal(
    Core.formatBriefingExportText({
      videoId: "NmHhXoTckcM",
      title: "Mein Video",
      channel: "Mein Kanal",
      markdown: "# Inhalt"
    }),
    "Titel: Mein Video\nKanal: Mein Kanal\nURL: https://www.youtube.com/watch?v=NmHhXoTckcM\n\n# Inhalt"
  );
  assert.equal(
    Core.formatBriefingExportText({
      videoId: "NmHhXoTckcM",
      title: "Mein Video",
      channel: "",
      markdown: "# Inhalt"
    }),
    "Titel: Mein Video\nURL: https://www.youtube.com/watch?v=NmHhXoTckcM\n\n# Inhalt"
  );
  assert.equal(
    Core.formatBriefingExportText({
      videoId: "NmHhXoTckcM",
      title: "   ",
      channel: "   ",
      markdown: "# Inhalt"
    }),
    "Titel: YouTube-Video (?v=NmHhXoTckcM)\nURL: https://www.youtube.com/watch?v=NmHhXoTckcM\n\n# Inhalt"
  );
});

test("lmaa.js handles oEmbed 401 with Innertube fallback, overwrite protection and empty-channel rendering", async () => {
  const vm = require("node:vm");
  const Data = require("./lmaa-data.js");

  class FakeElement {
    constructor(tagName = "div", id = "") {
      this.tagName = tagName.toUpperCase();
      this.id = id;
      this.value = "";
      this.textContent = "";
      this.innerHTML = "";
      this.hidden = false;
      this.disabled = false;
      this.style = {};
      this.dataset = {};
      this.attributes = {};
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
      this._classes = new Set();
      this.classList = {
        add: (...names) => names.forEach(n => this._classes.add(n)),
        remove: (...names) => names.forEach(n => this._classes.delete(n)),
        contains: name => this._classes.has(name)
      };
    }
    set className(value) {
      this._classes = new Set(String(value || "").split(/\s+/).filter(Boolean));
    }
    get className() {
      return Array.from(this._classes).join(" ");
    }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name] ?? null; }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    dispatchEvent(type, extra = {}) {
      let stopped = false;
      const event = {
        type,
        target: this,
        preventDefault() {},
        stopPropagation() { stopped = true; },
        ...extra
      };
      let node = this;
      while (node) {
        for (const fn of node._listeners.get(type) || []) fn(event);
        if (stopped) break;
        node = node.parentNode;
      }
    }
    append(...nodes) {
      for (const child of nodes) {
        child.parentNode = this;
        this.children.push(child);
      }
    }
    replaceChildren(...nodes) {
      this.children.forEach(c => { c.parentNode = null; });
      this.children = [];
      this.append(...nodes);
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }
    querySelectorAll() { return []; }
    focus() {}
    click() { this.dispatchEvent("click"); }
  }

  class FakeDOMParser {
    parseFromString(xml) {
      const texts = [];
      const regex = /<text\s+start="([^"]+)"[^>]*>([^<]*)<\/text>/g;
      let match;
      while ((match = regex.exec(xml)) !== null) {
        const start = match[1];
        const content = match[2];
        texts.push({
          getAttribute: name => name === "start" ? start : null,
          textContent: content
        });
      }
      return {
        getElementsByTagName: tag => tag === "text" ? texts : []
      };
    }
  }

  const elements = new Map();
  const getEl = id => {
    if (!elements.has(id)) elements.set(id, new FakeElement("div", id));
    return elements.get(id);
  };
  for (const id of [
    "view-home", "view-detail", "ytUrl", "activeStyleLabel", "analyzeBtn", "focusedBtn",
    "cancelAnalysisBtn", "focusPanel", "focusInput", "focusSubmit", "focusCancel",
    "recoveryActions", "statusLog", "historySearch", "historyList", "backBtn",
    "detailTitle", "detailMeta", "detailContent", "copyBtn", "shareBtn", "regenerateBtn",
    "deleteBtn", "chatMessages", "chatForm", "chatInput", "chatSend", "chatRetry",
    "chatStatus", "manageBtn", "manageOverlay", "manageClose", "cfgOpenai",
    "deleteOpenaiKey", "cfgModel", "cfgStyleSelect", "btnNewStyle", "btnDeleteStyle",
    "cfgStyleName", "cfgStyleLanguage", "cfgStylePrompt", "cfgRapidapiMode",
    "cfgRapidapiKey", "deleteRapidapiKey", "rapidapiUsage", "cfgRapidapiEndpoint",
    "cfgRapidapiMethod", "cfgRapidapiHeaders", "cfgRapidapiBody", "cfgRapidapiTimeout",
    "cfgRapidapiLimit", "cfgRapidapiCodes", "cfgCurl", "importCurl", "rapidapiDefaults",
    "cfgSave", "exportHistory", "importHistory", "transferStatus", "wipeBtn",
    "duplicateOverlay", "duplicateOpenLink", "duplicateCancelBtn", "duplicateNewBtn",
    "toastContainer"
  ]) getEl(id);
  getEl("focusPanel").hidden = true;
  getEl("cancelAnalysisBtn").hidden = true;
  getEl("manageOverlay").className = "overlay";
  getEl("duplicateOverlay").className = "overlay";
  getEl("view-detail").style.display = "none";

  const storage = {
    lmaa_settings: {
      openaiKey: "synthetic-key",
      model: "gpt-5.6-sol",
      activeStyleId: "std",
      styles: [{ id: "std", name: "Standard", prompt: "Standard", isBuiltIn: true }],
      rapidapiMode: "off",
      rapidapiKey: "synthetic-rapid",
      rapidapiEndpoint: Core.DEFAULT_RAPIDAPI_ENDPOINT,
      rapidapiMethod: "GET",
      rapidapiHeaders:
        "X-RapidAPI-Host: youtube-transcripts.p.rapidapi.com\n" +
        "X-RapidAPI-Key: {{rapidapi_key}}\nAccept: application/json",
      rapidapiBody: "",
      rapidapiTimeoutMs: 30000,
      rapidapiMaxBytes: 2000000,
      rapidapiSuccessCodes: [200],
      rapidapiUsage: { month: "2026-11", attempts: 0, successes: 0 }
    },
    lmaa_briefings: []
  };
  let copiedText = "";
  let uuidCounter = 0;

  const sandbox = {
    LmaaCore: Core,
    LmaaData: Data,
    DOMParser: FakeDOMParser,
    console,
    setTimeout,
    clearTimeout,
    URL,
    Blob,
    TextDecoder,
    AbortSignal,
    structuredClone,
    crypto: { randomUUID: () => "meta-uuid-" + (++uuidCounter) },
    alert: () => {},
    confirm: () => true,
    location: { href: "chrome-extension://test/lmaa.html", reload() {} },
    history: { pushState() {}, replaceState() {}, back() {} },
    addEventListener() {},
    getComputedStyle: el => ({ display: el.classList.contains("on") ? "flex" : "none" }),
    document: {
      getElementById: getEl,
      createElement: tag => new FakeElement(tag),
      querySelectorAll: selector => selector === ".overlay"
        ? [getEl("manageOverlay"), getEl("duplicateOverlay")]
        : []
    },
    navigator: {
      locks: {
        request: async (_name, fn) => fn(),
        query: async () => ({ held: [] })
      },
      clipboard: {
        readText: async () => "",
        writeText: async text => { copiedText = text; }
      }
    },
    chrome: {
      storage: {
        local: {
          get: async keys => {
            if (keys === null || keys === undefined) return structuredClone(storage);
            const list = Array.isArray(keys) ? keys : [keys];
            const out = {};
            for (const key of list) if (key in storage) out[key] = structuredClone(storage[key]);
            return out;
          },
          set: async obj => {
            for (const [k, v] of Object.entries(obj)) storage[k] = structuredClone(v);
          },
          remove: async key => { delete storage[key]; },
          clear: cb => { cb && cb(); }
        },
        onChanged: { addListener: () => {} }
      }
    },
    fetch: async url => {
      const s = String(url);
      if (s.includes("/oembed")) {
        return {
          ok: false,
          status: 401,
          json: async () => ({ error: "Unauthorized" })
        };
      }
      if (s.includes("youtube.com/watch?v=")) {
        return {
          ok: true,
          status: 200,
          text: async () => '<script>ytcfg.set({"INNERTUBE_API_KEY":"synthetic_key_401"});</script>'
        };
      }
      if (s.includes("/youtubei/v1/player")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            playabilityStatus: { status: "OK" },
            videoDetails: {
              title: "Innertube\n\t<b>Titel</b>",
              author: "Innertube Kanal"
            },
            captions: {
              playerCaptionsTracklistRenderer: {
                captionTracks: [
                  { languageCode: "de", baseUrl: "https://www.youtube.com/api/timedtext?v=NmHhXoTckcM&lang=de" }
                ]
              }
            }
          })
        };
      }
      if (s.includes("/api/timedtext")) {
        const xml = Buffer.from('<transcript><text start="1.2">Hallo Welt</text></transcript>', "utf8");
        return {
          ok: true,
          status: 200,
          arrayBuffer: async () => xml.buffer.slice(xml.byteOffset, xml.byteOffset + xml.byteLength)
        };
      }
      if (s.includes("rapidapi.com")) {
        const bytes = Buffer.from('{"transcript":"[00:00:01] Rapid Text"}', "utf8");
        return {
          ok: true,
          status: 200,
          headers: { get: () => "application/json" },
          arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
        };
      }
      if (s.includes("api.openai.com/v1/responses")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            output: [{ type: "message", content: [{ type: "output_text", text: "# Synthetisches Briefing" }] }]
          })
        };
      }
      throw new Error("Unexpected fetch: " + s);
    }
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(__dirname + "/lmaa.js", "utf8"), ctx, { filename: "lmaa.js" });
  await new Promise(resolve => setTimeout(resolve, 20));

  // 1. oEmbed 401 -> Innertube playerResponse fallback supplies sanitized title & channel
  await vm.runInContext('analyze("https://youtu.be/NmHhXoTckcM", "", false)', ctx);
  assert.equal(storage.lmaa_briefings.length, 1);
  const innertubeBriefing = storage.lmaa_briefings[0];
  assert.equal(innertubeBriefing.title, "Innertube <b>Titel</b>");
  assert.equal(innertubeBriefing.channel, "Innertube Kanal");
  assert.equal("embeddedMetadata" in innertubeBriefing.transcript, false);
  // Detail title/meta must never inject untrusted metadata via innerHTML
  assert.equal(getEl("detailTitle").textContent, "Innertube <b>Titel</b>");
  assert.equal(getEl("detailTitle").innerHTML, "");
  assert.equal(getEl("detailMeta").innerHTML, "");
  assert.ok(getEl("detailMeta").children.map(c => c.textContent).join("").includes("Kanal: Innertube Kanal"));

  // 2. oEmbed 401 + RapidAPI (no embeddedMetadata) -> fallback title & channel: ""
  vm.runInContext('showHome(); SET.rapidapiMode = "primary";', ctx);
  await vm.runInContext('analyze("https://youtu.be/abcdefghijk", "", false)', ctx);
  const emptyChannelBriefing = storage.lmaa_briefings.find(b => b.videoId === "abcdefghijk");
  assert.equal(emptyChannelBriefing.title, "YouTube-Video (?v=abcdefghijk)");
  assert.equal(emptyChannelBriefing.channel, "");
  assert.doesNotThrow(() => Data.exportArchive(storage.lmaa_briefings, storage.lmaa_settings.styles));

  // History card must not start with " · " and must use textContent (no innerHTML)
  assert.equal(getEl("historyList").innerHTML, "");
  const historyItems = getEl("historyList").children;
  const emptyCard = historyItems.find(item => item.children[0].children[0].textContent === "YouTube-Video (?v=abcdefghijk)");
  assert.ok(emptyCard);
  const historyMetaText = emptyCard.children[0].children[1].textContent;
  assert.equal(historyMetaText.startsWith(" · "), false);
  assert.equal(historyMetaText.includes(" ·  · "), false);

  // Detail meta must omit "Kanal:" completely when channel === ""
  const detailMetaText = getEl("detailMeta").children.map(c => c.textContent).join("");
  assert.equal(detailMetaText.includes("Kanal:"), false);
  assert.equal(detailMetaText.includes("Kanal:  ·"), false);
  assert.ok(detailMetaText.includes("Erstellt:"));

  // Copy text must omit "Kanal:" line completely
  getEl("copyBtn").click();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(copiedText.includes("Kanal:"), false);
  assert.match(copiedText, /^Titel: YouTube-Video \(\?v=abcdefghijk\)\nURL: https:\/\/www\.youtube\.com\/watch\?v=abcdefghijk\n\n# Synthetisches Briefing$/);

  // 3. Re-analyzing NmHhXoTckcM under oEmbed 401 + RapidAPI preserves existing real title & channel
  vm.runInContext("showHome()", ctx);
  await vm.runInContext('analyze("https://youtu.be/NmHhXoTckcM", "", false)', ctx);
  const protectedBriefing = storage.lmaa_briefings.filter(b => b.videoId === "NmHhXoTckcM").at(-1);
  assert.equal(protectedBriefing.title, "Innertube <b>Titel</b>");
  assert.equal(protectedBriefing.channel, "Innertube Kanal");
});

test("validateMetadataEdit validates and sanitizes title, channel and unknown fields", () => {
  assert.deepEqual(
    Core.validateMetadataEdit("title", "  Neuer\r\n\tTitel\u0007  "),
    { valid: true, value: "Neuer Titel" }
  );
  assert.equal(Core.validateMetadataEdit("title", "A".repeat(350)).value.length, 300);
  assert.equal(Core.validateMetadataEdit("title", "A".repeat(299) + "😃Z").value, "A".repeat(299));
  for (const blank of ["", "   \n\t ", "\u0000\u0007", null, undefined, 123]) {
    assert.deepEqual(Core.validateMetadataEdit("title", blank), { valid: false, value: "" });
  }

  assert.deepEqual(
    Core.validateMetadataEdit("channel", "  Mein\u0000\nKanal  "),
    { valid: true, value: "Mein Kanal" }
  );
  assert.equal(Core.validateMetadataEdit("channel", "B".repeat(250)).value.length, 200);
  assert.equal(Core.validateMetadataEdit("channel", "B".repeat(199) + "😃Z").value, "B".repeat(199));
  for (const empty of ["", "   \t\n ", "\u0000", null, undefined]) {
    assert.deepEqual(Core.validateMetadataEdit("channel", empty), { valid: true, value: "" });
  }

  for (const unknown of ["markdown", "videoId", "", null, undefined]) {
    assert.deepEqual(Core.validateMetadataEdit(unknown, "Text"), { valid: false, value: "" });
  }
});

test("applyVideoMetadataUpdate updates all briefings for videoId immutably and rejects blank titles", () => {
  const original = [
    { id: "b1", videoId: "NmHhXoTckcM", title: "Alt", channel: "Alter Kanal", ts: 100 },
    { id: "b2", videoId: "dQw4w9WgXcQ", title: "Anderes", channel: "Anderer Kanal", ts: 200 },
    { id: "b3", videoId: "NmHhXoTckcM", title: "Alt 2", channel: "Alter Kanal", ts: 300 }
  ];
  const snapshot = structuredClone(original);

  // Update title across all matching briefings
  const titleUpdated = Core.applyVideoMetadataUpdate(original, "NmHhXoTckcM", {
    title: "  Neu\n\tTitel  "
  });
  assert.equal(titleUpdated.updatedCount, 2);
  assert.notEqual(titleUpdated.briefings, original);
  assert.notEqual(titleUpdated.briefings[0], original[0]);
  assert.notEqual(titleUpdated.briefings[1], original[1]);
  assert.notEqual(titleUpdated.briefings[2], original[2]);
  assert.equal(titleUpdated.briefings[0].title, "Neu Titel");
  assert.equal(titleUpdated.briefings[0].channel, "Alter Kanal");
  assert.equal(titleUpdated.briefings[1].title, "Anderes");
  assert.equal(titleUpdated.briefings[2].title, "Neu Titel");
  assert.equal(titleUpdated.briefings[2].channel, "Alter Kanal");
  assert.deepEqual(original, snapshot);

  // Clear channel across all matching briefings (empty channel is allowed)
  const channelCleared = Core.applyVideoMetadataUpdate(titleUpdated.briefings, "NmHhXoTckcM", {
    channel: "   \n "
  });
  assert.equal(channelCleared.updatedCount, 2);
  assert.equal(channelCleared.briefings[0].title, "Neu Titel");
  assert.equal(channelCleared.briefings[0].channel, "");
  assert.equal(channelCleared.briefings[1].channel, "Anderer Kanal");
  assert.equal(channelCleared.briefings[2].channel, "");

  // Reject blank title without overwriting anything (even if channel is also passed)
  const rejectedTitleOnly = Core.applyVideoMetadataUpdate(original, "NmHhXoTckcM", { title: "   \t" });
  assert.equal(rejectedTitleOnly.updatedCount, 0);
  assert.deepEqual(rejectedTitleOnly.briefings, snapshot);

  const rejectedMixed = Core.applyVideoMetadataUpdate(original, "NmHhXoTckcM", {
    title: "\u0007  ",
    channel: "Sollte nicht gesetzt werden"
  });
  assert.equal(rejectedMixed.updatedCount, 0);
  assert.deepEqual(rejectedMixed.briefings, snapshot);

  // Combined sanitized patch with length limits
  const bothUpdated = Core.applyVideoMetadataUpdate(original, "NmHhXoTckcM", {
    title: "T".repeat(320),
    channel: "C".repeat(220)
  });
  assert.equal(bothUpdated.updatedCount, 2);
  assert.equal(bothUpdated.briefings[0].title.length, 300);
  assert.equal(bothUpdated.briefings[0].channel.length, 200);
  assert.equal(bothUpdated.briefings[2].title.length, 300);
  assert.equal(bothUpdated.briefings[2].channel.length, 200);

  // Unknown videoId updates nothing
  const noMatch = Core.applyVideoMetadataUpdate(original, "abcdefghijk", { title: "Neu" });
  assert.equal(noMatch.updatedCount, 0);
  assert.deepEqual(noMatch.briefings, snapshot);
});

test("UI defines edit metadata modal overlay and clickable detail title semantics", () => {
  const html = fs.readFileSync(__dirname + "/lmaa.html", "utf8");
  assert.match(html, /id="editMetaOverlay"[^>]*class="overlay"[^>]*hidden/);
  assert.match(html, /id="editMetaInput"/);
  assert.match(html, /id="editMetaCancelBtn"/);
  assert.match(html, /id="editMetaSaveBtn"/);
  assert.match(html, /id="detailTitle"[^>]*role="button"[^>]*tabindex="0"[^>]*title="Titel bearbeiten"/);

  const source = fs.readFileSync(__dirname + "/lmaa.js", "utf8");
  assert.match(source, /CORE\.validateMetadataEdit\s*\(/);
  assert.match(source, /CORE\.applyVideoMetadataUpdate\s*\(/);
});

test("lmaa.js edits title and channel via modal, syncs across video briefings and tabs, and blocks auto-open while open", async () => {
  const vm = require("node:vm");
  const Data = require("./lmaa-data.js");

  class FakeElement {
    constructor(tagName = "div", id = "") {
      this.tagName = tagName.toUpperCase();
      this.id = id;
      this.value = "";
      this.textContent = "";
      this.innerHTML = "";
      this.hidden = false;
      this.disabled = false;
      this.title = "";
      this.maxLength = -1;
      this.style = {};
      this.dataset = {};
      this.attributes = {};
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
      this._classes = new Set();
      this.classList = {
        add: (...names) => names.forEach(n => this._classes.add(n)),
        remove: (...names) => names.forEach(n => this._classes.delete(n)),
        contains: name => this._classes.has(name)
      };
    }
    set className(value) {
      this._classes = new Set(String(value || "").split(/\s+/).filter(Boolean));
    }
    get className() {
      return Array.from(this._classes).join(" ");
    }
    setAttribute(name, value) {
      this.attributes[name] = String(value);
      if (name === "title") this.title = String(value);
      if (name === "maxlength") this.maxLength = Number(value);
    }
    getAttribute(name) { return this.attributes[name] ?? null; }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    dispatchEvent(type, extra = {}) {
      let stopped = false;
      const event = {
        type,
        target: this,
        preventDefault() {},
        stopPropagation() { stopped = true; },
        ...extra
      };
      let node = this;
      while (node) {
        for (const fn of node._listeners.get(type) || []) fn(event);
        if (stopped) break;
        node = node.parentNode;
      }
    }
    append(...nodes) {
      for (const child of nodes) {
        child.parentNode = this;
        this.children.push(child);
      }
    }
    replaceChildren(...nodes) {
      this.children.forEach(c => { c.parentNode = null; });
      this.children = [];
      this.append(...nodes);
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }
    querySelectorAll() { return []; }
    focus() {}
    select() {}
    click() { this.dispatchEvent("click"); }
  }

  const elements = new Map();
  const getEl = id => {
    if (!elements.has(id)) elements.set(id, new FakeElement("div", id));
    return elements.get(id);
  };
  for (const id of [
    "view-home", "view-detail", "ytUrl", "activeStyleLabel", "analyzeBtn", "focusedBtn",
    "cancelAnalysisBtn", "focusPanel", "focusInput", "focusSubmit", "focusCancel",
    "recoveryActions", "statusLog", "historySearch", "historyList", "backBtn",
    "detailTitle", "detailMeta", "detailContent", "copyBtn", "shareBtn", "regenerateBtn",
    "deleteBtn", "chatMessages", "chatForm", "chatInput", "chatSend", "chatRetry",
    "chatStatus", "manageBtn", "manageOverlay", "manageClose", "cfgOpenai",
    "deleteOpenaiKey", "cfgModel", "cfgStyleSelect", "btnNewStyle", "btnDeleteStyle",
    "cfgStyleName", "cfgStyleLanguage", "cfgStylePrompt", "cfgRapidapiMode",
    "cfgRapidapiKey", "deleteRapidapiKey", "rapidapiUsage", "cfgRapidapiEndpoint",
    "cfgRapidapiMethod", "cfgRapidapiHeaders", "cfgRapidapiBody", "cfgRapidapiTimeout",
    "cfgRapidapiLimit", "cfgRapidapiCodes", "cfgCurl", "importCurl", "rapidapiDefaults",
    "cfgSave", "exportHistory", "importHistory", "transferStatus", "wipeBtn",
    "duplicateOverlay", "duplicateOpenLink", "duplicateCancelBtn", "duplicateNewBtn",
    "editMetaOverlay", "editMetaHeading", "editMetaLabel", "editMetaInput",
    "editMetaCancelBtn", "editMetaSaveBtn", "toastContainer"
  ]) getEl(id);
  getEl("focusPanel").hidden = true;
  getEl("cancelAnalysisBtn").hidden = true;
  getEl("manageOverlay").className = "overlay";
  getEl("duplicateOverlay").className = "overlay";
  getEl("editMetaOverlay").className = "overlay";
  getEl("editMetaOverlay").hidden = true;
  getEl("view-detail").style.display = "none";

  const storage = {
    lmaa_settings: {
      openaiKey: "synthetic-key",
      model: "gpt-5.6-sol",
      activeStyleId: "std",
      styles: [{ id: "std", name: "Standard", prompt: "Standard", isBuiltIn: true }],
      rapidapiMode: "primary",
      rapidapiKey: "synthetic-rapid",
      rapidapiEndpoint: Core.DEFAULT_RAPIDAPI_ENDPOINT,
      rapidapiMethod: "GET",
      rapidapiHeaders:
        "X-RapidAPI-Host: youtube-transcripts.p.rapidapi.com\n" +
        "X-RapidAPI-Key: {{rapidapi_key}}\nAccept: application/json",
      rapidapiBody: "",
      rapidapiTimeoutMs: 30000,
      rapidapiMaxBytes: 2000000,
      rapidapiSuccessCodes: [200],
      rapidapiUsage: { month: "2026-11", attempts: 0, successes: 0 }
    },
    lmaa_briefings: [
      {
        id: "b-v1-a",
        videoId: "NmHhXoTckcM",
        title: "Ursprünglicher Titel",
        channel: "",
        markdown: "# Briefing A",
        ts: 1000,
        model: "gpt-5.6-sol",
        styleName: "Standard",
        transcript: { content: "[00:00:01] Text", label: "TRANSKRIPT" },
        messages: []
      },
      {
        id: "b-v1-b",
        videoId: "NmHhXoTckcM",
        title: "Ursprünglicher Titel",
        channel: "",
        markdown: "# Briefing B",
        ts: 2000,
        model: "gpt-5.6-sol",
        styleName: "Kurz",
        transcript: { content: "[00:00:01] Text", label: "TRANSKRIPT" },
        messages: []
      },
      {
        id: "b-v2",
        videoId: "dQw4w9WgXcQ",
        title: "Anderes Video",
        channel: "Anderer Kanal",
        markdown: "# Video 2",
        ts: 1500,
        model: "gpt-5.6-sol",
        styleName: "Standard",
        transcript: { content: "[00:00:01] Text 2", label: "TRANSKRIPT" },
        messages: []
      }
    ]
  };
  const storageListeners = [];
  const windowListeners = new Map();
  let copiedText = "";
  let uuidCounter = 0;
  const lockCalls = [];

  const sandbox = {
    LmaaCore: Core,
    LmaaData: Data,
    console,
    setTimeout,
    clearTimeout,
    URL,
    Blob,
    TextDecoder,
    AbortSignal,
    structuredClone,
    crypto: { randomUUID: () => "edit-uuid-" + (++uuidCounter) },
    alert: () => {},
    confirm: () => true,
    location: { href: "chrome-extension://test/lmaa.html", reload() {} },
    history: { pushState() {}, replaceState() {}, back() {} },
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    getComputedStyle: el => ({ display: !el.hidden && el.classList.contains("on") ? "flex" : "none" }),
    document: {
      getElementById: getEl,
      createElement: tag => new FakeElement(tag),
      querySelectorAll: selector => selector === ".overlay"
        ? [getEl("manageOverlay"), getEl("duplicateOverlay"), getEl("editMetaOverlay")]
        : []
    },
    navigator: {
      locks: {
        request: async (name, fn) => {
          lockCalls.push(name);
          return fn();
        },
        query: async () => ({ held: [] })
      },
      clipboard: {
        readText: async () => "",
        writeText: async text => { copiedText = text; }
      }
    },
    chrome: {
      storage: {
        local: {
          get: async keys => {
            if (keys === null || keys === undefined) return structuredClone(storage);
            const list = Array.isArray(keys) ? keys : [keys];
            const out = {};
            for (const key of list) if (key in storage) out[key] = structuredClone(storage[key]);
            return out;
          },
          set: async obj => {
            const changes = {};
            for (const [k, v] of Object.entries(obj)) {
              changes[k] = { oldValue: structuredClone(storage[k]), newValue: structuredClone(v) };
              storage[k] = structuredClone(v);
            }
            for (const fn of storageListeners) fn(changes, "local");
          },
          remove: async key => { delete storage[key]; },
          clear: cb => { cb && cb(); }
        },
        onChanged: { addListener: fn => storageListeners.push(fn) }
      }
    },
    fetch: async url => {
      const s = String(url);
      if (s.includes("/oembed")) {
        return { ok: true, status: 200, json: async () => ({ title: "Hintergrund Video", author_name: "Hintergrund Kanal" }) };
      }
      if (s.includes("rapidapi.com")) {
        const bytes = Buffer.from('{"transcript":"[00:00:01] Hallo"}', "utf8");
        return {
          ok: true,
          status: 200,
          headers: { get: () => "application/json" },
          arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
        };
      }
      if (s.includes("api.openai.com/v1/responses")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            output: [{ type: "message", content: [{ type: "output_text", text: "# Hintergrund Briefing" }] }]
          })
        };
      }
      throw new Error("Unexpected fetch: " + s);
    }
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(__dirname + "/lmaa.js", "utf8"), ctx, { filename: "lmaa.js" });
  await new Promise(resolve => setTimeout(resolve, 20));

  // 1. Open Detail for b-v1-a and type an active chat draft
  vm.runInContext('openBriefing("b-v1-a")', ctx);
  const chatInput = getEl("chatInput");
  chatInput.value = "Mein aktiver Chat-Entwurf";
  chatInput.dispatchEvent("input");

  // Click #detailTitle -> opens edit modal for title
  const detailTitle = getEl("detailTitle");
  const editOverlay = getEl("editMetaOverlay");
  const editInput = getEl("editMetaInput");
  const editSaveBtn = getEl("editMetaSaveBtn");
  const editCancelBtn = getEl("editMetaCancelBtn");

  detailTitle.click();
  assert.equal(editOverlay.hidden, false);
  assert.equal(editOverlay.classList.contains("on"), true);
  assert.equal(getEl("editMetaHeading").textContent, "Titel bearbeiten");
  assert.equal(editInput.value, "Ursprünglicher Titel");
  assert.equal(editInput.maxLength, 300);
  assert.equal(editSaveBtn.disabled, false);

  // Blank title disables OK button and blocks Enter save
  editInput.value = "   \t  ";
  editInput.dispatchEvent("input");
  assert.equal(editSaveBtn.disabled, true);
  editInput.dispatchEvent("keydown", { key: "Enter" });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(editOverlay.hidden, false);
  assert.equal(storage.lmaa_briefings.find(b => b.id === "b-v1-a").title, "Ursprünglicher Titel");

  // Valid sanitized title enables OK and persists across all briefings of same videoId
  editInput.value = "  <b>Neuer\nTitel</b>  ";
  editInput.dispatchEvent("input");
  assert.equal(editSaveBtn.disabled, false);
  editSaveBtn.click();
  await new Promise(resolve => setTimeout(resolve, 20));

  assert.equal(editOverlay.hidden, true);
  assert.equal(editOverlay.classList.contains("on"), false);
  assert.ok(lockCalls.includes("lmaa-history"));
  assert.equal(storage.lmaa_briefings.find(b => b.id === "b-v1-a").title, "<b>Neuer Titel</b>");
  assert.equal(storage.lmaa_briefings.find(b => b.id === "b-v1-b").title, "<b>Neuer Titel</b>");
  assert.equal(storage.lmaa_briefings.find(b => b.id === "b-v2").title, "Anderes Video");
  assert.equal(detailTitle.textContent, "<b>Neuer Titel</b>");
  assert.equal(detailTitle.innerHTML, "");
  assert.equal(chatInput.value, "Mein aktiver Chat-Entwurf");

  // History list and Copy export reflect updated title immediately
  const historyTitles = getEl("historyList").children.map(item => item.children[0].children[0].textContent);
  assert.equal(historyTitles.filter(t => t === "<b>Neuer Titel</b>").length, 2);
  getEl("copyBtn").click();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.match(copiedText, /^Titel: <b>Neuer Titel<\/b>\nURL: https:\/\/www\.youtube\.com\/watch\?v=NmHhXoTckcM/);

  // 2. Empty channel shows clickable "Kanal hinzufügen" placeholder in #detailMeta
  const findChannelSlot = () => getEl("detailMeta").children.find(c => c.dataset.editField === "channel");
  let channelSlot = findChannelSlot();
  assert.ok(channelSlot);
  assert.equal(channelSlot.textContent, "Kanal hinzufügen");
  assert.equal(channelSlot.getAttribute("role"), "button");
  assert.equal(channelSlot.getAttribute("tabindex"), "0");
  assert.equal(channelSlot.getAttribute("title"), "Kanal hinzufügen");
  assert.equal(getEl("detailMeta").innerHTML, "");
  const metaTextBeforeChannel = getEl("detailMeta").children.map(c => c.textContent).join("");
  assert.ok(metaTextBeforeChannel.includes("YouTube-Link · Kanal hinzufügen · Erstellt:"));
  assert.equal(metaTextBeforeChannel.includes("Kanal:"), false);

  // Open channel modal via keyboard Enter, set channel and save with Enter
  channelSlot.dispatchEvent("keydown", { key: "Enter" });
  assert.equal(editOverlay.hidden, false);
  assert.equal(getEl("editMetaHeading").textContent, "Kanal bearbeiten");
  assert.equal(editInput.value, "");
  assert.equal(editInput.maxLength, 200);
  assert.equal(editSaveBtn.disabled, false);

  editInput.value = "  Neuer <i>Kanal</i>  ";
  editInput.dispatchEvent("input");
  editInput.dispatchEvent("keydown", { key: "Enter" });
  await new Promise(resolve => setTimeout(resolve, 20));

  assert.equal(editOverlay.hidden, true);
  assert.equal(storage.lmaa_briefings.find(b => b.id === "b-v1-a").channel, "Neuer <i>Kanal</i>");
  assert.equal(storage.lmaa_briefings.find(b => b.id === "b-v1-b").channel, "Neuer <i>Kanal</i>");
  assert.equal(storage.lmaa_briefings.find(b => b.id === "b-v2").channel, "Anderer Kanal");
  channelSlot = findChannelSlot();
  assert.equal(channelSlot.textContent, "Kanal: Neuer <i>Kanal</i>");
  assert.equal(channelSlot.innerHTML, "");
  assert.equal(channelSlot.getAttribute("title"), "Kanal bearbeiten");
  assert.equal(chatInput.value, "Mein aktiver Chat-Entwurf");

  // Clear channel back to "" -> placeholder returns & export omits "Kanal:" line
  channelSlot.click();
  assert.equal(editInput.value, "Neuer <i>Kanal</i>");
  editInput.value = "   ";
  editInput.dispatchEvent("input");
  assert.equal(editSaveBtn.disabled, false);
  editSaveBtn.click();
  await new Promise(resolve => setTimeout(resolve, 20));

  assert.equal(storage.lmaa_briefings.find(b => b.id === "b-v1-a").channel, "");
  assert.equal(storage.lmaa_briefings.find(b => b.id === "b-v1-b").channel, "");
  channelSlot = findChannelSlot();
  assert.equal(channelSlot.textContent, "Kanal hinzufügen");
  getEl("copyBtn").click();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(copiedText.includes("Kanal:"), false);

  // Escape & backdrop click close modal cleanly without saving
  detailTitle.click();
  editInput.value = "Abgebrochener Titel";
  for (const fn of windowListeners.get("keydown") || []) fn({ key: "Escape", preventDefault() {} });
  assert.equal(editOverlay.hidden, true);
  assert.equal(detailTitle.textContent, "<b>Neuer Titel</b>");

  detailTitle.click();
  editOverlay.click();
  assert.equal(editOverlay.hidden, true);
  detailTitle.click();
  editCancelBtn.click();
  assert.equal(editOverlay.hidden, true);

  // 3. External storage.onChanged (other tab edit) updates open detail header & history without clearing #chatInput
  const externalUpdated = Core.applyVideoMetadataUpdate(storage.lmaa_briefings, "NmHhXoTckcM", {
    title: "Tab-2 Titel",
    channel: "Tab-2 Kanal"
  }).briefings;
  await sandbox.chrome.storage.local.set({ lmaa_briefings: externalUpdated });
  assert.equal(detailTitle.textContent, "Tab-2 Titel");
  assert.equal(findChannelSlot().textContent, "Kanal: Tab-2 Kanal");
  assert.equal(chatInput.value, "Mein aktiver Chat-Entwurf");

  // 4. Open #editMetaOverlay blocks auto-open on briefing completion (hasOpenModal() === true -> toast)
  vm.runInContext("showHome()", ctx);
  assert.equal(vm.runInContext("currentBriefing", ctx), null);
  // Open editMetaOverlay (simulating open modal guard) and verify hasOpenModal() === true
  editOverlay.hidden = false;
  editOverlay.classList.add("on");
  assert.equal(vm.runInContext("hasOpenModal()", ctx), true);
  await vm.runInContext('analyze("https://youtu.be/abcdefghijk", "", false)', ctx);
  assert.equal(vm.runInContext("currentBriefing", ctx), null);
  assert.equal(getEl("toastContainer").children.length, 1);
  assert.equal(getEl("toastContainer").children[0].children[0].children[1].textContent, "Hintergrund Video");
});

test("formatShortVideoUrl returns ?v=<videoId> only for valid 11-char YouTube IDs", () => {
  assert.equal(Core.formatShortVideoUrl("NmHhXoTckcM"), "?v=NmHhXoTckcM");
  assert.equal(Core.formatShortVideoUrl("aB09_-xYz12"), "?v=aB09_-xYz12");
  for (const invalid of ["", "   ", "short", "tooLong12345", "NmHhXoTckc!", " NmHhXoTckcM", null, undefined, 12345678901, {}]) {
    assert.equal(Core.formatShortVideoUrl(invalid), "");
  }
});

test("matchesHistoryQuery matches title, channel, videoId and ?v=<videoId> case-insensitively", () => {
  const briefing = {
    id: "b1",
    videoId: "NmHhXoTckcM",
    title: "Quantencomputer einfach erklärt",
    channel: "Wissen Kompakt"
  };
  assert.equal(Core.matchesHistoryQuery(briefing, ""), true);
  assert.equal(Core.matchesHistoryQuery(briefing, "   \t\n "), true);
  assert.equal(Core.matchesHistoryQuery(briefing, null), true);
  assert.equal(Core.matchesHistoryQuery(briefing, undefined), true);
  assert.equal(Core.matchesHistoryQuery(briefing, "QUANTEN"), true);
  assert.equal(Core.matchesHistoryQuery(briefing, "kompakt"), true);
  assert.equal(Core.matchesHistoryQuery(briefing, "nmhhxotckcm"), true);
  assert.equal(Core.matchesHistoryQuery(briefing, "TCKCM"), true);
  assert.equal(Core.matchesHistoryQuery(briefing, "?v=NmHhXoTckcM"), true);
  assert.equal(Core.matchesHistoryQuery(briefing, "?V=nmhh"), true);
  assert.equal(Core.matchesHistoryQuery(briefing, "nicht-vorhanden"), false);
  assert.equal(Core.matchesHistoryQuery({ title: "", channel: "", videoId: "dQw4w9WgXcQ" }, "?v=dqw4w9wgxcq"), true);
  assert.equal(Core.matchesHistoryQuery(null, "test"), false);
  assert.equal(Core.matchesHistoryQuery(undefined, ""), false);
});

test("formatHistoryMeta and formatDetailMeta integrate optional short video URL cleanly", () => {
  assert.equal(
    Core.formatHistoryMeta({
      channel: "Kanal A",
      videoId: "NmHhXoTckcM",
      styleName: "Standard",
      dateText: "29.11.2026"
    }),
    "Kanal A · ?v=NmHhXoTckcM · Standard · 29.11.2026"
  );
  assert.equal(
    Core.formatHistoryMeta({
      channel: "",
      videoId: "NmHhXoTckcM",
      styleName: "Standard",
      dateText: "29.11.2026"
    }),
    "?v=NmHhXoTckcM · Standard · 29.11.2026"
  );
  assert.equal(
    Core.formatHistoryMeta({
      channel: "   ",
      videoId: "invalid",
      styleName: "Standard",
      dateText: "29.11.2026"
    }),
    "Standard · 29.11.2026"
  );

  assert.equal(
    Core.formatDetailMeta({
      channel: "Kanal A",
      videoId: "NmHhXoTckcM",
      dateText: "29.11.2026",
      styleName: "Standard",
      model: "gpt-5.6-sol"
    }),
    "Kanal: Kanal A · Erstellt: 29.11.2026 · Stil: Standard · Modell: gpt-5.6-sol · ?v=NmHhXoTckcM"
  );
  assert.equal(
    Core.formatDetailMeta({
      channel: "",
      videoId: "NmHhXoTckcM",
      dateText: "29.11.2026",
      styleName: "Standard",
      model: ""
    }),
    "Erstellt: 29.11.2026 · Stil: Standard · ?v=NmHhXoTckcM"
  );
  assert.equal(
    Core.formatDetailMeta({ videoId: "NmHhXoTckcM" }),
    "?v=NmHhXoTckcM"
  );
  assert.equal(
    Core.formatDetailMeta({ channel: "", videoId: "bad-id", dateText: "29.11.2026" }),
    "Erstellt: 29.11.2026"
  );
});

test("hasRunningJobForVideo detects active local and cross-tab jobs while ignoring orphaned or finished jobs", () => {
  const vid = "NmHhXoTckcM";
  const otherVid = "dQw4w9WgXcQ";

  // Invalid videoId always false
  assert.equal(Core.hasRunningJobForVideo("bad", { activeJob: { videoId: "bad", phase: "fetching", cancelled: false } }), false);
  assert.equal(Core.hasRunningJobForVideo("", {}), false);

  // Own-tab activeJob (by videoId or url)
  assert.equal(
    Core.hasRunningJobForVideo(vid, {
      activeJob: { id: "j1", videoId: vid, url: "https://youtu.be/" + vid, phase: "fetching", paused: false, background: false, cancelled: false }
    }),
    true
  );
  assert.equal(
    Core.hasRunningJobForVideo(vid, {
      activeJob: { id: "j2", url: "https://www.youtube.com/watch?v=" + vid, phase: "generating", cancelled: false }
    }),
    true
  );
  // Different videoId or cancelled/terminal activeJob -> false
  assert.equal(
    Core.hasRunningJobForVideo(otherVid, {
      activeJob: { id: "j1", videoId: vid, phase: "fetching", cancelled: false }
    }),
    false
  );
  assert.equal(
    Core.hasRunningJobForVideo(vid, {
      activeJob: { id: "j1", videoId: vid, phase: "fetching", cancelled: true }
    }),
    false
  );
  for (const terminal of [
    { id: "j1", videoId: vid, done: true },
    { id: "j1", videoId: vid, completed: true },
    { id: "j1", videoId: vid, failed: true },
    { id: "j1", videoId: vid, phase: "done" },
    { id: "j1", videoId: vid, phase: "failed" },
    { id: "j1", videoId: vid, status: "cancelled" },
    { id: "j1", videoId: vid, status: "failed" },
    { id: "j1", videoId: vid, status: "done" }
  ]) {
    assert.equal(Core.hasRunningJobForVideo(vid, { activeJob: terminal }), false);
  }

  // Cross-tab storageJobs with activeLockNames (storage map and array forms)
  const storageMap = {
    lmaa_settings: { model: "gpt-5.6-sol" },
    lmaa_job_tab2: { id: "tab2", url: "https://youtu.be/" + vid, status: "running", ts: 1000 }
  };
  assert.equal(
    Core.hasRunningJobForVideo(vid, {
      activeJob: null,
      storageJobs: storageMap,
      activeLockNames: ["lmaa-analysis-tab2"]
    }),
    true
  );
  assert.equal(
    Core.hasRunningJobForVideo(vid, {
      activeJob: null,
      storageJobs: [{ id: "tab2", videoId: vid, ts: 1000 }],
      activeLockNames: new Set(["lmaa-analysis-tab2"])
    }),
    true
  );

  // Orphaned recovery job without held lock must NOT be reported as running
  assert.equal(
    Core.hasRunningJobForVideo(vid, {
      activeJob: null,
      storageJobs: storageMap,
      activeLockNames: []
    }),
    false
  );
  assert.equal(
    Core.hasRunningJobForVideo(vid, {
      activeJob: null,
      storageJobs: { lmaa_job_orphan: { id: "orphan", url: "https://youtu.be/" + vid, ts: 1000 } },
      activeLockNames: ["lmaa-analysis-other"]
    }),
    false
  );

  // Failed/cancelled storage job must NOT be reported as running even if lock is still present
  assert.equal(
    Core.hasRunningJobForVideo(vid, {
      activeJob: null,
      storageJobs: { lmaa_job_failed: { id: "failed", videoId: vid, status: "failed", ts: 1000 } },
      activeLockNames: ["lmaa-analysis-failed"]
    }),
    false
  );

  // Without activeLockNames: explicit running status matches, legacy record without status does not
  assert.equal(
    Core.hasRunningJobForVideo(vid, {
      activeJob: null,
      storageJobs: { lmaa_job_run: { id: "run", videoId: vid, status: "running", ts: 1000 } }
    }),
    true
  );
  assert.equal(
    Core.hasRunningJobForVideo(vid, {
      activeJob: null,
      storageJobs: { lmaa_job_old: { id: "old", url: "https://youtu.be/" + vid, ts: 1000 } }
    }),
    false
  );
});

test("UI defines running-job hint near #ytUrl and wires short URL/search helpers", () => {
  const html = fs.readFileSync(__dirname + "/lmaa.html", "utf8");
  assert.match(html, /id="urlRunningHint"[^>]*hidden[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(html, /Für diesen Link läuft bereits eine Analyse\./);

  const source = fs.readFileSync(__dirname + "/lmaa.js", "utf8");
  assert.match(source, /CORE\.matchesHistoryQuery\s*\(/);
  assert.match(source, /CORE\.hasRunningJobForVideo\s*\(/);
});

test("lmaa.js displays and searches short video URLs and shows KISS running-job hint for local and cross-tab jobs", async () => {
  const vm = require("node:vm");
  const Data = require("./lmaa-data.js");

  class FakeElement {
    constructor(tagName = "div", id = "") {
      this.tagName = tagName.toUpperCase();
      this.id = id;
      this.value = "";
      this.textContent = "";
      this.innerHTML = "";
      this.hidden = false;
      this.disabled = false;
      this.title = "";
      this.style = {};
      this.dataset = {};
      this.attributes = {};
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
      this._classes = new Set();
      this.classList = {
        add: (...names) => names.forEach(n => this._classes.add(n)),
        remove: (...names) => names.forEach(n => this._classes.delete(n)),
        contains: name => this._classes.has(name)
      };
    }
    set className(value) {
      this._classes = new Set(String(value || "").split(/\s+/).filter(Boolean));
    }
    get className() {
      return Array.from(this._classes).join(" ");
    }
    setAttribute(name, value) {
      this.attributes[name] = String(value);
      if (name === "title") this.title = String(value);
    }
    getAttribute(name) { return this.attributes[name] ?? null; }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    dispatchEvent(type, extra = {}) {
      let stopped = false;
      const event = {
        type,
        target: this,
        preventDefault() {},
        stopPropagation() { stopped = true; },
        ...extra
      };
      let node = this;
      while (node) {
        for (const fn of node._listeners.get(type) || []) fn(event);
        if (stopped) break;
        node = node.parentNode;
      }
    }
    append(...nodes) {
      for (const child of nodes) {
        child.parentNode = this;
        this.children.push(child);
      }
    }
    replaceChildren(...nodes) {
      this.children.forEach(c => { c.parentNode = null; });
      this.children = [];
      this.append(...nodes);
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }
    querySelectorAll() { return []; }
    focus() {}
    select() {}
    click() { this.dispatchEvent("click"); }
  }

  const elements = new Map();
  const getEl = id => {
    if (!elements.has(id)) elements.set(id, new FakeElement("div", id));
    return elements.get(id);
  };
  for (const id of [
    "view-home", "view-detail", "ytUrl", "urlRunningHint", "activeStyleLabel", "analyzeBtn", "focusedBtn",
    "cancelAnalysisBtn", "focusPanel", "focusInput", "focusSubmit", "focusCancel",
    "recoveryActions", "statusLog", "historySearch", "historyList", "backBtn",
    "detailTitle", "detailMeta", "detailContent", "copyBtn", "shareBtn", "regenerateBtn",
    "deleteBtn", "chatMessages", "chatForm", "chatInput", "chatSend", "chatRetry",
    "chatStatus", "manageBtn", "manageOverlay", "manageClose", "cfgOpenai",
    "deleteOpenaiKey", "cfgModel", "cfgStyleSelect", "btnNewStyle", "btnDeleteStyle",
    "cfgStyleName", "cfgStyleLanguage", "cfgStylePrompt", "cfgRapidapiMode",
    "cfgRapidapiKey", "deleteRapidapiKey", "rapidapiUsage", "cfgRapidapiEndpoint",
    "cfgRapidapiMethod", "cfgRapidapiHeaders", "cfgRapidapiBody", "cfgRapidapiTimeout",
    "cfgRapidapiLimit", "cfgRapidapiCodes", "cfgCurl", "importCurl", "rapidapiDefaults",
    "cfgSave", "exportHistory", "importHistory", "transferStatus", "wipeBtn",
    "duplicateOverlay", "duplicateOpenLink", "duplicateCancelBtn", "duplicateNewBtn",
    "editMetaOverlay", "editMetaHeading", "editMetaLabel", "editMetaInput",
    "editMetaCancelBtn", "editMetaSaveBtn", "toastContainer"
  ]) getEl(id);
  getEl("urlRunningHint").hidden = true;
  getEl("focusPanel").hidden = true;
  getEl("cancelAnalysisBtn").hidden = true;
  getEl("manageOverlay").className = "overlay";
  getEl("duplicateOverlay").className = "overlay";
  getEl("editMetaOverlay").className = "overlay";
  getEl("editMetaOverlay").hidden = true;
  getEl("view-detail").style.display = "none";

  const storage = {
    lmaa_settings: {
      openaiKey: "synthetic-key",
      model: "gpt-5.6-sol",
      activeStyleId: "std",
      styles: [{ id: "std", name: "Standard", prompt: "Standard", isBuiltIn: true }],
      rapidapiMode: "primary",
      rapidapiKey: "synthetic-rapid",
      rapidapiEndpoint: Core.DEFAULT_RAPIDAPI_ENDPOINT,
      rapidapiMethod: "GET",
      rapidapiHeaders:
        "X-RapidAPI-Host: youtube-transcripts.p.rapidapi.com\n" +
        "X-RapidAPI-Key: {{rapidapi_key}}\nAccept: application/json",
      rapidapiBody: "",
      rapidapiTimeoutMs: 30000,
      rapidapiMaxBytes: 2000000,
      rapidapiSuccessCodes: [200],
      rapidapiUsage: { month: "2026-11", attempts: 0, successes: 0 }
    },
    lmaa_briefings: [
      {
        id: "b-1",
        videoId: "NmHhXoTckcM",
        title: "Erstes Video",
        channel: "Kanal Eins",
        markdown: "# Eins",
        ts: 2000,
        model: "gpt-5.6-sol",
        styleName: "Standard",
        transcript: { content: "[00:00:01] Eins", label: "TRANSKRIPT" },
        messages: []
      },
      {
        id: "b-2",
        videoId: "dQw4w9WgXcQ",
        title: "Zweites Video",
        channel: "",
        markdown: "# Zwei",
        ts: 1000,
        model: "gpt-5.6-sol",
        styleName: "Kurz",
        transcript: { content: "[00:00:01] Zwei", label: "TRANSKRIPT" },
        messages: []
      }
    ]
  };
  const storageListeners = [];
  const heldLocks = new Set();
  let uuidCounter = 0;
  let releaseOpenAi = null;

  const sandbox = {
    LmaaCore: Core,
    LmaaData: Data,
    console,
    setTimeout,
    clearTimeout,
    URL,
    Blob,
    TextDecoder,
    AbortSignal,
    structuredClone,
    crypto: { randomUUID: () => "run-uuid-" + (++uuidCounter) },
    alert: () => {},
    confirm: () => true,
    location: { href: "chrome-extension://test/lmaa.html", reload() {} },
    history: { pushState() {}, replaceState() {}, back() {} },
    addEventListener() {},
    getComputedStyle: el => ({ display: !el.hidden && el.classList.contains("on") ? "flex" : "none" }),
    document: {
      getElementById: getEl,
      createElement: tag => new FakeElement(tag),
      querySelectorAll: selector => selector === ".overlay"
        ? [getEl("manageOverlay"), getEl("duplicateOverlay"), getEl("editMetaOverlay")]
        : []
    },
    navigator: {
      locks: {
        request: async (name, fn) => {
          heldLocks.add(name);
          try {
            return await fn();
          } finally {
            heldLocks.delete(name);
          }
        },
        query: async () => ({ held: Array.from(heldLocks).map(name => ({ name })) })
      },
      clipboard: { readText: async () => "" }
    },
    chrome: {
      storage: {
        local: {
          get: async keys => {
            if (keys === null || keys === undefined) return structuredClone(storage);
            const list = Array.isArray(keys) ? keys : [keys];
            const out = {};
            for (const key of list) if (key in storage) out[key] = structuredClone(storage[key]);
            return out;
          },
          set: async obj => {
            const changes = {};
            for (const [k, v] of Object.entries(obj)) {
              changes[k] = { oldValue: structuredClone(storage[k]), newValue: structuredClone(v) };
              storage[k] = structuredClone(v);
            }
            for (const fn of storageListeners) fn(changes, "local");
          },
          remove: async key => {
            const keys = Array.isArray(key) ? key : [key];
            const changes = {};
            for (const k of keys) {
              if (k in storage) {
                changes[k] = { oldValue: structuredClone(storage[k]), newValue: undefined };
                delete storage[k];
              }
            }
            if (Object.keys(changes).length) {
              for (const fn of storageListeners) fn(changes, "local");
            }
          },
          clear: cb => { cb && cb(); }
        },
        onChanged: { addListener: fn => storageListeners.push(fn) }
      }
    },
    fetch: async url => {
      const s = String(url);
      if (s.includes("/oembed")) {
        return { ok: true, status: 200, json: async () => ({ title: "Laufendes Video", author_name: "Kanal Live" }) };
      }
      if (s.includes("rapidapi.com")) {
        const bytes = Buffer.from('{"transcript":"[00:00:01] Hallo"}', "utf8");
        return {
          ok: true,
          status: 200,
          headers: { get: () => "application/json" },
          arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
        };
      }
      if (s.includes("api.openai.com/v1/responses")) {
        await new Promise(resolve => { releaseOpenAi = resolve; });
        return {
          ok: true,
          status: 200,
          json: async () => ({
            output: [{ type: "message", content: [{ type: "output_text", text: "# Fertig" }] }]
          })
        };
      }
      throw new Error("Unexpected fetch: " + s);
    }
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(__dirname + "/lmaa.js", "utf8"), ctx, { filename: "lmaa.js" });
  await new Promise(resolve => setTimeout(resolve, 25));

  // 1. History cards display ?v=<videoId> via textContent (no innerHTML), and search matches videoId & ?v=<videoId>
  assert.equal(getEl("historyList").innerHTML, "");
  const initialCards = getEl("historyList").children;
  assert.equal(initialCards.length, 2);
  assert.ok(initialCards[0].children[0].children[1].textContent.includes("?v=NmHhXoTckcM"));
  assert.ok(initialCards[1].children[0].children[1].textContent.includes("?v=dQw4w9WgXcQ"));
  assert.equal(initialCards[1].children[0].children[1].textContent.startsWith("?v=dQw4w9WgXcQ"), true);

  const historySearch = getEl("historySearch");
  historySearch.value = "dqw4w9wgxcq";
  historySearch.dispatchEvent("input");
  assert.equal(getEl("historyList").children.length, 1);
  assert.equal(getEl("historyList").children[0].children[0].children[0].textContent, "Zweites Video");

  historySearch.value = "?V=NMHHXOTCKCM";
  historySearch.dispatchEvent("input");
  assert.equal(getEl("historyList").children.length, 1);
  assert.equal(getEl("historyList").children[0].children[0].children[0].textContent, "Erstes Video");

  historySearch.value = "";
  historySearch.dispatchEvent("input");
  assert.equal(getEl("historyList").children.length, 2);

  // Detail header displays ?v=<videoId> cleanly once alongside clickable channel slot
  vm.runInContext('openBriefing("b-2")', ctx);
  assert.equal(getEl("detailMeta").innerHTML, "");
  const detailMetaText = getEl("detailMeta").children.map(c => c.textContent).join("");
  assert.equal(detailMetaText.split("?v=dQw4w9WgXcQ").length - 1, 1);
  assert.ok(detailMetaText.includes("YouTube-Link · Kanal hinzufügen · Erstellt:"));
  assert.ok(getEl("detailMeta").children.some(c => c.dataset && c.dataset.editField === "channel"));
  vm.runInContext("showHome()", ctx);

  // 2. Own-tab running job (activeJob): #urlRunningHint shows for matching videoId, hides for other URL or after completion, never clears #ytUrl
  const ytUrl = getEl("ytUrl");
  const hint = getEl("urlRunningHint");
  assert.equal(hint.hidden, true);

  const runningUrl = "https://www.youtube.com/watch?v=abcdefghijk";
  ytUrl.value = runningUrl;
  const analysisPromise = vm.runInContext(`analyze(${JSON.stringify(runningUrl)}, "", false)`, ctx);
  await new Promise(resolve => setTimeout(resolve, 25));

  assert.equal(hint.hidden, false);
  assert.equal(ytUrl.value, runningUrl);

  // Different URL hides hint immediately without clearing value
  ytUrl.value = "https://youtu.be/12345678901";
  ytUrl.dispatchEvent("input");
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(hint.hidden, true);
  assert.equal(ytUrl.value, "https://youtu.be/12345678901");

  // Back to running URL -> visible again
  ytUrl.value = runningUrl;
  ytUrl.dispatchEvent("input");
  assert.equal(hint.hidden, false);
  assert.equal(ytUrl.value, runningUrl);

  // Complete own-tab job -> hint hides, #ytUrl.value stays unchanged
  releaseOpenAi();
  await analysisPromise;
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(hint.hidden, true);
  assert.equal(ytUrl.value, runningUrl);

  // 3. Cross-tab running job via lmaa_job_* + held lock -> hint reacts live to input and storage.onChanged, no button lock
  const otherTabUrl = "https://youtu.be/zyxwvutsrqp";
  ytUrl.value = otherTabUrl;
  ytUrl.dispatchEvent("input");
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(hint.hidden, true);

  heldLocks.add("lmaa-analysis-other-tab-job");
  await sandbox.chrome.storage.local.set({
    lmaa_job_other_tab_job: {
      id: "other-tab-job",
      videoId: "zyxwvutsrqp",
      url: otherTabUrl,
      status: "running",
      ts: Date.now()
    }
  });
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(hint.hidden, false);
  assert.equal(ytUrl.value, otherTabUrl);
  assert.equal(getEl("analyzeBtn").disabled, false);

  // When other tab finishes (lock released + storage job removed), hint hides while #ytUrl.value stays intact
  heldLocks.delete("lmaa-analysis-other-tab-job");
  await sandbox.chrome.storage.local.remove("lmaa_job_other_tab_job");
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(hint.hidden, true);
  assert.equal(ytUrl.value, otherTabUrl);

  // 4. Orphaned recovery job in storage WITHOUT held lock must NOT trigger the running hint
  await sandbox.chrome.storage.local.set({
    lmaa_job_orphan_job: {
      id: "orphan-job",
      videoId: "zyxwvutsrqp",
      url: otherTabUrl,
      status: "running",
      ts: Date.now()
    }
  });
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(hint.hidden, true);

  // 5. Cancelling an own-tab job hides #urlRunningHint and keeps #ytUrl.value intact; change event also updates hint
  const cancelUrl = "https://youtu.be/mnopqrstuvw";
  ytUrl.value = cancelUrl;
  ytUrl.dispatchEvent("change");
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(hint.hidden, true);

  const cancelPromise = vm.runInContext(`analyze(${JSON.stringify(cancelUrl)}, "", false)`, ctx);
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(hint.hidden, false);
  assert.equal(ytUrl.value, cancelUrl);

  getEl("cancelAnalysisBtn").click();
  releaseOpenAi();
  await cancelPromise;
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(hint.hidden, true);
  assert.equal(ytUrl.value, cancelUrl);
});

test("canonicalYoutubeUrl returns canonical HTTPS URL only for valid 11-char video IDs", () => {
  assert.equal(Core.canonicalYoutubeUrl("NmHhXoTckcM"), "https://www.youtube.com/watch?v=NmHhXoTckcM");
  assert.equal(Core.canonicalYoutubeUrl("aB09_-xYz12"), "https://www.youtube.com/watch?v=aB09_-xYz12");
  for (const invalid of [
    "", "   ", "short", "tooLong12345", "NmHhXoTckc!", " NmHhXoTckcM",
    "javascript:alert(1)", null, undefined, 12345678901, {}, []
  ]) {
    assert.equal(Core.canonicalYoutubeUrl(invalid), "");
  }
});

test("findLocalVideoPreview picks newest non-fallback briefing title and sanitizes fields", () => {
  const vid = "NmHhXoTckcM";
  const briefings = [
    { id: "old", videoId: vid, title: "Älterer Titel", channel: "Alter Kanal", ts: 100 },
    { id: "real", videoId: vid, title: "  Echter\n\tTitel  ", channel: "  Echter\rKanal  ", ts: 200 },
    { id: "fallback-new", videoId: vid, title: "YouTube-Video (?v=NmHhXoTckcM)", channel: "Ignorierter Kanal", ts: 300 },
    { id: "legacy-new", videoId: vid, title: "Unbekannt", channel: "Unbekannt", ts: 400 },
    { id: "other", videoId: "dQw4w9WgXcQ", title: "Anderes Video", channel: "", ts: 500 },
    null
  ];
  assert.deepEqual(
    Core.findLocalVideoPreview(briefings, vid),
    { title: "Echter Titel", channel: "Echter Kanal" }
  );
  assert.deepEqual(
    Core.findLocalVideoPreview(briefings, "dQw4w9WgXcQ"),
    { title: "Anderes Video", channel: "" }
  );
  assert.equal(
    Core.findLocalVideoPreview([
      { id: "f1", videoId: "abcdefghijk", title: "YouTube-Video (?v=abcdefghijk)", channel: "Kanal", ts: 10 },
      { id: "f2", videoId: "abcdefghijk", title: "   ", channel: "Kanal", ts: 20 }
    ], "abcdefghijk"),
    null
  );
  assert.equal(Core.findLocalVideoPreview(briefings, "missing1234"), null);
  assert.equal(Core.findLocalVideoPreview(briefings, "bad"), null);
  assert.equal(Core.findLocalVideoPreview(null, vid), null);
});

test("formatVideoPreviewLabel formats title and optional channel or returns fallback", () => {
  const fallback = "YouTube-Link (Direkteingabe):";
  assert.equal(
    Core.formatVideoPreviewLabel({ title: "Mein Video", channel: "Mein Kanal" }, fallback),
    "Mein Video · Mein Kanal"
  );
  assert.equal(
    Core.formatVideoPreviewLabel({ title: "  Mein\nVideo  ", channel: "  Mein\tKanal  " }, fallback),
    "Mein Video · Mein Kanal"
  );
  assert.equal(
    Core.formatVideoPreviewLabel({ title: "Nur Titel", channel: "" }, fallback),
    "Nur Titel"
  );
  assert.equal(
    Core.formatVideoPreviewLabel({ title: "Nur Titel", channel: "   " }, fallback),
    "Nur Titel"
  );
  assert.equal(
    Core.formatVideoPreviewLabel({ title: "Nur Titel" }, fallback),
    "Nur Titel"
  );
  for (const empty of [null, undefined, {}, { title: "", channel: "Kanal" }, { title: "   \n ", channel: "Kanal" }]) {
    assert.equal(Core.formatVideoPreviewLabel(empty, fallback), fallback);
  }
});

test("preview LRU cache helpers enforce eviction order, negative hits and cross-realm Map support", () => {
  const vm = require("node:vm");
  const cache = vm.runInNewContext("new Map()");

  // Miss returns undefined
  assert.equal(Core.getPreviewCacheEntry(cache, "vid00000001"), undefined);

  // Set 2 entries with maxSize = 2
  Core.setPreviewCacheEntry(cache, "vid00000001", { title: "Eins", channel: "K1" }, 2);
  Core.setPreviewCacheEntry(cache, "vid00000002", null, 2);

  // Negative hit returns null (distinct from undefined) and refreshes LRU recency
  assert.deepEqual(Core.getPreviewCacheEntry(cache, "vid00000001"), { title: "Eins", channel: "K1" });
  // Now vid00000002 is oldest, vid00000001 is newest
  Core.setPreviewCacheEntry(cache, "vid00000003", { title: "Drei", channel: "" }, 2);
  assert.equal(cache.size, 2);
  assert.equal(Core.getPreviewCacheEntry(cache, "vid00000002"), undefined);
  assert.deepEqual(Core.getPreviewCacheEntry(cache, "vid00000001"), { title: "Eins", channel: "K1" });
  assert.deepEqual(Core.getPreviewCacheEntry(cache, "vid00000003"), { title: "Drei", channel: "" });

  // Negative cache hit survives while within capacity
  Core.setPreviewCacheEntry(cache, "vid00000004", null, 2);
  assert.equal(Core.getPreviewCacheEntry(cache, "vid00000004"), null);
  assert.equal(Core.getPreviewCacheEntry(cache, "vid00000001"), undefined);

  // Default maxSize = 64
  const bigCache = new Map();
  for (let i = 0; i < 65; i++) {
    const id = "id" + String(i).padStart(9, "0");
    Core.setPreviewCacheEntry(bigCache, id, { title: "T" + i, channel: "" });
  }
  assert.equal(bigCache.size, 64);
  assert.equal(Core.getPreviewCacheEntry(bigCache, "id000000000"), undefined);
  assert.deepEqual(Core.getPreviewCacheEntry(bigCache, "id000000001"), { title: "T1", channel: "" });
  assert.deepEqual(Core.getPreviewCacheEntry(bigCache, "id000000064"), { title: "T64", channel: "" });

  // Invalid inputs are safely ignored
  assert.equal(Core.getPreviewCacheEntry(null, "vid00000001"), undefined);
  assert.equal(Core.getPreviewCacheEntry({}, "vid00000001"), undefined);
  assert.equal(Core.getPreviewCacheEntry(cache, "invalid"), undefined);
  assert.doesNotThrow(() => Core.setPreviewCacheEntry(null, "vid00000001", { title: "X", channel: "" }));
  assert.doesNotThrow(() => Core.setPreviewCacheEntry(cache, "invalid", { title: "X", channel: "" }));
});

test("UI defines space-neutral #ytUrlLabel preview slot and #ytUrlOpenLink inside input wrapper", () => {
  const html = fs.readFileSync(__dirname + "/lmaa.html", "utf8");
  assert.match(html, /id="ytUrlLabel"[^>]*for="ytUrl"/);
  assert.match(html, /class="url-input-wrap"/);
  assert.match(
    html,
    /<a[^>]*id="ytUrlOpenLink"[^>]*class="url-open-btn"[^>]*target="_blank"[^>]*rel="noopener noreferrer"[^>]*hidden[^>]*title="In YouTube öffnen"[^>]*aria-label="Video in YouTube öffnen"/
  );
  assert.match(html, /id="ytUrlOpenLink"[\s\S]*?<svg[\s\S]*?<\/svg>[\s\S]*?<\/a>/);
  assert.match(html, /\.url-preview-label\s*\{[^}]*overflow:\s*hidden[^}]*text-overflow:\s*ellipsis[^}]*white-space:\s*nowrap/);

  const source = fs.readFileSync(__dirname + "/lmaa.js", "utf8");
  assert.match(source, /CORE\.canonicalYoutubeUrl\s*\(/);
  assert.match(source, /CORE\.findLocalVideoPreview\s*\(/);
  assert.match(source, /CORE\.formatVideoPreviewLabel\s*\(/);
  assert.match(source, /CORE\.getPreviewCacheEntry\s*\(/);
  assert.match(source, /CORE\.setPreviewCacheEntry\s*\(/);
  assert.match(source, /function\s+updateUrlInputEnhancements\s*\(/);
  assert.match(source, /function\s+scheduleUrlPreview\s*\(/);
});

test("lmaa.js toggles YouTube open icon and resolves URL previews via history, LRU cache, debounced oEmbed and abort protection", async () => {
  const vm = require("node:vm");
  const Data = require("./lmaa-data.js");

  class FakeElement {
    constructor(tagName = "div", id = "") {
      this.tagName = tagName.toUpperCase();
      this.id = id;
      this.value = "";
      this.textContent = "";
      this.innerHTML = "";
      this.hidden = false;
      this.disabled = false;
      this.title = "";
      this.href = "";
      this.style = {};
      this.dataset = {};
      this.attributes = {};
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
      this._classes = new Set();
      this.classList = {
        add: (...names) => names.forEach(n => this._classes.add(n)),
        remove: (...names) => names.forEach(n => this._classes.delete(n)),
        contains: name => this._classes.has(name)
      };
    }
    set className(value) {
      this._classes = new Set(String(value || "").split(/\s+/).filter(Boolean));
    }
    get className() {
      return Array.from(this._classes).join(" ");
    }
    setAttribute(name, value) {
      this.attributes[name] = String(value);
      if (name === "title") this.title = String(value);
      if (name === "href") this.href = String(value);
    }
    removeAttribute(name) {
      delete this.attributes[name];
      if (name === "title") this.title = "";
      if (name === "href") this.href = "";
    }
    hasAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attributes, name);
    }
    getAttribute(name) { return this.attributes[name] ?? null; }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    dispatchEvent(type, extra = {}) {
      let stopped = false;
      const event = {
        type,
        target: this,
        preventDefault() {},
        stopPropagation() { stopped = true; },
        ...extra
      };
      let node = this;
      while (node) {
        for (const fn of node._listeners.get(type) || []) fn(event);
        if (stopped) break;
        node = node.parentNode;
      }
    }
    append(...nodes) {
      for (const child of nodes) {
        child.parentNode = this;
        this.children.push(child);
      }
    }
    replaceChildren(...nodes) {
      this.children.forEach(c => { c.parentNode = null; });
      this.children = [];
      this.append(...nodes);
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }
    querySelectorAll() { return []; }
    focus() {}
    select() {}
    click() { this.dispatchEvent("click"); }
  }

  const elements = new Map();
  const getEl = id => {
    if (!elements.has(id)) elements.set(id, new FakeElement("div", id));
    return elements.get(id);
  };
  for (const id of [
    "view-home", "view-detail", "ytUrlLabel", "ytUrl", "ytUrlOpenLink", "urlRunningHint",
    "activeStyleLabel", "analyzeBtn", "focusedBtn", "cancelAnalysisBtn", "focusPanel",
    "focusInput", "focusSubmit", "focusCancel", "recoveryActions", "statusLog",
    "historySearch", "historyList", "backBtn", "detailTitle", "detailMeta", "detailContent",
    "copyBtn", "shareBtn", "regenerateBtn", "deleteBtn", "chatMessages", "chatForm",
    "chatInput", "chatSend", "chatRetry", "chatStatus", "manageBtn", "manageOverlay",
    "manageClose", "cfgOpenai", "deleteOpenaiKey", "cfgModel", "cfgStyleSelect",
    "btnNewStyle", "btnDeleteStyle", "cfgStyleName", "cfgStyleLanguage", "cfgStylePrompt",
    "cfgRapidapiMode", "cfgRapidapiKey", "deleteRapidapiKey", "rapidapiUsage",
    "cfgRapidapiEndpoint", "cfgRapidapiMethod", "cfgRapidapiHeaders", "cfgRapidapiBody",
    "cfgRapidapiTimeout", "cfgRapidapiLimit", "cfgRapidapiCodes", "cfgCurl", "importCurl",
    "rapidapiDefaults", "cfgSave", "exportHistory", "importHistory", "transferStatus",
    "wipeBtn", "duplicateOverlay", "duplicateOpenLink", "duplicateCancelBtn",
    "duplicateNewBtn", "editMetaOverlay", "editMetaHeading", "editMetaLabel",
    "editMetaInput", "editMetaCancelBtn", "editMetaSaveBtn", "toastContainer"
  ]) getEl(id);
  getEl("ytUrlLabel").textContent = "YouTube-Link (Direkteingabe):";
  getEl("ytUrlOpenLink").hidden = true;
  getEl("urlRunningHint").hidden = true;
  getEl("focusPanel").hidden = true;
  getEl("cancelAnalysisBtn").hidden = true;
  getEl("statusLog").style.display = "none";
  getEl("manageOverlay").className = "overlay";
  getEl("duplicateOverlay").className = "overlay";
  getEl("editMetaOverlay").className = "overlay";
  getEl("editMetaOverlay").hidden = true;
  getEl("view-detail").style.display = "none";

  const storage = {
    lmaa_settings: {
      openaiKey: "synthetic-key",
      model: "gpt-5.6-sol",
      activeStyleId: "std",
      styles: [{ id: "std", name: "Standard", prompt: "Standard", isBuiltIn: true }],
      rapidapiMode: "off",
      rapidapiKey: "",
      rapidapiEndpoint: Core.DEFAULT_RAPIDAPI_ENDPOINT,
      rapidapiMethod: "GET",
      rapidapiHeaders:
        "X-RapidAPI-Host: youtube-transcripts.p.rapidapi.com\n" +
        "X-RapidAPI-Key: {{rapidapi_key}}\nAccept: application/json",
      rapidapiBody: "",
      rapidapiTimeoutMs: 30000,
      rapidapiMaxBytes: 2000000,
      rapidapiSuccessCodes: [200],
      rapidapiUsage: { month: "2026-11", attempts: 0, successes: 0 }
    },
    lmaa_briefings: [
      {
        id: "b-known-real",
        videoId: "NmHhXoTckcM",
        title: "<b>Lokales Video</b>",
        channel: "Lokaler Kanal",
        markdown: "# Lokal",
        ts: 1000,
        model: "gpt-5.6-sol",
        styleName: "Standard",
        transcript: { content: "[00:00:01] Lokal", label: "TRANSKRIPT" },
        messages: []
      },
      {
        id: "b-known-fallback",
        videoId: "NmHhXoTckcM",
        title: "YouTube-Video (?v=NmHhXoTckcM)",
        channel: "",
        markdown: "# Fallback",
        ts: 2000,
        model: "gpt-5.6-sol",
        styleName: "Standard",
        transcript: { content: "[00:00:01] Fallback", label: "TRANSKRIPT" },
        messages: []
      }
    ]
  };
  const storageListeners = [];
  const oembedCalls = [];
  const alerts = [];
  let slowResolver = null;
  let slowSignal = null;

  const sandbox = {
    LmaaCore: Core,
    LmaaData: Data,
    console,
    setTimeout,
    clearTimeout,
    URL,
    Blob,
    TextDecoder,
    AbortController,
    AbortSignal,
    structuredClone,
    crypto: { randomUUID: () => "preview-uuid" },
    alert: msg => alerts.push(msg),
    confirm: () => true,
    location: { href: "chrome-extension://test/lmaa.html", reload() {} },
    history: { pushState() {}, replaceState() {}, back() {} },
    addEventListener() {},
    getComputedStyle: el => ({ display: !el.hidden && el.classList.contains("on") ? "flex" : "none" }),
    document: {
      getElementById: getEl,
      createElement: tag => new FakeElement(tag),
      querySelectorAll: selector => selector === ".overlay"
        ? [getEl("manageOverlay"), getEl("duplicateOverlay"), getEl("editMetaOverlay")]
        : []
    },
    navigator: {
      locks: {
        request: async (_name, fn) => fn(),
        query: async () => ({ held: [] })
      },
      clipboard: { readText: async () => "" }
    },
    chrome: {
      storage: {
        local: {
          get: async keys => {
            if (keys === null || keys === undefined) return structuredClone(storage);
            const list = Array.isArray(keys) ? keys : [keys];
            const out = {};
            for (const key of list) if (key in storage) out[key] = structuredClone(storage[key]);
            return out;
          },
          set: async obj => {
            const changes = {};
            for (const [k, v] of Object.entries(obj)) {
              changes[k] = { oldValue: structuredClone(storage[k]), newValue: structuredClone(v) };
              storage[k] = structuredClone(v);
            }
            for (const fn of storageListeners) fn(changes, "local");
          },
          remove: async key => { delete storage[key]; },
          clear: cb => { cb && cb(); }
        },
        onChanged: { addListener: fn => storageListeners.push(fn) }
      }
    },
    fetch: async (url, options = {}) => {
      const s = String(url);
      if (s.includes("/oembed")) {
        const videoUrl = new URL(s).searchParams.get("url") || "";
        const vid = Core.extractVideoId(videoUrl);
        oembedCalls.push({ vid, signal: options.signal || null });

        if (vid === "abcdefghijk") {
          return {
            ok: true,
            status: 200,
            json: async () => ({ title: "<script>alert(1)</script> Remote Video", author_name: "Remote Kanal" })
          };
        }
        if (vid === "err401video") {
          return {
            ok: false,
            status: 401,
            json: async () => ({ error: "Unauthorized" })
          };
        }
        if (vid === "slowVideo01") {
          slowSignal = options.signal || null;
          await new Promise(resolve => { slowResolver = resolve; });
          // Deliberately resolve even after abort to test late-response race protection!
          return {
            ok: true,
            status: 200,
            json: async () => ({ title: "Verspäteter Titel", author_name: "Verspäteter Kanal" })
          };
        }
        if (vid === "fastVideo02") {
          return {
            ok: true,
            status: 200,
            json: async () => ({ title: "Neues Video", author_name: "Neuer Kanal" })
          };
        }
      }
      throw new Error("Unexpected fetch: " + s);
    }
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(__dirname + "/lmaa.js", "utf8"), ctx, { filename: "lmaa.js" });
  await new Promise(resolve => setTimeout(resolve, 25));

  const ytUrl = getEl("ytUrl");
  const openLink = getEl("ytUrlOpenLink");
  const label = getEl("ytUrlLabel");
  const defaultLabel = "YouTube-Link (Direkteingabe):";

  // 1. Empty / invalid URL -> open icon hidden without href, standard label intact
  assert.equal(openLink.hidden, true);
  assert.equal(openLink.hasAttribute("href"), false);
  assert.equal(label.textContent, defaultLabel);

  ytUrl.value = "https://example.com/not-youtube";
  ytUrl.dispatchEvent("input");
  assert.equal(openLink.hidden, true);
  assert.equal(openLink.hasAttribute("href"), false);
  assert.equal(ytUrl.classList.contains("has-open-link"), false);
  assert.equal(label.textContent, defaultLabel);
  assert.equal(oembedCalls.length, 0);

  // 2. Known video in BRIEFINGS -> instant open icon & preview label via textContent, 0 fetches
  ytUrl.value = "https://youtu.be/NmHhXoTckcM?t=42";
  ytUrl.dispatchEvent("input");
  assert.equal(openLink.hidden, false);
  assert.equal(openLink.getAttribute("href"), "https://www.youtube.com/watch?v=NmHhXoTckcM");
  assert.equal(ytUrl.classList.contains("has-open-link"), true);
  assert.equal(label.textContent, "<b>Lokales Video</b> · Lokaler Kanal");
  assert.equal(label.innerHTML, "");
  assert.equal(label.getAttribute("title"), "<b>Lokales Video</b> · Lokaler Kanal");
  await new Promise(resolve => setTimeout(resolve, 280));
  assert.equal(oembedCalls.length, 0);

  // 3. Unknown video -> open icon immediate, debounced oEmbed fetch, then LRU cache hit with 0 extra fetches
  ytUrl.value = "https://www.youtube.com/shorts/abcdefghijk";
  ytUrl.dispatchEvent("input");
  assert.equal(openLink.hidden, false);
  assert.equal(openLink.getAttribute("href"), "https://www.youtube.com/watch?v=abcdefghijk");
  assert.equal(label.textContent, defaultLabel);
  assert.equal(oembedCalls.length, 0);

  await new Promise(resolve => setTimeout(resolve, 290));
  assert.equal(oembedCalls.length, 1);
  assert.equal(oembedCalls[0].vid, "abcdefghijk");
  assert.ok(oembedCalls[0].signal instanceof AbortSignal);
  assert.equal(label.textContent, "<script>alert(1)</script> Remote Video · Remote Kanal");
  assert.equal(label.innerHTML, "");
  assert.equal(label.getAttribute("title"), "<script>alert(1)</script> Remote Video · Remote Kanal");

  // Clear and paste same URL again -> instant LRU cache hit, 0 additional fetches
  ytUrl.value = "";
  ytUrl.dispatchEvent("input");
  assert.equal(openLink.hidden, true);
  assert.equal(openLink.hasAttribute("href"), false);
  assert.equal(label.textContent, defaultLabel);

  ytUrl.value = "https://youtu.be/abcdefghijk";
  ytUrl.dispatchEvent("input");
  assert.equal(openLink.hidden, false);
  assert.equal(label.textContent, "<script>alert(1)</script> Remote Video · Remote Kanal");
  await new Promise(resolve => setTimeout(resolve, 280));
  assert.equal(oembedCalls.length, 1);

  // 4. oEmbed 401 -> completely silent, standard label intact, no status/alert, analyze button remains enabled
  ytUrl.value = "https://youtu.be/err401video";
  ytUrl.dispatchEvent("input");
  assert.equal(openLink.hidden, false);
  assert.equal(openLink.getAttribute("href"), "https://www.youtube.com/watch?v=err401video");
  await new Promise(resolve => setTimeout(resolve, 290));
  assert.equal(oembedCalls.length, 2);
  assert.equal(label.textContent, defaultLabel);
  assert.equal(getEl("statusLog").textContent, "");
  assert.equal(getEl("statusLog").style.display, "none");
  assert.equal(getEl("analyzeBtn").disabled, false);
  assert.equal(alerts.length, 0);

  // Re-entering negatively cached 401 URL triggers 0 further fetches
  ytUrl.value = "";
  ytUrl.dispatchEvent("input");
  ytUrl.value = "https://youtu.be/err401video";
  ytUrl.dispatchEvent("input");
  await new Promise(resolve => setTimeout(resolve, 280));
  assert.equal(oembedCalls.length, 2);
  assert.equal(label.textContent, defaultLabel);

  // 5. Rapid URL switch while fetch is in-flight -> aborts previous AbortController & ignores late response
  ytUrl.value = "https://youtu.be/slowVideo01";
  ytUrl.dispatchEvent("input");
  await new Promise(resolve => setTimeout(resolve, 280));
  assert.equal(oembedCalls.length, 3);
  assert.equal(oembedCalls[2].vid, "slowVideo01");
  assert.ok(slowSignal);
  assert.equal(slowSignal.aborted, false);
  assert.equal(typeof slowResolver, "function");

  // Switch URL before slow fetch completes
  ytUrl.value = "https://youtu.be/fastVideo02";
  ytUrl.dispatchEvent("input");
  assert.equal(slowSignal.aborted, true);
  assert.equal(openLink.getAttribute("href"), "https://www.youtube.com/watch?v=fastVideo02");

  // Wait for new URL's preview to arrive, then resolve the stale slow fetch
  await new Promise(resolve => setTimeout(resolve, 290));
  assert.equal(label.textContent, "Neues Video · Neuer Kanal");
  const releaseSlow = slowResolver;
  slowResolver = null;
  releaseSlow();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(label.textContent, "Neues Video · Neuer Kanal");

  // Because slowVideo01 was aborted (NOT negatively cached), switching back fetches it again
  ytUrl.value = "https://youtu.be/slowVideo01";
  ytUrl.dispatchEvent("input");
  await new Promise(resolve => setTimeout(resolve, 290));
  assert.equal(oembedCalls.length, 5);
  assert.equal(oembedCalls[4].vid, "slowVideo01");
  slowResolver();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(label.textContent, "Verspäteter Titel · Verspäteter Kanal");

  // 6. History update via storage.onChanged immediately overrides a negatively cached 401 video
  ytUrl.value = "https://youtu.be/err401video";
  ytUrl.dispatchEvent("input");
  assert.equal(label.textContent, defaultLabel);
  await sandbox.chrome.storage.local.set({
    lmaa_briefings: [
      ...storage.lmaa_briefings,
      {
        id: "b-401-resolved",
        videoId: "err401video",
        title: "Innertube Titel",
        channel: "Innertube Kanal",
        markdown: "# OK",
        ts: 3000,
        model: "gpt-5.6-sol",
        styleName: "Standard",
        transcript: { content: "[00:00:01] Text", label: "TRANSKRIPT" },
        messages: []
      }
    ]
  });
  assert.equal(label.textContent, "Innertube Titel · Innertube Kanal");
  assert.equal(oembedCalls.length, 5);
});

test("Markdown links support balanced parentheses in HTTPS URLs across contexts (lmaa-48s)", () => {
  // Single balanced parenthesis pair (Wikipedia) without stray trailing ')'
  assert.equal(
    Core.renderInlineMarkdown("[Python](https://en.wikipedia.org/wiki/Python_(programming_language))"),
    '<a href="https://en.wikipedia.org/wiki/Python_(programming_language)" target="_blank" rel="noopener noreferrer">Python</a>'
  );

  // Nested and multiple balanced parenthesis pairs; underscores inside URL must not become <em>
  assert.equal(
    Core.renderInlineMarkdown("[Test](https://example.com/a_(b_(c))_(d))"),
    '<a href="https://example.com/a_(b_(c))_(d)" target="_blank" rel="noopener noreferrer">Test</a>'
  );

  // Link inside surrounding sentence parentheses keeps closing sentence ')' outside </a>
  assert.equal(
    Core.renderInlineMarkdown("(siehe [Wiki](https://de.wikipedia.org/wiki/Beispiel_(Begriff)))"),
    '(siehe <a href="https://de.wikipedia.org/wiki/Beispiel_(Begriff)" target="_blank" rel="noopener noreferrer">Wiki</a>)'
  );

  // Two links with parentheses on the same line
  assert.equal(
    Core.renderInlineMarkdown("[A](https://example.com/a_(1)) und [B](https://example.com/b_(2))"),
    '<a href="https://example.com/a_(1)" target="_blank" rel="noopener noreferrer">A</a> und ' +
      '<a href="https://example.com/b_(2)" target="_blank" rel="noopener noreferrer">B</a>'
  );

  // Link inside surrounding square brackets
  assert.equal(
    Core.renderInlineMarkdown("[Hinweis: [Wiki](https://en.wikipedia.org/wiki/Python_(programming_language))]"),
    '[Hinweis: <a href="https://en.wikipedia.org/wiki/Python_(programming_language)" target="_blank" rel="noopener noreferrer">Wiki</a>]'
  );

  // Web-source citation links: both direct balanced parens and citedText() output
  assert.equal(
    Core.renderInlineMarkdown("[Quelle: en.wikipedia.org](https://en.wikipedia.org/wiki/Python_(programming_language))"),
    '<a href="https://en.wikipedia.org/wiki/Python_(programming_language)" target="_blank" rel="noopener noreferrer">Quelle: en.wikipedia.org</a>'
  );
  const citedMarkdown = Core.extractOpenAiOutputText({
    output: [{
      type: "message",
      content: [{
        type: "output_text",
        text: "Fakt.",
        annotations: [{
          type: "url_citation",
          end_index: 5,
          url: "https://en.wikipedia.org/wiki/Python_(programming_language)"
        }]
      }]
    }]
  }, true);
  assert.equal(
    Core.renderInlineMarkdown(citedMarkdown),
    'Fakt. <a href="https://en.wikipedia.org/wiki/Python_%28programming_language%29" target="_blank" rel="noopener noreferrer">Quelle: en.wikipedia.org</a>'
  );

  // Combined with videoId timestamp auto-linking: URL timestamps stay intact, plain timestamps link
  const withVideoId = Core.renderInlineMarkdown(
    "[Zeit](https://example.com/clip_(01:23)) ab 01:23",
    "NmHhXoTckcM"
  );
  assert.equal(
    withVideoId,
    '<a href="https://example.com/clip_(01:23)" target="_blank" rel="noopener noreferrer">Zeit</a> ab ' +
      '<a href="https://www.youtube.com/watch?v=NmHhXoTckcM&amp;t=83s" target="_blank" rel="noopener noreferrer">01:23</a>'
  );

  // Block-level Markdown rendering (paragraph, list, table)
  const blockHtml = Core.renderMarkdown(
    "- [Python](https://en.wikipedia.org/wiki/Python_(programming_language))\n\n" +
    "| Thema | Link |\n| --- | --- |\n| Lang | (siehe [Wiki](https://de.wikipedia.org/wiki/Beispiel_(Begriff))) |"
  );
  assert.match(
    blockHtml,
    /<li><a href="https:\/\/en\.wikipedia\.org\/wiki\/Python_\(programming_language\)" target="_blank" rel="noopener noreferrer">Python<\/a><\/li>/
  );
  assert.match(
    blockHtml,
    /\(siehe <a href="https:\/\/de\.wikipedia\.org\/wiki\/Beispiel_\(Begriff\)" target="_blank" rel="noopener noreferrer">Wiki<\/a>\)/
  );
});

test("Markdown link parser rejects unbalanced parens, unsafe schemes, XSS, code spans and ReDoS (lmaa-48s)", () => {
  // Unbalanced opening parenthesis: must not produce truncated/broken <a>
  const unbalanced = Core.renderInlineMarkdown("[Kaputt](https://example.com/a_(b)");
  assert.equal(unbalanced.includes("<a"), false);
  assert.equal(unbalanced, "[Kaputt](https://example.com/a_(b)");

  // Unbalanced link followed by a valid link on the same line: valid link still renders
  const mixed = Core.renderInlineMarkdown("[Kaputt](https://example.com/a_(b) [OK](https://example.com/ok_(1))");
  assert.equal(
    mixed,
    '[Kaputt](https://example.com/a_(b) <a href="https://example.com/ok_(1)" target="_blank" rel="noopener noreferrer">OK</a>'
  );

  // Unsafe schemes remain strictly blocked
  for (const unsafe of [
    "[x](javascript:alert(1))",
    "[x](javascript:alert(foo(1)))",
    "[x](data:text/html,<script>alert(1)</script>)",
    "[x](http://example.com/a_(b))",
    "[x](https://)",
    '[x](https://bad"host/a_(b))'
  ]) {
    const html = Core.renderInlineMarkdown(unsafe);
    assert.equal(html.includes("<a"), false, "expected no <a> for " + unsafe);
    assert.equal(html.includes("<script>"), false, "expected escaped script for " + unsafe);
  }

  // XSS payloads in link text and URL are cleanly HTML-escaped without double-escaping '&'
  const escapedLabelAndQuery = Core.renderInlineMarkdown(
    '[<img src=x onerror=alert(1)> & "a" \'b\'](https://example.com/a_(b)?x=1&y=2)'
  );
  assert.equal(
    escapedLabelAndQuery,
    '<a href="https://example.com/a_(b)?x=1&amp;y=2" target="_blank" rel="noopener noreferrer">' +
      "&lt;img src=x onerror=alert(1)&gt; &amp; &quot;a&quot; &#39;b&#39;</a>"
  );
  assert.equal(escapedLabelAndQuery.includes("&amp;amp;"), false);

  const escapedUrlPayload = Core.renderInlineMarkdown(
    '[XSS](https://example.com/a_(b)?q="><script>alert(1)</script>&z=\'1\')'
  );
  assert.equal(escapedUrlPayload.includes("<script>"), false);
  assert.equal(escapedUrlPayload.includes("&amp;amp;"), false);
  assert.match(escapedUrlPayload, /^<a href="https:\/\/example\.com\/a_\(b\)\?q=[^"]+" target="_blank" rel="noopener noreferrer">XSS<\/a>$/);

  // Whitespace in URL aborts link (prevents attribute breakout attempts)
  const attrBreakout = Core.renderInlineMarkdown('[XSS](https://example.com/a_(b)" onclick="alert(1))');
  assert.equal(attrBreakout.includes("<a"), false);
  assert.equal(attrBreakout.includes("&quot;"), true);

  // Inline code-span protection: markdown link inside backticks stays literal <code>
  assert.equal(
    Core.renderInlineMarkdown("`[Wiki](https://en.wikipedia.org/wiki/Python_(programming_language))`"),
    "<code>[Wiki](https://en.wikipedia.org/wiki/Python_(programming_language))</code>"
  );
  const codeInUrl = Core.renderInlineMarkdown("[x](https://example.com/`code`)");
  assert.equal(codeInUrl.includes("<a"), false);
  assert.equal(codeInUrl.includes("<code>code</code>"), true);

  // Linear-time / non-ReDoS behavior on pathological inputs
  const start = Date.now();
  const pathologicalInputs = [
    "[Kaputt](https://example.com/" + "(".repeat(20000),
    "[".repeat(20000) + "](https://example.com/a_(b))",
    "[a](https://example.com/a_(b ".repeat(5000)
  ];
  for (const input of pathologicalInputs) {
    const out = Core.renderInlineMarkdown(input);
    assert.equal(typeof out, "string");
    assert.equal(out.includes("<a"), false);
  }
  assert.ok(Date.now() - start < 500, "link parser should run in linear time");
});
