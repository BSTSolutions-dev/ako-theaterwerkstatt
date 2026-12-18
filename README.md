# Theaterwerkstatt: Licht und Ton im Browser

**Status:** Lokaler Prototyp mit simulierten Geräten. Noch keine echten Geräte, keine Anmeldung, keine produktive Installation.

## Ziel

Eine lokale, touchfreundliche Weboberfläche für Licht und Ton. Im Alltag reichen verständliche Regler und Szenen wie „Sprechveranstaltung“. Die Profifunktionen der Geräte bleiben von der einfachen Bedienoberfläche getrennt. Das Projekt ist für den eigenen Einsatz gedacht, nicht als allgemeines Produkt.

## Architekturentscheidungen

### ADR-001 · Eine Installation, ein Raum
**Entscheidung:** Ein lokaler Server ist der gemeinsame Einstieg für Wanddisplay, Tablet und PC. Browser sprechen nur mit ihm, nie direkt mit den Geräten. Der Server verwaltet Gerätekonfiguration und Live-Zustand und verteilt Änderungen an alle angemeldeten Bedienoberflächen. Keine Mehrraum- oder Mandanten-Infrastruktur.

**Konsequenz:** Zwei Browser arbeiten am selben Zustand. Ein Browser-Reload ändert keine Geräteeinstellungen. Meldet der Mixer eine Änderung aus einer anderen Oberfläche, übernimmt der Server sie als Geräte-Feedback. Ein gesendeter DMX-Wert bleibt dagegen als gesendet gekennzeichnet.

### ADR-002 · Geräte als konfigurierbare Plugins anbinden
**Entscheidung:** Ein Plugin implementiert ein Protokoll; ein Geräteprofil ist eine gespeicherte Instanz davon. Das Profil enthält eine stabile Geräte-ID, Plugin-ID, Verbindungsdaten und die Zuordnung von Kanälen oder Leuchten. Ein Admin kann Instanzen konfigurieren und aktivieren.

