# Umsetzungsplan — LMAA-Extension: Fokus-Schutz, Toast rechts oben & Android-Parität

- **Stand:** 2026-11-29 (Basis: `LMAA-Extension` `main` @ `d941471`, `23/23` Unit-Tests grün unter Node `v24.14.0`)
- **Ticket-Board:** LMAA Beads-Board (`http://127.0.0.1:3008`, Workspace `E:\Eigene Dateien\Eigene Projekte\LMAA\defect_tracker_setup\staged_workspace`, Label `extension`)
- **Zweck:** Vollständige, chat-unabhängige Festschreibung aller Nutzerentscheidungen, Code-Befunde, Eingabeverträge und TDD-Schritte vor der Umsetzung.

---

## 1. Verbindliche Nutzer-Entscheidungen (2026-11-29)

1. **Auto-Open vs. klickbarer Toast rechts oben (`lmaa-m9w`):**
   - **Freie Startseite:** Befindet sich der Nutzer auf `#view-home` (`currentBriefing === null`), ohne offenes Modal (`#manageOverlay`, `#duplicateOverlay`) und ohne offenes Fokus-Panel (`#focusPanel.hidden === true`) und ist es kein Hintergrund-/pausierter Job (`!job.background && !job.paused`), öffnet das fertig generierte Briefing weiterhin direkt.
   - **Anderes Briefing / Modal / Fokus-Panel / Hintergrund:** Sobald ein anderes Briefing B geöffnet ist (oder ein Modal/Fokus-Panel offen ist), erfolgt **kein** automatischer Tab-/View-Wechsel. Stattdessen wird die Historie aktualisiert und **rechts oben** erscheint ein klickbarer Toast mit Videotitel, Klick zum Öffnen und `✕`-Button.
   - **Chat-Entwürfe pro Briefing:** Getippter Text im `#chatInput` darf weder durch Hintergrund-Abschlüsse noch durch manuelles Wechseln zwischen Briefings verloren gehen.
2. **Ein aktiver Job pro Extension-Tab bleibt ausreichend:**
   - Bewusst **kein** Umbau auf Multi-Job-Steuerung innerhalb desselben Tabs (`activeJob`-Modell bleibt). Multi-Tab-Parallelität ist bereits über `navigator.locks` + `chrome.storage.onChanged` abgesichert.
3. **Android-Spezifika bewusst ausgeschlossen:**
   - Nicht übernommen werden Android-spezifische Themen (`singleTask`, WorkManager-Foreground, Chaquopy, Tink/Keystore, `de.lmaa.app.testbed`) sowie der kompakte Detail-Header (`lmaa-frk`, da im Extension-Detail oben ohnehin nur Zurück/Titel/Meta stehen und die 4 Aktionsbuttons unten liegen).

---

## 2. Ticket-Übersicht & empfohlene Umsetzungsreihenfolge

Alle 6 Pakete sind sauber in 1-Task-Slices geschnitten und folgen strikt Funktionslevel-TDD (`RED -> GREEN -> REFACTOR`) mit `node --test lmaa-core.test.cjs lmaa-data.test.cjs` (und anschließendem Browser-Smoke-Check).

| Reihenfolge | Ticket | Prio | Typ | Scope / Kernänderungen | Berührte Dateien |
|---:|---|---|---|---|---|
| 1 | **`lmaa-m9w`** | P1 | `bug` | **Fokus-Schutz, Toast-Stack rechts oben & Chat-Entwürfe pro Briefing** | `lmaa-core.js`, `lmaa.html`, `lmaa.js`, `lmaa-core.test.cjs`, optional `tests/browser-smoke.cjs` |
| 2 | **`lmaa-3nh`** | P2 | `bug` | **oEmbed-401-Fix (`r.ok`), Innertube-`playerResponse`-Fallback, Überschreibschutz & Leer-Kanal-Darstellung** *(Android-Parität `lmaa-o3w`)* | `lmaa-core.js`, `lmaa.js`, `lmaa-core.test.cjs`, `lmaa-data.test.cjs` |
| 3 | **`lmaa-6xb`** | P2 | `feature` | **Titel & Kanal im Detail per Klick im Modal bearbeiten** *(Android-Parität `lmaa-8jz`)* | `lmaa-core.js`, `lmaa.html`, `lmaa.js`, `lmaa-core.test.cjs`, `lmaa-data.test.cjs` |
| 4 | **`lmaa-242`** | P2 | `feature` | **Kurz-URL `?v=<videoId>` in History/Detail/Suche + KISS-Laufend-Hinweis am URL-Feld** *(Android-Parität `lmaa-m2f`, `lmaa-ncx`)* | `lmaa-core.js`, `lmaa.html`, `lmaa.js`, `lmaa-core.test.cjs` |
| 5 | **`lmaa-h4l`** | P2 | `feature` | **URL-Feld: „In YouTube öffnen“-Icon & platzneutrale asynchrone Titel-/Kanal-Vorschau** *(Android-Parität `lmaa-fwx`)* | `lmaa-core.js`, `lmaa.html`, `lmaa.js`, `lmaa-core.test.cjs` |
| 6 | **`lmaa-48s`** | P3 | `bug` | **Markdown-Links mit balancierten Klammern im URL-Pfad** *(Android-Parität `SafeMarkdown.kt:48`)* | `lmaa-core.js`, `lmaa-core.test.cjs` |

