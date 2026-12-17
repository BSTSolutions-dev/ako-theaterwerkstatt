# Theaterwerkstatt: Licht und Ton im Browser

**Status:** Planung und Hardwaretests. Noch keine produktive Installation.

## Ziel

Eine lokale, touchfreundliche Weboberfläche für Licht und Ton. Im Alltag reichen verständliche Regler und Szenen wie „Sprechveranstaltung“. Die Profifunktionen der Geräte bleiben von der einfachen Bedienoberfläche getrennt. Das Projekt ist für den eigenen Einsatz gedacht, nicht als allgemeines Produkt.

## Architekturentscheidungen

### ADR-001 · Eine Installation, ein Raum
Ein lokaler Server steuert die Geräte, speichert die Konfiguration und synchronisiert den Live-Zustand zwischen Browsern. Wanddisplay, Tablet und PC nutzen dieselbe Weboberfläche. Mehrere Clients dürfen gleichzeitig bedienen. Es gibt keine Mehrraum- oder Mandanten-Infrastruktur. Browser sprechen ausschließlich mit dem Server. Die Verbindungen zu Geräten werden serverseitig eingerichtet und bleiben nach Neustarts gespeichert.

### ADR-002 · Geräte als konfigurierbare Plugins anbinden

**Plugin ≠ Geräteprofil.** Ein Plugin implementiert ein Protokoll und meldet, was es steuern oder beobachten kann. Ein Geräteprofil ist eine gespeicherte Instanz eines Plugins: stabile Geräte-ID, Plugin-ID, Verbindungsdaten und Zuordnung der Kanäle bzw. Leuchten. Ein Admin kann Instanzen konfigurieren und aktivieren, ohne das UI für jedes Gerät neu zu bauen. Die Zuordnung bleibt über Neustarts erhalten.

- **Soundcraft Ui:** [fmalcher/soundcraft-ui](https://github.com/fmalcher/soundcraft-ui) als Bibliothek serverseitig einbinden und hinter der eigenen Plugin-Schnittstelle kapseln. Erst Fader, Mute und eingehende Zustandsänderungen. Ui16 zuerst im Labor, Ui24R separat abnehmen. Weitere Funktionen nach tatsächlicher Modell-/Firmware-Unterstützung freigeben, nicht einfach das Hersteller-UI einbetten.
- **Art-Net/DMX:** Eigenes Plugin nach [Art-Net-Spezifikation](https://art-net.org.uk/art-net-specification/). Node-Ziel, Universum sowie DMX-Startadresse und Leuchtenprofil gehören in die Konfiguration. Zuerst Dimmer über ArtDmx. Ein gesendeter DMX-Wert ist keine Bestätigung der Leuchte.
- **Vertrag mit dem Kern:** Plugins haben eine stabile ID, ein validierbares Konfigurationsschema, melden Fähigkeiten und Verbindungsstatus, führen freigegebene Befehle aus und liefern Zustandsereignisse, soweit das Gerät sie bereitstellt. Der Server verwaltet Rechte, Szenen und Live-Synchronisation unabhängig vom Protokoll. Szenen referenzieren Geräte-ID und Fähigkeiten, keine IPs oder Protokollbefehle. Ein ausgefallenes Plugin blockiert andere Geräte nicht.
- **Bewusst schlanker Start:** Mitgelieferte Plugins serverseitig registrieren und aus gespeicherter Konfiguration laden. Keine Marketplace-, Hot-Reload- oder Fremdcode-Installation. Simulierte Plugins nutzen denselben Vertrag wie die echten. Eine weitere Integration soll durch Registrierung eines Moduls hinzukommen, nicht durch Umbau von Szenen, Berechtigungen oder Browser-Verbindungen.

### ADR-003 · Einzelrechte statt Kiosk-Sonderkonto
Accounts werden administrativ angelegt. Rechte für Live-Bedienung, Szenenstart, Szenenbearbeitung und Anlagenkonfiguration sind getrennt. Ein gewöhnlicher Account kann ausschließlich freigegebene Szenen starten, ohne Live-Regler oder Bearbeitungsrechte. Anzeigeoptionen wie „Abmelden ausblenden“ ersetzen keine serverseitigen Rechte. Gastzugriff soll unabhängig konfigurierbar sein; ohne Account werden keine Szenen gespeichert. Zum Bedienprofil gehören separat konfigurierbare UI-Optionen und echte serverseitige Regeln. Das native Herstellerinterface ist kein Ersatz für diese Berechtigungsprüfung; eine etwaige Technikerfreigabe bleibt separat. Persönliche Szenen gehören dem jeweiligen Account und lassen sich als unabhängige Kopie übertragen. Änderungen an gespeicherten Szenen erfordern beim Speichern eine erneute Passwortbestätigung.

### ADR-004 · Teilausfälle und optionale Anbindung
Eine Szene wendet die erreichbaren Teile an, auch wenn ein Gerät fehlt. Die Oberfläche zeigt, welcher Teil nicht ausgeführt wurde. Das Startverhalten ist serverweit konfigurierbar; vorgeschlagener Standard ist kein automatischer Szenenstart. MQTT für externe Gebäudeautomation ist abschaltbar. Nur ausgewählte Zustände und Befehle werden freigegeben. MQTT nutzt eigene Anmeldedaten mit eingeschränkten Topic-Rechten, getrennte Topics für Befehl, Status und Verfügbarkeit und keine gespeicherten Schaltbefehle. BSTTools soll diese Funktionen wie andere Entitäten behandeln und selbst entscheiden, welche seiner Nutzer sie verwenden dürfen.

## Erster Meilenstein

1. Plugin-Registry und Geräteprofile zuerst mit simuliertem Audio und Licht prüfen. Danach einen Soundcraft Ui16 und einen Art-Net-Node in einer eigenen VM mit isoliertem Hardware-Testnetz aus dem Browser bedienen. Als Erstes: Fader, Mute und Lichtdimmer. Ui24R und den später eingesetzten Art-Net-Node separat abnehmen. Noch keine Automation für Produktions-Deployments.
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
