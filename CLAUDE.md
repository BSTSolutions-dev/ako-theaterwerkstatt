# Claude Code: Theaterwerkstatt

Lies zuerst [README.md](README.md). Dort stehen der vollständige Plan und die ADRs. Diese Datei definiert den Einstieg, nicht einen zweiten Projektplan. **Vor UI-Arbeit [UI-System und Abnahme](docs/ui-design.md) lesen und anwenden.**

## Jetzt umsetzen: ein lokal startbarer Prototyp

- Lege einen schlanken Server und eine touchfreundliche Browseroberfläche mit den Tabs **Licht** und **Ton** an. Eine Installation steuert genau einen Raum. Für die Oberfläche sind **React + TypeScript, React Aria Components und eigene CSS-Tokens** gesetzt. Starte mit einem echten Bedienpult-Screen statt einem Dashboard-Template. Begründe neue Kernabhängigkeiten kurz. Dokumentiere Start- und Testbefehle im README.
- Lege von Anfang an eine serverseitige **Plugin-Registry** und gespeicherte Geräteprofile nach ADR-002 an. Plugin = Protokollmodul; Profil = konfigurierte Geräteinstanz. Beginne mit zwei simulierten Plugins: ein Dimmer, ein Mixerkanal mit Fader und Mute, eine gemeinsame Szene „Sprechveranstaltung“. Browser sprechen nur mit dem Server. Der Server verwaltet den Live-Zustand und synchronisiert zwei gleichzeitig geöffnete Browser, ohne dass ein Neuladen nötig ist.
- Der Kern kennt nur Plugin-Vertrag, Geräte-IDs und Fähigkeiten. Rechte, Szenen und Browser-Synchronisation bleiben im Kern. Die Schnittstelle meldet Geräteausfall und Rückmeldungen; der Prototyp darf keine Sonderpfade für simulierte Geräte haben. Ein an DMX gesendeter Wert ist keine Rückmeldung des Scheinwerfers.
- Teste den Prototyp lokal: Zwei Browser sehen dieselben Änderungen; die Szene steuert Licht und Ton; bei einem ausgefallenen Adapter wird der erreichbare Teil ausgeführt und der Ausfall angezeigt. Beim Serverneustart standardmäßig keine Szene senden. Überprüfe auch, dass ein reiner Szenen-Account nicht per direktem Serveraufruf die Live-Regler ändern kann, sobald echte Accounts hinzukommen.

## Danach, nicht parallel aufblasen

1. In der Test-VM die echten Plugins registrieren: **Soundcraft Ui** mit [fmalcher/soundcraft-ui](https://github.com/fmalcher/soundcraft-ui) hinter dem Plugin-Vertrag; **Art-Net** als separates ArtDmx-Modul mit Node-Ziel, Universum und Fixture-Patch. Der Wechsel von Simulation zu Hardware erfolgt über die Gerätekonfiguration, nicht über UI-Änderungen. Ui24R und den späteren Art-Net-Node separat mit echter Hardware prüfen. Verifizierte Gerätefunktionen können im Adapter wachsen, ohne sie alle in der Bedienoberfläche anzuzeigen.
2. Admin-angelegte Accounts, einzelne serverseitige Rechte (inkl. reiner Szenennutzung) und persönliche Szenen ausbauen. Kein Sonderkontotyp für Kiosks. Szenenänderungen beim Speichern per Passwort bestätigen. Mehrbenutzerbetrieb bedeutet mehrere Bediener im selben Raum, nicht mehrere Räume.
3. Gastzugriff, Szenenkopien, Technikerzugang und optionales MQTT/BSTTools nach README. Keine Produktionsanbindung oder Deployments im ersten Schritt. Wenn die erste Demo noch keine echte Anmeldung hat, bleibt sie auf localhost.

## Arbeitsregeln

Kleine, nachvollziehbare Änderungen. Keine dauerhaften Workarounds, keine festen Geräte-IP-Adressen, keine Secrets oder Kundendaten im öffentlichen Repo. Neue Architekturentscheidungen als kurze ADR dokumentieren; offene Entscheidungen nicht als beschlossen ausgeben. Lokal testen und klar benennen, was nur simuliert bzw. an Hardware geprüft wurde. **GitHub-CI maximal zwei Läufe pro Tag insgesamt, manuelle Läufe eingeschlossen.** Keine automatischen Checks pro Push oder PR; für den Start keinen Workflow hinzufügen.
