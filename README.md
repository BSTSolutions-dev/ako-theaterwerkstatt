# Theaterwerkstatt: Licht und Ton im Browser

**Status:** Planung und Hardwaretests. Noch keine produktive Installation.

## Ziel

Eine lokale, touchfreundliche Weboberfläche für Licht und Ton. Im Alltag reichen verständliche Regler und Szenen wie „Sprechveranstaltung“. Die Profifunktionen der Geräte bleiben von der einfachen Bedienoberfläche getrennt. Das Projekt ist für den eigenen Einsatz gedacht, nicht als allgemeines Produkt.

## Architekturentscheidungen

### ADR-001 · Eine Installation, ein Raum
Ein lokaler Server steuert die Geräte, speichert die Konfiguration und synchronisiert den Live-Zustand zwischen Browsern. Wanddisplay, Tablet und PC nutzen dieselbe Weboberfläche. Mehrere Clients dürfen gleichzeitig bedienen. Es gibt keine Mehrraum- oder Mandanten-Infrastruktur. Browser sprechen ausschließlich mit dem Server. Die Verbindungen zu Geräten werden serverseitig eingerichtet und bleiben nach Neustarts gespeichert.

### ADR-002 · Geräte über Integrationen anbinden
Soundcraft Ui und Art-Net sind die ersten Integrationen. Die Protokolllogik bleibt im jeweiligen Adapter. Gerätezuordnung und Profile werden getrennt von der Oberfläche konfiguriert. Neue Integrationen sollen ihre unterstützten Funktionen selbst melden, ohne Szenen oder Berechtigungen neu erfinden zu müssen. Die bekannte Soundcraft-WebSocket-Anbindung und ihre Rückmeldungen werden je Mixer/Firmware geprüft. Für Licht gehören DMX-Modus, Universum und Startadresse zur Zuordnung. Für Ton soll der Adapter möglichst viele verifizierte Funktionen abbilden; die Oberfläche gibt davon nur frei, was im Alltag gebraucht wird. Mixeränderungen aus anderen Bedienoberflächen sollen live zurückfließen, soweit das Gerät sie meldet. Bei DMX wird ein gesendeter Wert nicht als bestätigter Zustand des Scheinwerfers ausgegeben.

### ADR-003 · Einzelrechte statt Kiosk-Sonderkonto
Accounts werden administrativ angelegt. Rechte für Live-Bedienung, Szenenstart, Szenenbearbeitung und Anlagenkonfiguration sind getrennt. Ein gewöhnlicher Account kann ausschließlich freigegebene Szenen starten, ohne Live-Regler oder Bearbeitungsrechte. Anzeigeoptionen wie „Abmelden ausblenden“ ersetzen keine serverseitigen Rechte. Gastzugriff soll unabhängig konfigurierbar sein; ohne Account werden keine Szenen gespeichert. Zum Bedienprofil gehören separat konfigurierbare UI-Optionen und echte serverseitige Regeln. Das native Herstellerinterface ist kein Ersatz für diese Berechtigungsprüfung; eine etwaige Technikerfreigabe bleibt separat. Persönliche Szenen gehören dem jeweiligen Account und lassen sich als unabhängige Kopie übertragen. Änderungen an gespeicherten Szenen erfordern beim Speichern eine erneute Passwortbestätigung.

### ADR-004 · Teilausfälle und optionale Anbindung
Eine Szene wendet die erreichbaren Teile an, auch wenn ein Gerät fehlt. Die Oberfläche zeigt, welcher Teil nicht ausgeführt wurde. Das Startverhalten ist serverweit konfigurierbar; vorgeschlagener Standard ist kein automatischer Szenenstart. MQTT für externe Gebäudeautomation ist abschaltbar. Nur ausgewählte Zustände und Befehle werden freigegeben. MQTT nutzt eigene Anmeldedaten mit eingeschränkten Topic-Rechten, getrennte Topics für Befehl, Status und Verfügbarkeit und keine gespeicherten Schaltbefehle. BSTTools soll diese Funktionen wie andere Entitäten behandeln und selbst entscheiden, welche seiner Nutzer sie verwenden dürfen.

## Erster Meilenstein

1. Einen Soundcraft Ui16 und einen Art-Net-Node in einer eigenen VM mit isoliertem Hardware-Testnetz aus dem Browser bedienen. Als Erstes: Fader, Mute und Lichtdimmer. Ui24R und den später eingesetzten Art-Net-Node separat abnehmen. Noch keine Automation für Produktions-Deployments.
2. Live-Zustand in zwei Browsern abgleichen und eine gemeinsame Licht-/Tonszene anwenden.
3. Neustart, Verbindungsabbruch und Teilausfall prüfen. Die Anzeige muss sichtbar zwischen vollständig und teilweise ausgeführten Szenen unterscheiden.
4. Danach Geräteprofile, Funktionsumfang und Rechte gezielt ausbauen. Adapter ohne Hardware testbar halten und das Verhalten zusätzlich mit echten Geräten abnehmen.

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
