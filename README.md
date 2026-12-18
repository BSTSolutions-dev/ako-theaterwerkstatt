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

## Starten und testen

Voraussetzung: Node 22.

```sh
npm install
npm start        # baut die Oberfläche und startet den Server auf http://127.0.0.1:8080
npm test         # Servertests (vitest)
npm run typecheck
npm run dev      # Entwicklung: Server (8080) und Vite (5173) mit Proxy
```

**Konten:** Beim ersten Start legt der Server das Konto `admin` mit einem zufälligen Passwort an und gibt es einmal in der Konsole aus. Weitere Konten legt ein Admin an (Dialog „Konten“ in der Oberfläche für Konten mit `config`, oder per Konsole), es gibt keine Selbstregistrierung. Jede Änderung in der Oberfläche verlangt das Passwort des Admins erneut. Ein Admin kann sich nicht selbst sperren oder herabstufen, und das letzte aktive Admin-Konto bleibt erhalten. Passwort-Reset oder Sperre beenden alle Sitzungen des Kontos, auch offene Verbindungen:

```sh
TW_PASSWORD='mindestens 8 Zeichen' npm run account -w server -- add lehrer live,scene.run mixer-1,dimmer-buehne
npm run account -w server -- list      # weitere Befehle: rights, interfaces, password, disable, enable
```

Rechte: `live` (Fader, Stumm, Dimmer), `scene.run` (gespeicherte Szenen starten), `scene.edit` (eigene Szenen anlegen, ändern, löschen), `config` (geteilte Szenen verwalten, Anlage, Simulationsleiste). **Geräte (Interfaces):** Zusätzlich bekommt jedes Konto eine Liste der Geräte, die es benutzen darf (Geräte-IDs aus `profiles.json`, im Dialog „Konten“ als Auswahl, `*` = alle). Die Rechte sagen *was*, die Geräteliste sagt *wo*: Regler, Szenen starten und Szenen speichern wirken nur auf erlaubte Geräte. Eine geteilte Szene setzt für ein Konto nur den erlaubten Teil, der Rest erscheint als „Keine Berechtigung“. Szenen mit Aktionen auf nicht erlaubte Geräte kann das Konto weder speichern noch ändern oder löschen. Neue Konten haben standardmäßig keine Geräte. Feinere Rechte (einzelne Kanäle, Gruppen, Klassen) gibt es bewusst nicht. Die Prüfung läuft über eine einzige Funktion (`canUse` in `accounts.ts`), damit sie später feiner werden kann. Konten aus Dateien vor dieser Änderung behalten `*`.

Der Server prüft das Recht bei jeder WebSocket-Nachricht und liest es dabei neu: ein Konto nur mit `scene.run` kann Szenen starten, aber keine einzelnen Regler setzen, auch nicht per direktem Aufruf. Entzogene Rechte und gesperrte Konten wirken sofort. Sitzung per HttpOnly-Cookie (`SameSite=Strict`, 12 Stunden, nur im Speicher), Passwörter als scrypt-Hash in `data/accounts.json`, fünf Fehlversuche sperren eine Minute. **Szenen:** Persönliche Szenen gehören dem Konto und sind für andere unsichtbar; geteilte Szenen sehen alle mit `scene.run`, ändern darf sie nur `config`. Jedes Speichern und Löschen verlangt das Passwort erneut (mit derselben Sperre wie der Login). „Kopieren“ legt eine unabhängige persönliche Szene an. Eine Weitergabe an ein anderes Konto gibt es noch nicht. Gastzugang gibt es noch nicht (offene Entscheidung). Passwörter laufen im Access-Point-Netz unverschlüsselt über HTTP, deshalb nur dort betreiben.

**Protokoll:** Der Server führt ein einfaches Aktivitätsprotokoll: Anmeldungen (auch fehlgeschlagene), Abmeldungen, Regleränderungen, gestartete Szenen, Szenenänderungen, Kontoänderungen und verweigerte Aktionen, je mit Zeit und Benutzer. Es speichert nur die **letzten 500 Einträge** insgesamt (`data/activity.json`, Rechte 0600), ältere fallen weg. Eine Reihe von Reglerwerten desselben Benutzers am selben Regler innerhalb von 5 Sekunden wird zu einem Eintrag. Es enthält nie Passwörter und nie getippte Namen unbekannter Konten. Einsehbar im Dialog „Protokoll“ für Konten mit `config`, filterbar nach Benutzer. Das ist eine Übersicht, kein Prüfprotokoll. Es enthält personenbezogene Daten; vor dem Einsatz an der Schule klären, wer es sehen darf und wie lange.

**Betrieb:** Vorgesehen ist der rein lokale Betrieb über einen eingebauten Access Point, ohne Tunnel, ohne Cloud und ohne Anbindung an andere Dienste im Internet. Der Server hört deshalb standardmäßig nur auf `127.0.0.1`. Für Tablets im Access-Point-Netz `HOST` auf die Adresse des Access Points setzen. Das Netz selbst sichert das WLAN (WPA2/WPA3), der Server spricht HTTP.

Der Server lauscht standardmäßig nur auf `127.0.0.1` (`HOST`, `PORT`, `DATA_DIR` per Umgebungsvariable). Nicht ins offene Netz stellen (siehe Betrieb). Beim ersten Start legt er `data/profiles.json` und `data/scenes.json` mit simulierten Geräten an. Die Leiste „Simulation“ unten schaltet Geräte ausfallen (`SIM_CONTROLS=0` blendet sie aus).

**Stand des Prototyps:** Plugin-Registry, gespeicherte Geräteprofile, zwei simulierte Plugins (Mischpult mit Fader und Stumm je Kanal, Dimmer ohne Rückmeldung), Szene „Sprechveranstaltung“, Live-Abgleich in mehreren Browsern, Teilausfall-Anzeige. Nur simuliert geprüft, keine Hardware. **Noch nicht vorhanden:** Gastzugang, Weitergabe von Szenen an andere Konten, echte Plugins.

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