- **Soundcraft Ui:** [fmalcher/soundcraft-ui](https://github.com/fmalcher/soundcraft-ui) serverseitig hinter unserer Plugin-Schnittstelle kapseln. Zuerst Fader, Mute und Geräte-Feedback. Ui16 im Labor prüfen, Ui24R separat abnehmen. Weitere Funktionen nach Modell und Firmware verifizieren und nur gezielt im UI freigeben.
- **Art-Net/DMX:** Eigenes Modul nach [Art-Net-Spezifikation](https://art-net.org.uk/art-net-specification/). Node-Ziel, Universum, Startadresse und Leuchtenprofil gehören in die Konfiguration. Zuerst Dimmer über ArtDmx.
- **Plugin-Vertrag:** Stabile Plugin-ID, validierbare Konfiguration, unterstützte Funktionen, Verbindungsstatus, Befehle und Zustandsereignisse, soweit das Gerät sie liefert. Der Kern entscheidet über Rechte und Szenen; Plugins führen nur die freigegebenen Gerätebefehle aus.

**Konsequenz:** Simulation und echte Geräte nutzen dieselbe serverseitige Registry. Szenen referenzieren stabile Geräte- und Funktions-IDs (bei mehreren Kanälen auch die Kanal-ID), keine IPs oder Rohbefehle. Ein Wechsel von Simulation zu Hardware oder eine dritte Integration erfordert keinen Umbau der Szenenlogik. Registriert werden zunächst nur mitgelieferte Module; kein Marktplatz, kein Hot-Reload, keine Installation von Fremdcode.

### ADR-003 · Berechtigungen liegen im Kern, nicht im Plugin
**Entscheidung:** Der Server prüft jede Aktion. Live-Bedienung, Aktivierung freigegebener Szenen, Bearbeitung eigener Szenen und Anlagen-/Plugin-Konfiguration sind getrennte Rechte. Accounts werden administrativ angelegt. Kiosk ist eine Kombination aus Rechten und Anzeigeoptionen, kein eigener Kontotyp. „Abmelden ausblenden“ ist keine Sicherheitsgrenze.

**Konsequenz:** Ein Account darf z. B. „Sprechveranstaltung“ auslösen, ohne einzelne Fader anzufassen. Die Freigabe zur Szenenausführung erlaubt nur deren gespeicherte Aktionen und keinen direkten Gerätebefehl. Persönliche Szenen gehören dem Account; Änderungen brauchen beim Speichern eine erneute Passwortbestätigung. Weitergabe erfolgt als unabhängige Kopie, nicht als gemeinsame Bearbeitung. Ein optionaler Gastzugang kann auf freigegebene Szenen begrenzt werden und speichert keine eigenen Szenen. Falls das Hersteller-UI für Techniker freigegeben wird, bleibt sein Zugang von der Alltagsbedienung getrennt.

### ADR-004 · Teilausfälle sichtbar machen und Ausgänge nicht blind neu setzen
**Entscheidung:** Der Server führt eine Szene für erreichbare Geräte aus und meldet das Ergebnis pro betroffenem Gerät. Fehlgeschlagene Teile werden getrennt angezeigt. Keine automatische Rücknahme erfolgreich gesetzter Gerätewerte. Das Startverhalten ist serverweit konfigurierbar; Standard im Prototyp: keine Szene beim Start senden.

**Konsequenz:** Wenn beim Preset „Sprechveranstaltung“ der Mixer ausfällt, wird das Licht trotzdem gesetzt. Die UI meldet „teilweise ausgeführt“ und zeigt den Mixerfehler. Letzte bekannte Werte sind bei Verbindungsverlust keine Live-Bestätigung. Ein Neustart oder Reconnect allein löst keine Wiederholung alter Befehle aus. Was die Hardware ohne Server selbst hält, wird je Gerät in der Test-VM geprüft.

### ADR-005 · MQTT als optionale Anbindung für BSTTools
**Entscheidung:** MQTT ist standardmäßig aus und keine Voraussetzung für die lokale Bedienung. Bei Aktivierung veröffentlicht der Server nur ausdrücklich freigegebene Zustände und stellt nur ausdrücklich freigegebene Aktionen bereit. MQTT erhält eigene Zugangsdaten mit eingeschränkten Topic-Rechten; Befehle, Status und Verfügbarkeit bleiben getrennt. Kein Retain-Flag für Befehle; gespeicherte (retained) Befehle werden nicht ausgeführt.

**Konsequenz:** BSTTools kann die freigegebenen Funktionen als Entitäten abbilden und seine Benutzerrechte selbst verwalten. Die Theaterwerkstatt prüft trotzdem, ob der jeweilige MQTT-Befehl für die Verbindung freigegeben ist. MQTT spricht mit dem Kern, nicht direkt mit Soundcraft oder dem Art-Net-Node. Die konkrete Entitätszuordnung und das Topic-Schema bleiben offen.

### ADR-006 · Server in TypeScript (Node), Oberfläche in React
**Entscheidung:** Server und Oberfläche sind TypeScript. Der Server läuft auf Node und kapselt später [fmalcher/soundcraft-ui](https://github.com/fmalcher/soundcraft-ui) direkt hinter dem Plugin-Vertrag. Ein Go-Server wurde erwogen und verworfen, weil die Soundcraft-Bibliothek TypeScript ist und das Protokoll sonst neu gebaut und je Firmware geprüft werden müsste.

**Konsequenz:** Eine Sprache für Server und UI. Abhängigkeiten des Servers: nur `ws` (WebSocket). Die Oberfläche nutzt React, React Aria Components und eigene CSS-Tokens (siehe [docs/ui-design.md](docs/ui-design.md)).

## Art-Net-Licht (Plugin `artnet`)

Sendet ArtDMX (UDP, Port 6454) an einen Node und ein Universum. Profil-Beispiel für `data/profiles.json`; die Node-Adresse steht nur im Profil, nie im Code:

```json
{ "id": "licht-1", "name": "Licht", "plugin": "artnet", "enabled": true,
  "config": { "host": "<Node-IP oder Hostname>", "universe": 0, "refreshMs": 1000,
    "fixtures": [ { "id": "buehne", "name": "Bühne", "channel": 1 },
                  { "id": "publikum", "name": "Publikum", "channel": 2 } ] } }
```

Verhalten: Ein Wert (0..1 wird zu 0..255) gilt nur als **„gesendet“**, nie als bestätigt (DMX hat keine Rückmeldung). Der letzte Frame wird alle `refreshMs` (100..4000) wiederholt. Nach einem Serverneustart wird nichts gesendet, bis der erste Befehl kommt, damit der Raum nicht dunkel wird.

**Erreichbarkeit:** Standardmäßig (`poll: true`) sendet das Plugin alle `pollIntervalMs` (Standard 3000) ArtPoll an den Node. „Online“ gilt nur, solange ArtPollReply **von der Adresse des konfigurierten Nodes** eintrifft (Timeout: 3 Intervalle). Das zeigt, dass der Node lebt, nicht dass die Scheinwerfer dahinter funktionieren. Ohne Antwort bleibt das Gerät offline, der Kern sendet dann kein DMX und zeigt den Ausfall. Antworten schickt ein Node an UDP-Port 6454, darum lauscht das Plugin dort (`listenPort`); pro Rechner also nur ein Art-Net-Profil mit Polling, oder `poll: false` für Nodes, die nicht antworten (dann heißt „online“ nur: lokaler Socket geht und der Versand wurde nicht abgelehnt). Ein Fixture belegt einen 8-Bit-Kanal; 16 Bit, RGB-Fixtures und die Prüfung, ob der Node unser Universum ausgibt, folgen bei Bedarf. **Nur lokal gegen einen simulierten UDP-Node getestet, noch nicht an echter Hardware.**

Erster Test an echter Hardware: [docs/hardware-test-artnet.md](docs/hardware-test-artnet.md) (Prüfskript `npm run artnet:check -w server`, Sicherheitsgrenzen, Checkliste).

## Starten und testen

Voraussetzung: Node 22.

```sh
npm install
npm start        # baut die Oberfläche und startet den Server auf http://127.0.0.1:8080
npm test         # Servertests (vitest)
npm run typecheck
npm run dev      # Entwicklung: Server (8080) und Vite (5173) mit Proxy
```

Der Server lauscht standardmäßig nur auf `127.0.0.1` (`HOST`, `PORT`, `DATA_DIR` per Umgebungsvariable). Solange es keine Anmeldung gibt, nicht im Netz freigeben. Beim ersten Start legt er `data/profiles.json` und `data/scenes.json` mit simulierten Geräten an. Die Leiste „Simulation“ unten schaltet Geräte ausfallen (`SIM_CONTROLS=0` blendet sie aus).

**Stand des Prototyps:** Plugin-Registry, gespeicherte Geräteprofile, zwei simulierte Plugins (Mischpult mit Fader und Stumm je Kanal, Dimmer ohne Rückmeldung), Szene „Sprechveranstaltung“, Live-Abgleich in mehreren Browsern, Teilausfall-Anzeige. Nur simuliert geprüft, keine Hardware. **Noch nicht vorhanden:** Accounts und Rechte (der Test, dass ein reiner Szenen-Account keine Live-Regler setzen kann, folgt mit dem Account-System), Szenenbearbeitung, echte Plugins.

## Erster Meilenstein

1. **Lokal, ohne Hardware:** Plugin-Registry und gespeicherte Geräteprofile mit zwei simulierten Plugins aufsetzen. Im Browser einen Fader, Mute und Dimmer bedienen. Eine Licht-/Tonszene auslösen und Änderungen in zwei Browsern sehen.
2. **Lokal, mit Fehlerfällen:** Ein Plugin gezielt ausfallen lassen. Die Szene setzt den erreichbaren Teil; die UI zeigt den Teilausfall. Neustart und Reconnect lösen ohne konfigurierte Startaktion keine Gerätebefehle aus. Mit dem ersten echten Account-System testen, dass ein reiner Szenen-Account keinen direkten Live-Befehl ausführen kann.
3. **Isolierte Hardware-Test-VM:** Soundcraft Ui16 und Art-Net-Node nacheinander anbinden, ohne Browser oder Szenenlogik umzubauen. Ui24R und den tatsächlich eingesetzten Art-Net-Node separat abnehmen. Keine Produktions-Deployments.

## Arbeitsregeln

- Claude Code implementiert. Architekturentscheidungen und offene Fragen gehören ins Repository. Das Projekt ist mehrere Wochen in der Testphase; Änderungen in kleinen, nachvollziehbaren Schritten.
- Saubere Modulgrenzen, Tests für Rechte und Zustandsübergänge, keine dauerhaften Workarounds und keine hartcodierten IPs oder Secrets.
- GitHub-CI höchstens **zwei Läufe pro Tag insgesamt**. Keine automatischen Läufe für jeden Push oder Pull Request. Bis zu zwei geplante Läufe; manuelle Läufe zählen zum selben Tageslimit. Übrige Checks lokal bzw. in der Test-VM starten. Das ist zunächst eine Arbeitsregel, kein bereits eingerichteter Workflow.
- Erst Bedienabläufe für Lehrkräfte am Tablet testen. Technikeransichten und sensible Geräteeinstellungen bleiben von der Alltagsbedienung getrennt.

## Noch offen

- Touch-Layout prototypisieren: Tabs für Licht und Ton, gut erreichbare Szenen, große Touchflächen und eine Tipp-Alternative für wichtige Ziehgesten.
- Szenenformat und Kopierablauf festlegen. Anonyme Nutzung und Zugang zu nativen Geräteoberflächen gesondert entscheiden.
- Zuordnung von MQTT-Signalen zu Entitäten im Zielsystem prüfen.

**Technische Referenzen:** [Soundcraft-Ui-Bibliothek](https://fmalcher.github.io/soundcraft-ui/) · [Art-Net-Spezifikation](https://art-net.org.uk/art-net-specification/) · [W3C-Leitlinien für Web-Barrierefreiheit](https://www.w3.org/TR/wcag/).