---

## 3. Technische Details & Eingabeverträge je Ticket

### 3.1 `lmaa-m9w` — Fokus-Schutz, Toast rechts oben & Chat-Entwürfe pro Briefing
- **Bisheriger Defekt:**
  - `lmaa.js:710`: `if (!job.background && !job.paused && $("focusPanel").hidden) openBriefing(b.id);` ignoriert `currentBriefing !== null` sowie offene `.overlay`-Modals (`#manageOverlay`, `#duplicateOverlay`).
  - `lmaa.html:146` + `lmaa.js:329` + `lmaa.js:338-343`: Einzelnes globales `<textarea id="chatInput">`, das bei `openBriefing()` bedingungslos geleert und bei `showHome()` nicht gesichert wird.
- **Pure Policy in `lmaa-core.js`:**
  - `shouldAutoOpenCompletedBriefing({ isBackground, isPaused, isFocusPanelOpen, hasOpenBriefing, hasOpenModal })`: gibt nur `true` zurück, wenn alle 5 Bedingungen `false` sind.
  - Draft-Helfer (`saveChatDraft`, `getChatDraft`, `clearChatDraft`) auf einer `Map<briefingId, string>`: Leere/reine Whitespace-Entwürfe nicht unnötig anreichern bzw. sauber entfernen; beim Verlassen/Wechseln (`openBriefing`, `showHome`, `input`-Event) sichern; beim Öffnen wiederherstellen; erst nach erfolgreichem Chat-Submit (`lmaa.js:871`) oder beim Löschen (`deleteBriefing()`) entfernen.
- **Toast-UI (`lmaa.html`, `lmaa.js`):**
  - `#toastContainer`: `position: fixed; top: 66px; right: 16px; z-index: 40; display: flex; flex-direction: column; gap: 10px; max-width: min(360px, calc(100vw - 32px));` (`aria-live="polite"`), unter `.topbar` (`54px`, `z-index: 10`) und unter `.overlay` (`z-index: 50`).
  - Jede Toast-Karte ist per `briefingId` eindeutig (`data-briefing-id`), enthält sanitisierten Titel (via `textContent`, kein `innerHTML` mit Untrusted-Text), primäre Klickfläche / Button „Öffnen“ (`openBriefing(id)` + Toast entfernen) und separaten `✕`-Button.
  - Automatisches Aufräumen: Öffnet der Nutzer dasselbe Briefing manuell aus der Historie oder löscht es, wird der zugehörige Toast mitentfernt.

### 3.2 `lmaa-3nh` — oEmbed-401-Fix, Innertube-`playerResponse`-Fallback & Leer-Kanal-Darstellung
- **Bisherige Defekte:**
  - `lmaa.js:626-630`: `fetch(oembed)` prüft nicht `r.ok`; ein Fehler-JSON ohne `title`/`author_name` setzt `undefined` (bricht `exportArchive`).
  - `fetchTranscriptNative()` (`lmaa.js:510-563`) lädt YouTubes `playerResponse` (mit `videoDetails.title` & `videoDetails.author`), verwirft sie aber beim Rückgabewert `{ content, label }`.
  - Fallback setzt `"Unbekannt"` / `"Unbekannt"` statt `YouTube-Video (?v=<videoId>)` / `""`.
  - Leerer Kanal (`channel: ""`, z. B. aus Android-Importen) erzeugt in `lmaa.js:266` (`" · "`) und `lmaa.js:326` (`"Kanal:  · Erstellt:"`) leere Trenner.
- **Lösung (3-stufig, analog Android Option 2a):**
  1. `fetchTranscriptNative()` extrahiert `videoDetails.title` & `videoDetails.author` streng isoliert (`try/catch`, Typprüfung `typeof === "string"`, Sanitisierung/Trimming, Limits `300`/`200` Zeichen) als optionales `embeddedMetadata` — ohne den Transkriptabruf bei Strukturänderungen je zu brechen.
  2. Metadaten-Auflösung (`resolveVideoMetadata`): Stufe 1 oEmbed (mit `r.ok`-Check + Sanitisierung) -> Stufe 2 `embeddedMetadata` aus `playerResponse` (wenn oEmbed 401/403/fehlerhaft; Transkript- und oEmbed-Aufruf so anordnen bzw. kombinieren, dass `embeddedMetadata` für den Fallback bereitsteht!) -> Stufe 3 Sicherheitsnetz `title = "YouTube-Video (?v=<videoId>)"`, `channel = ""`.
  3. Überschreibschutz: Existiert zu derselben `videoId` in `BRIEFINGS` bereits ein echter/editierter Titel (kein Fallback-Titel) oder ein nicht-leerer Kanal, werden diese bei einem degradierten Fallback übernommen statt verschlechtert.
  4. Pure Formatierungshelfer in `lmaa-core.js` für History-Metazeile, Detail-Meta und Copy/Share-Export (Zeile `Kanal:` bei leerem Kanal weglassen).

