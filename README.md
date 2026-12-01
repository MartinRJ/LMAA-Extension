# LMAA Extension

Eine persönliche Chrome-Erweiterung, die aus YouTube-Videos kompakte Briefings erzeugt. Sie übernimmt einen YouTube-Link, lädt verfügbare Untertitel direkt im Browser oder optional über einen konfigurierbaren RapidAPI-Provider und erzeugt das Briefing über die OpenAI Responses API mit exakt `gpt-5.6-sol`.

Die Extension ist ein eigenständiger Browser-Port des Android-Projekts [MartinRJ/LMAA](https://github.com/MartinRJ/LMAA). Das Hauptprojekt bleibt die Referenz für Produktidee, Sicherheitsgrenzen, Providerverhalten und Briefing-Stile; diese Extension benötigt die Android-App jedoch nicht.

## Aktuell in 1.2.0

- Unter **Historie → Titel, Kanal oder Video-ID suchen** filtert die Liste bei jedem Tastendruck nach Titel, Kanalname, Video-ID oder Kurz-URL (`?v=<videoId>`), unabhängig von Groß- und Kleinschreibung. Leere das Feld, um alle Briefings wieder anzuzeigen.
- Der Briefing-Chat kann für aktuelle Fragen im Web recherchieren. Die Quellen erscheinen als anklickbare Links direkt in der Antwort und bleiben beim Verlaufstransfer erhalten. Das Briefing selbst wird aus dem Videomaterial erstellt.
- Unter **Verwaltung → Verlauf importieren** siehst du, wie viele Briefings und Chatnachrichten neu hinzugekommen sind. Importierst du dieselbe Datei erneut, stehen beide Zähler auf null. Widersprechen sich bei gleicher Briefing-ID die Transkriptsprache oder der Anbieter, wird der gesamte Import abgebrochen.

### UX- & Android-Paritäts-Erweiterungen (Stand 30. November 2026)

- **Fokus-Schutz, klickbarer Toast rechts oben & Chat-Entwürfe pro Briefing (`lmaa-m9w`):** Fertige Briefings öffnen nur auf der freien Startseite direkt; ist ein anderes Briefing, ein Modal oder das Fokus-Panel offen, erscheint rechts oben ein klickbarer Toast (mit `✕` und automatischem Aufräumen), und getippte Chat-Entwürfe bleiben pro Briefing auch bei Wechseln erhalten.
- **Robuste Metadaten & Leer-Kanal-Darstellung (`lmaa-3nh`):** oEmbed-`r.ok`-Prüfung, Innertube-`playerResponse`-Fallback bei HTTP 401/403 ohne zusätzliche Requests, Sicherheitsnetz `YouTube-Video (?v=<id>)` mit leerem Kanal, Überschreibschutz bestehender Metadaten und saubere Formatierung ohne leere Trenner.
- **Titel & Kanal im Detail per Klick bearbeiten (`lmaa-6xb`):** Ein kompaktes Modal aktualisiert alle Briefings derselben `videoId` synchron (einschließlich offener Tabs) ohne Verlust des Chat-Entwurfs; bei leerem Kanal erscheint der klickbare Platzhalter „Kanal hinzufügen“.
- **Kurz-URL `?v=<videoId>` & Laufend-Hinweis (`lmaa-242`):** `?v=<videoId>` wird in History-Karten, im Detail-Header und in der Live-Suche unterstützt; direkt am URL-Feld erscheint ein schlichter Hinweis, wenn für dieselbe Video-ID bereits eine Analyse läuft (im eigenen oder in einem anderen Tab).
- **URL-Feld-Komfort (`lmaa-h4l`):** Ein „In YouTube öffnen“-Icon direkt im Eingabefeld öffnet die kanonische HTTPS-URL; eine platzneutrale asynchrone einzeilige Titel-/Kanal-Vorschau im Feld-Label nutzt erst einen History-Instant-Hit, dann einen 64er-LRU-Cache und zuletzt einen abbrechbaren Debounce.
- **Markdown-Links mit balancierten Klammern (`lmaa-48s`):** Sichere Unterstützung für HTTPS-URLs mit Klammern im Pfad (z. B. Wikipedia-Links), ohne XSS-, Scheme- oder Code-Span-Grenzen aufzuweichen.

## Neu in 1.1.0

- **Gezielte Frage** neben „Briefing erstellen“: vor dem Modellrequest pausieren,
  Anweisung eingeben und erst mit Absenden erstellen. Hat die Modellphase bereits
  begonnen, wird das reguläre Briefing zusätzlich gespeichert.
- **Chat zum Briefing** mit lokal gespeichertem Verlauf pro Briefing, Retry nach
  Fehler oder Neuladen und vollständiger gespeicherter Quelle. Keine Chat-
  Zusammenfassungen: ausschließlich die ältesten Nachrichten werden bei Platzmangel
  aus dem Request entfernt. Das konservative Budget beträgt 300.000 UTF-8-Bytes
  einschließlich Framing-Reserve; Quelle + letzte Frage allein zu groß → klarer
  Fehler statt stiller Kürzung. Alte Extension-Briefings ohne gespeichertes
  Transkript verwenden das vorhandene Briefing als Quelle.
- **Verwaltung → Verlauf exportieren/importieren** verwendet dasselbe JSON-v1-Format
  wie Android. Datei per Quick Share/USB übertragen und auf dem Zielgerät importieren.
  Briefings, vollständiger Quelltext, Chats und eigene Stile werden übernommen;
  identische IDs werden zusammengeführt, Konflikte vor jedem Schreiben verworfen.
  Kein Account, keine Keys im Export. Die Datei enthält persönliche Inhalte im
  Klartext. Maximal 64 MiB; wiederholter Import erzeugt keine Duplikate.
- Einfache Zeitmarken wie `[12:34]` oder `1:02:03` werden direkt zum jeweiligen Video
  verlinkt. Code, Formeln und vorhandene Markdown-Links bleiben unverändert.
- Aktiver Stil sichtbar, Standard geschützt, Ausgabesprache pro Stil, Snapshot beim
  Start; Neuerstellung aus dem Detail und Teilen/Dateiexport ergänzt.
- Lange Transkripte werden für die Briefing-Erstellung stilgerecht in Teile
  verarbeitet. **Das ist ausschließlich der Briefing-Pfad; der Chat komprimiert
  nichts.** Die Originalquelle bleibt gespeichert.
- RapidAPI: POST-Body, Gesamt-Timeout, Antwortlimit, Erfolgsstatuscodes,
  eingeschränkter cURL-Import ohne Shell-Ausführung, Defaults, sichtbarer Zähler
  sowie einzelne Key-Löschaktionen. Separate Connect/Read/Write-Timeouts bleiben
  eine OkHttp-/Android-Funktion; Browser-Fetch nutzt einen Gesamt-Timeout.
- Unterbrochene Analysen können mit ihrem gespeicherten Stil explizit fortgesetzt
  werden. Der Browser muss für eine laufende Anfrage geöffnet bleiben; nach
  Tab-Abbruch gibt es keine Zusage einer automatischen Hintergrundausführung.

Vorhandene Historie bleibt beim Update erhalten. Die Berechtigung
`unlimitedStorage` verhindert, dass gespeicherte Quellen/Chats am bisherigen
10-MiB-Storage-Kontingent scheitern; sie gewährt keine zusätzlichen Netzwerkziele.
Lokaler freier Speicher und die Importgrenzen bleiben maßgeblich.

## Funktionen

- YouTube-Links als `watch`, `youtu.be`, `shorts`, `live` und `embed` erkennen und auf eine validierte elfstellige Video-ID normalisieren
- URL der aktiven YouTube-Seite beim Klick auf das Extension-Symbol automatisch übernehmen; andernfalls nach Bestätigung eine YouTube-URL aus der Zwischenablage direkt analysieren
- URL-Feld mit „In YouTube öffnen“-Icon (kanonische HTTPS-URL), platzneutraler asynchroner Titel-/Kanal-Vorschau im Feld-Label und Laufend-Hinweis bei bereits aktiver Analyse derselben Video-ID
- Titel und Kanal über YouTube oEmbed (`r.ok`-geprüft) mit Innertube-`playerResponse`-Fallback bei HTTP 401/403 (ohne Extra-Requests), Überschreibschutz bestehender Metadaten und sauberer Darstellung auch bei leerem Kanal laden
- Titel und Kanal im Detail per Klick im Modal bearbeiten und synchron über alle Briefings derselben Video-ID aktualisieren
- Untertitel direkt über YouTubes Innertube-/Caption-Endpunkte abrufen
- optionaler, frei konfigurierbarer RapidAPI-Provider mit den Modi:
  - `Aus`
  - `Nur als Fallback`
  - `RapidAPI bevorzugt`
- Briefings direkt über die OpenAI Responses API mit exakt `gpt-5.6-sol` erzeugen
- Fokus-Schutz bei fertigen Briefings: direktes Öffnen nur auf der freien Startseite, sonst klickbarer Toast rechts oben; getippte Chat-Entwürfe bleiben pro Briefing erhalten
- eigene Briefing-Stile anlegen, auswählen und löschen
- Briefings lokal in `chrome.storage.local` historisieren und per Live-Suche nach Titel, Kanal, Video-ID oder `?v=<videoId>` filtern
- vorhandene Briefings zur gleichen Video-ID erkennen und wahlweise öffnen oder neu erzeugen
- Markdown mit Überschriften, Hervorhebungen, Listen, Blockquotes, Tabellen, horizontalen Linien, Inline-Code, Codeblöcken, KaTeX-Formeln und sicheren HTTPS-Links (einschließlich balancierter Klammern im URL-Pfad) rendern
- mit Browser-Zurück (einschließlich Zurück-Maustaste) von einem Briefing zur Hauptansicht wechseln
- Briefings einschließlich Titel, Kanal und kanonischer YouTube-URL kopieren

Es gibt keinen LMAA-eigenen Server. Die Extension kommuniziert ausschließlich direkt mit YouTube, OpenAI und – falls aktiviert – einem RapidAPI-Host unter `*.p.rapidapi.com`.

## Installation als entpackte Erweiterung

1. Dieses Repository herunterladen oder klonen.
2. In Chrome `chrome://extensions` öffnen.
3. Den **Entwicklermodus** aktivieren.
4. **Entpackte Erweiterung laden** wählen.
5. Den Ordner auswählen, der `manifest.json` enthält.
6. Über das Extension-Symbol LMAA in einem neuen Tab öffnen.
7. Unter **Verwaltung** den persönlichen OpenAI-Key eintragen und optional RapidAPI konfigurieren.

Nach Änderungen an `manifest.json` oder `network-rules.json` muss die Erweiterung unter `chrome://extensions` über **Neu laden** vollständig neu geladen werden. Anschließend einen bereits geöffneten LMAA-Tab ebenfalls neu öffnen oder aktualisieren.

## Verwendung

1. Einen vollständigen YouTube-Link einfügen.
2. **Briefing erstellen** (oder **Gezielte Frage**) wählen.
3. Falls bereits ein Briefing für dieselbe Video-ID existiert, entweder das neueste vorhandene Briefing öffnen oder bewusst ein neues erstellen.
4. Das fertige Briefing in der Historie öffnen oder kopieren.

RapidAPI ist für neue Installationen standardmäßig ausgeschaltet. Der direkte YouTube-Pfad benötigt keinen API-Key, verwendet aber eine undokumentierte YouTube-Schnittstelle und kann deshalb durch Änderungen oder Zugriffsbeschränkungen von YouTube ausfallen.

## Konfiguration

### OpenAI

- Modell: fest auf `gpt-5.6-sol`
- API: OpenAI Responses API
- Requests verwenden `store: false`. Briefings laufen ohne Modell-Tools, Chats mit optionaler Websuche.
- der aktive Stil bestimmt Inhalt, Sprache, Struktur und Ausgabeformat

### RapidAPI

Das mitgelieferte Default-Profil verwendet `youtube-transcripts.p.rapidapi.com`. Endpoint und erlaubte Header können in der Verwaltung angepasst werden. Unterstützte Platzhalter sind:

- `{{canonical_url}}`
- `{{video_id}}`
- `{{language}}`
- `{{rapidapi_key}}` ausschließlich als vollständiger Wert von `X-RapidAPI-Key`

Providerantworten werden nicht an ein providerspezifisches JSON-Schema gebunden. Die geprüfte Rohantwort wird unverändert als klar markierter, unvertrauenswürdiger Datenblock an OpenAI übergeben.

## Berechtigungen

Die Erweiterung fordert nur die für den lokalen Workflow erforderlichen Berechtigungen an:

- `storage`: Einstellungen, Stile und Historie lokal speichern
- `unlimitedStorage`: vollständige Transkripte und Chatverläufe lokal ohne das 10-MiB-Standardkontingent speichern
- `activeTab`: beim bewussten Klick auf das Extension-Symbol die URL des aktiven YouTube-Tabs übernehmen
- `clipboardRead`: beim Öffnen optional eine enthaltene YouTube-URL erkennen (die Verwendung erfolgt erst nach Bestätigung)
- `https://*.youtube.com/*`: Metadaten, Playerdaten und Captions abrufen
- `api.openai.com`: Briefings erzeugen
- `*.p.rapidapi.com`: optional konfigurierte RapidAPI-Provider aufrufen
- `declarativeNetRequestWithHostAccess`: den von Chrome automatisch gesetzten `Origin`-Header ausschließlich für den intern markierten LMAA-Innertube-Playerrequest entfernen; YouTube beantwortet diesen Request mit Extension-Origin andernfalls mit HTTP 403

Die Netzwerkregel ist in `network-rules.json` eng auf den LMAA-Marker, `www.youtube.com` und den Request-Typ `xmlhttprequest` begrenzt.

## Sicherheit und BYOK

Die Extension enthält keine API-Keys. OpenAI- und RapidAPI-Keys werden vom Nutzer zur Laufzeit eingegeben.

Wichtig: Dieser Browser-Port speichert Einstellungen derzeit in `chrome.storage.local`. Das bietet nicht den Keystore-/Tink-Schutz der Android-App und ist nicht mit serverseitiger Secret-Verwahrung gleichwertig. Die Extension ist deshalb nur für den persönlichen Einsatz mit separaten, möglichst restriktiven Projektkeys, niedrigen Ausgabenlimits und regelmäßigem Verbrauchsmonitoring gedacht.

- niemals Schlüssel in JavaScript, HTML, Manifest, Tests oder Git eintragen
- keine Key-Dateien committen
- bei verdächtigem Verbrauch Keys sofort widerrufen und ersetzen
- vor einer Verteilung an weitere Nutzer die Secret-Architektur neu bewerten

Eingehende URLs, Metadaten, Transkripte, Suchergebnisse und Modell-Markdown gelten als unvertrauenswürdig. Die Extension validiert Video-IDs und Netzwerkziele, führt kein geliefertes HTML aus und begrenzt gerenderte Links auf HTTPS.

## Architektur & Multi-Tab-Synchronisation

Die Extension folgt einem klaren 3-Schichten-Schnitt auf einem minimalen Manifest-V3-Unterbau:

- **`lmaa-core.js` (pure Verträge, ohne DOM/Netzwerk):** URL- und Video-ID-Validierung, 3-stufige Metadaten-Auflösung und Sanitisierung, RapidAPI-Templates und eingeschränkte cURL-Teilmenge, Innertube-/Caption-Auswahl, OpenAI-Responses-Payloads, sicheres Markdown (einschließlich balancierter Link-Klammern und Zeitmarken), Fokus-/Auto-Open-Policy, Chat-Entwürfe, LRU-Vorschau-Cache sowie Suche und Job-Matching.
- **`lmaa-data.js` (Chat-Budget & portabler Datentransfer):** verlustfreie Chat-Kontext-Budgetierung (300.000 UTF-8-Bytes einschließlich Framing-Reserve, ohne Zusammenfassungen) sowie Export, Validierung und konfliktfreies Zusammenführen des JSON-v1-Verlaufsarchivs (`lmaa-history`).
- **`lmaa.js` + `lmaa.html` (UI, Persistenz & Orchestrierung):** Oberfläche, Toast-Stack rechts oben, Modals, `chrome.storage.local`-Persistenz sowie Analyse- und Chat-Orchestrierung (inklusive Offline-Formelrendering über `vendor/katex/` mit `trust: false`).
- **`background.js` + `network-rules.json` (MV3-Unterbau):** minimaler Service Worker zum Öffnen von LMAA im neuen Tab und eng begrenzte `declarativeNetRequest`-Origin-Regel für den markierten YouTube-Innertube-Request.

**Multi-Tab-Synchronisation:** Pro geöffnetem Extension-Tab läuft maximal ein aktiver Analysejob (`activeJob`). Mehrere offene LMAA-Tabs koordinieren konkurrierende Schreibzugriffe und laufende Operationen über Web Locks (`navigator.locks` für `lmaa-history`, `lmaa-analysis-<id>` und `lmaa-chat-<id>`) sowie `chrome.storage.onChanged`. Änderungen an Historie, Metadaten, Detailansicht oder Laufend-Hinweisen synchronisieren dadurch live über offene Tabs hinweg, ohne getippte Chat-Entwürfe zu verwerfen.

## Entwicklung und Tests

Die Kernlogik (`lmaa-core.js`, `lmaa-data.js`, `lmaa.js`) besitzt `0` externe Laufzeit-Dependencies; für Mathematikformeln in der UI ist KaTeX offline unter `vendor/katex/` mitgeliefert (`trust: false`).

Das Testkonzept ist zweistufig aufgebaut und arbeitet vollständig mit synthetischen Daten:

### 1. Synthetische Node-Tests (Standard, ohne Playwright)

Mit installiertem Node.js laufen alle **53** synthetischen Unit-, Contract- und `node:vm`-DOM-Harness-Tests direkt ohne Browser-Abhängigkeiten:

```powershell
node --test lmaa-core.test.cjs lmaa-data.test.cjs
```

Die Suite deckt unter anderem folgende Verträge ab:

- RapidAPI-Defaultprofil, Template-Ersetzung, eingeschränktes cURL-Parsing und Host-/Keygrenzen
- YouTube-Innertube-Request, Caption-Auswahl sowie oEmbed-/Innertube-Metadatenauflösung inkl. Überschreibschutz und Leer-Kanal-Formatierung
- OpenAI Responses mit exakt `gpt-5.6-sol`, `store: false` und leerer Toolliste (Briefing) bzw. optionaler Websuche (Chat)
- Fokus-Schutz, klickbarer Toast rechts oben und Chat-Entwürfe pro Briefing im `node:vm`-DOM-Harness
- Metadaten-Bearbeitung pro `videoId`, Kurz-URL `?v=<videoId>` in Anzeige/Suche, Laufend-Hinweis sowie URL-Feld-Vorschau (History-Instant-Hit, LRU-Cache, Debounce)
- sicheres Markdown für Tabellen, Blockquotes, HTTPS-Zeitmarkenlinks und HTTPS-Links mit balancierten Klammern
- Verlaufsexport/-import im JSON-v1-Format, Chat-Budgetierung, Unicode-sicheres Chunking und Auswahl des neuesten Briefings bei Duplikaten
- Manifest-Berechtigungen und die eng begrenzte Origin-Regel

`scratch.js` enthält optionale Live-Smokes. Sie können echte Providerkosten oder RapidAPI-Kontingent verbrauchen und sollten nur bewusst mit separaten Testkeys verwendet werden.

### 2. Optionaler Playwright-Browser-Smoke (`tests/browser-smoke.cjs`)

`tests/browser-smoke.cjs` lädt die echte entpackte Extension in ein isoliertes Chromium-Profil und prüft frühe/späte gezielte Fragen, Stil-Snapshots, Zeitmarken, Chat-Persistenz/Isolation/Retry, Live-Suche, Export/Import ohne Duplikate, unterbrochene Jobs, langes Transkript und schmale Dark-Mode-Darstellung. Alle Provider werden gemockt; es werden keine echten Schlüssel und keine kostenpflichtigen Requests verwendet.

Getestet mit Playwright **1.57.0** (Apache-2.0, ausschließlich Testwerkzeug, keine Produkt-Dependency). Installation beispielsweise in `work/testing`:

```sh
npm install --prefix work/testing --no-save playwright@1.57.0
node work/testing/node_modules/playwright/cli.js install chromium
LMAA_PLAYWRIGHT="$PWD/work/testing/node_modules/playwright" node tests/browser-smoke.cjs
```

Optional setzt `LMAA_CHROMIUM` den Chromium-Pfad und `LMAA_TEST_WORK` das Verzeichnis für temporäre Profile, synthetischen Export und Screenshots (Standard: das ignorierte Verzeichnis `work/`). Der Test entfernt sein Browserprofil danach selbstständig.

**Teststand (Stand 30. November 2026):** **53/53** Node-Tests (`lmaa-core.test.cjs` + `lmaa-data.test.cjs` inkl. `node:vm`-DOM-Harness) bestehen; die sechs UX- & Android-Paritäts-Erweiterungen vom 30. November 2026 wurden zusätzlich manuell in Chrome abgenommen. Playwright war am 30. November 2026 lokal nicht installiert; der letzte automatisierte Lauf von `tests/browser-smoke.cjs` ist historisch vom 8. November 2026 (damals 22 Node-Tests plus Browser-Smoke mit synthetischen Providerantworten).

## Projektstruktur

| Datei / Ordner | Zweck |
|---|---|
| `manifest.json` | Manifest V3, Host- und API-Berechtigungen |
| `background.js` | MV3 Service Worker, öffnet LMAA über das Extension-Symbol |
| `network-rules.json` | eng begrenzte `declarativeNetRequest`-Origin-Regel für YouTube Innertube |
| `lmaa.html` | Benutzeroberfläche, Toast-Container, Modals und Styles |
| `lmaa.js` | UI, Multi-Tab-Sync, `chrome.storage.local`-Persistenz und Analyse-/Chat-Orchestrierung |
| `lmaa-core.js` | pure Provider-, Metadaten-, Markdown-, UI-Policy-, Such- und Promptverträge |
| `lmaa-data.js` | Chat-Kontext-Budgetierung (`chatContext`, `CHAT_INSTRUCTIONS`) und JSON-v1-Transferlogik (`portableBriefing`, `validateArchive`, `exportArchive`, `mergeArchive`) |
| `vendor/katex/` | lokal gevendortes Offline-KaTeX-Bundle (`katex.min.js`, `katex.min.css`, `fonts/`, MIT-`LICENSE`), gerendert mit `trust: false` |
| `vendor/katex/PROVENANCE.txt` | Version, Quelle, MIT-Lizenz und SHA-256-Prüfsummen des Offline-KaTeX-Bundles |
| `lmaa-core.test.cjs` | synthetische Contract- und `node:vm`-DOM-Harness-Tests |
| `lmaa-data.test.cjs` | synthetische Chat-Budget-, JSON-v1-Transfer-, Zeitmarken-, Chunking- und RapidAPI-Tests |
| `tests/browser-smoke.cjs` | optionaler Playwright-Browser-Smoke mit synthetischen Providern |
| `AGENTS.md` | kompakte Architektur-, Sicherheits-, Test- und Betriebsregeln für das Repository |
| `docs/plan-toast-und-android-paritaet.md` | abgeschlossener Umsetzungsplan für Fokus-Schutz, Toast und Android-Parität |
| `scratch.js` | optionale, kostenbewusste Live-Smokes |

## Verhältnis zum Hauptprojekt

Das Android-Hauptprojekt befindet sich unter [github.com/MartinRJ/LMAA](https://github.com/MartinRJ/LMAA). Es bietet unter anderem die native Android-App mit Room-Historie, WorkManager-Wiederaufnahme und Keystore-/Tink-geschütztem BYOK-Speicher. Die Browserextension ist ein separater Port für den persönlichen Desktop-Workflow und kein Ersatz für diese Android-spezifischen Sicherheits- und Persistenzmechanismen.

Der Verlaufstransfer im JSON-v1-Format zwischen Extension und Android wurde im persönlichen Einsatz in beiden Richtungen bestätigt. Das gemeinsame Dateiformat ist im [Leitfaden für Verlauf und Chat](https://github.com/MartinRJ/LMAA/blob/main/docs/verlauf-und-chat.md) beschrieben.
