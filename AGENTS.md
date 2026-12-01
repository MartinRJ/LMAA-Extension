# AGENTS.md – LMAA-Extension

## Zweck & Kontext
- Lokale Chrome-MV3-Begleit-Extension zu `../LMAA` als persönlicher Battle-Test-MVP im Kontext der späteren Weiterentwicklung zu Scruncha.
- **0 Runtime-Dependencies** im Kern (`lmaa-core.js`, `lmaa-data.js`, `lmaa.js`), kein LMAA-Backend, keine Server-Abhängigkeit.
- OpenAI Responses API nutzt exakt `gpt-5.6-sol` (`store: false`, keine Briefing-Tools, optionale Websuche nur im Chat); volle `lmaa-history`-v1-Parität mit der Android-App.

## Architektur (3 Schichten)
1. `lmaa-core.js`: pure Logik ohne DOM/Netzwerk (URL-/Video-ID-Validierung, Metadaten-Fallback, RapidAPI-/OpenAI-Verträge, sicheres Markdown, Fokus-/Toast-Policies, Suche, LRU-Vorschau).
2. `lmaa-data.js`: Export/Import (`lmaa-history` v1), konfliktfreies Merge, Chat-Kontext-Budgetierung (300.000 UTF-8-Bytes) und Storage-Helfer.
3. `lmaa.js` + `lmaa.html`: UI, Persistenz, Multi-Tab-Koordination per `navigator.locks` und `chrome.storage.onChanged`, MV3-Unterbau in `background.js` und `network-rules.json`.
- Offline-Formelrendering über gevendortes KaTeX unter `vendor/katex/` mit `trust: false` (siehe `vendor/katex/PROVENANCE.txt`).

## Secret- & Schutzregeln
- Niemals `OpenAI API KEY.txt`, `youtube-transcripts Key.txt` oder `.env` lesen, ausgeben, loggen oder committen; keine echten Keys oder fremden Transkripte in Code, Tests oder Git.
- BYOK in `chrome.storage.local` bleibt eine bewusste persönliche MVP-Ausnahme (kein Keystore-/Tink-Äquivalent; vor Verteilung neu bewerten).
- `../CovidAmpel` ist absolutes Tabu (keinerlei Lese- oder Schreibzugriffe).

## Verifikation & Tracking
- Pflicht-Checks vor jedem Commit:
  - `node --check lmaa-core.js lmaa-data.js lmaa.js background.js tests/browser-smoke.cjs`
  - `node --test lmaa-core.test.cjs lmaa-data.test.cjs`
- UI-Änderungen zusätzlich manuell in Chrome (`chrome://extensions` → Neu laden) bzw. über den optionalen Playwright-Smoke `tests/browser-smoke.cjs` prüfen.
- Bei Security-, Parser- oder Rollback-Grenzen zusätzlich 2–3 gezielte manuelle Mutation-Gegenproben fahren.
- Defect-Tracking läuft über `../BeadsTracker/scripts/tracker_cli.py ... --project lmaa` (UI unter `http://127.0.0.1:3008`; niemals `beads-web.exe --help` oder `--version` aufrufen).

## Betrieb & Ton
- Windows / PowerShell 5.1: `;` statt `&&` verwenden; Python immer mit `PYTHONUTF8=1` und `PYTHONDONTWRITEBYTECODE=1` starten.
- Alle Textdateien strikt als **UTF-8 ohne BOM** und **LF-only** speichern; kein ungefragter `git push`.
- Menschlicher, direkter Ton: bei kurzen Eingaben ohne Höflichkeitsformen knapp und sachlich antworten.