### 3.3 `lmaa-6xb` — Titel & Kanal per Klick bearbeiten (`lmaa-8jz`)
- Klick auf `#detailTitle` oder den Kanal-Slot in `#detailMeta` (`lmaa.html:129-130`) öffnet ein kompaktes `.overlay`-Modal mit voreingefülltem Eingabefeld, **OK** und **Abbrechen** (`Enter` speichert, `Esc` schließt).
- Titel: sanitisiert, max. `300` Zeichen, non-blank (OK bei leerem Titel deaktiviert).
- Kanal: sanitisiert, max. `200` Zeichen, darf leer sein; bei leerem Kanal zeigt der Detail-Header im selben Slot den dezenten klickbaren Platzhalter „Kanal hinzufügen“.
- Persistenz: Atomares Update unter `navigator.locks` in `chrome.storage.local` über alle Briefings derselben `videoId` (1:1-Parität zu Androids normalisierter `videos`-Tabelle; `lmaa-history` v1 bleibt voll kompatibel, da `title`/`channel` kein Konfliktfeld sind). `chrome.storage.onChanged` aktualisiert auch andere offene Tabs, ohne `#chatInput` zu leeren.

### 3.4 `lmaa-242` — Kurz-URL (`?v=<videoId>`) & KISS-Laufend-Hinweis (`lmaa-m2f`, `lmaa-ncx`)
- **Kurz-URL:** `?v=<videoId>` kompakt in History-Karten (`lmaa.js:265-266`) und im Detail-Header (`lmaa.js:326`) anzeigen; History-Suche (`lmaa.js:261`) durchsucht zusätzlich `b.videoId` und `?v=<videoId>`.
- **Laufend-Hinweis (KISS):** Solange für die aus `#ytUrl` geparste `videoId` ein aktiver Job läuft — entweder im aktuellen Tab (`activeJob`) oder tab-übergreifend in `chrome.storage.local` (`lmaa_job_*` mit aktivem Status) — erscheint direkt am Feld ein schlichter Hinweis (*„Für diesen Link läuft bereits eine Analyse.“*), ohne das Feld zwangsweise zu leeren.

### 3.5 `lmaa-h4l` — URL-Feld Open-Icon & platzneutrale asynchrone Vorschau (`lmaa-fwx`)
- Kompaktes „In YouTube öffnen“-Icon direkt am/im `#ytUrl`-Feld (sichtbar/aktiv nur bei gültiger 11-stelliger `videoId`, öffnet strikt die kanonische HTTPS-URL `https://www.youtube.com/watch?v=<videoId>`).
- Platzneutrale einzeilige Vorschau (`<Titel> · <Kanal>` bzw. `<Titel>`, `overflow: hidden; text-overflow: ellipsis; white-space: nowrap`) ohne zusätzliche vertikale Blockhöhe für die History-Liste:
  1. Instant-Hit aus lokaler `BRIEFINGS`-History (ignoriert Fallback-Titel `YouTube-Video (?v=...)`),
  2. In-Memory-LRU-Cache (`max = 64`),
  3. abbrechbarer `250 ms`-Debounce + `AbortController` gegen oEmbed mit stiller Fehlerbehandlung (`401`/Offline zeigt keinen Fehler).

### 3.6 `lmaa-48s` — Markdown-Links mit balancierten Klammern (`SafeMarkdown.kt:48`)
- Link-Parser in `lmaa-core.js:296` von `https:\/\/[^\s)]+` auf sicheren Parser mit balancierten Klammern im URL-Pfad umstellen (z. B. Wikipedia-URLs), ohne unsichere Schemes (`javascript:`, `data:`), XSS-Eskapierung oder Code-Span-Schutz aufzuweichen.

---

## 4. Verifikations- & Prozess-Checkliste pro Umsetzungspaket

1. **Strikte TDD (`RED -> GREEN -> REFACTOR`):** Pure Logik zuerst in `lmaa-core.js` / `lmaa-data.js` mit fehlschlagenden Tests in `lmaa-core.test.cjs` / `lmaa-data.test.cjs` absichern (`node --test lmaa-core.test.cjs lmaa-data.test.cjs`).
2. **Kein Secret-Leak, keine neuen npm-Dependencies (`0` externe Pakete), `UTF-8` ohne BOM, `LF`-only.**
3. **Browser-Smoke (`tests/browser-smoke.cjs`):** Falls Playwright verfügbar, E2E-Abdeckung (insb. für `lmaa-m9w` Toast + Chat-Draft-Erhalt) mitlaufen lassen; ansonsten klar als manuelle Chrome-Abnahme ausweisen.
4. **Kleine, saubere Commits je Ticket** in `LMAA-Extension` (ohne ungefragten Push) + Status-Update im LMAA-Beads-Board.
