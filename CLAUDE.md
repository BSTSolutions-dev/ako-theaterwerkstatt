# Claude Code: Theaterwerkstatt

Lies zuerst [README.md](README.md). Dort stehen der vollständige Plan und die ADRs. Diese Datei definiert den Einstieg, nicht einen zweiten Projektplan.

## Jetzt umsetzen: ein lokal startbarer Prototyp

- Lege einen schlanken Server und eine touchfreundliche Browseroberfläche mit den Tabs **Licht** und **Ton** an. Eine Installation steuert genau einen Raum. Nutze einen einfachen, typisierten Stack; begründe neue Kernabhängigkeiten kurz. Dokumentiere Start- und Testbefehle im README.
- Beginne mit simulierten Hardware-Adaptern: ein Dimmer, ein Mixerkanal mit Fader und Mute, eine gemeinsame Szene „Sprechveranstaltung“. Browser sprechen nur mit dem Server. Der Server verwaltet den Live-Zustand und synchronisiert zwei gleichzeitig geöffnete Browser, ohne dass ein Neuladen nötig ist.
- Halte Oberfläche, Szenen/Live-Zustand und Geräteprotokolle getrennt. Die Schnittstelle muss Geräteausfall und Rückmeldungen ausdrücken können. Ein an DMX gesendeter Wert ist keine Rückmeldung des Scheinwerfers.
- Teste den Prototyp lokal: Zwei Browser sehen dieselben Änderungen; die Szene steuert Licht und Ton; bei einem ausgefallenen Adapter wird der erreichbare Teil ausgeführt und der Ausfall angezeigt. Beim Serverneustart standardmäßig keine Szene senden. Überprüfe auch, dass ein reiner Szenen-Account nicht per direktem Serveraufruf die Live-Regler ändern kann, sobald echte Accounts hinzukommen.

## Danach, nicht parallel aufblasen

1. Soundcraft Ui16 und Art-Net nacheinander in der isolierten Test-VM anbinden. Ui24R und den späteren Art-Net-Node separat mit echter Hardware prüfen. Verifizierte Gerätefunktionen können im Adapter wachsen, ohne sie alle in der Bedienoberfläche anzuzeigen.
2. Admin-angelegte Accounts, einzelne serverseitige Rechte (inkl. reiner Szenennutzung) und persönliche Szenen ausbauen. Kein Sonderkontotyp für Kiosks. Szenenänderungen beim Speichern per Passwort bestätigen. Mehrbenutzerbetrieb bedeutet mehrere Bediener im selben Raum, nicht mehrere Räume.
3. Gastzugriff, Szenenkopien, Technikerzugang und optionales MQTT/BSTTools nach README. Keine Produktionsanbindung oder Deployments im ersten Schritt. Wenn die erste Demo noch keine echte Anmeldung hat, bleibt sie auf localhost.

## Arbeitsregeln

Kleine, nachvollziehbare Änderungen. Keine dauerhaften Workarounds, keine festen Geräte-IP-Adressen, keine Secrets oder Kundendaten im öffentlichen Repo. Neue Architekturentscheidungen als kurze ADR dokumentieren; offene Entscheidungen nicht als beschlossen ausgeben. Lokal testen und klar benennen, was nur simuliert bzw. an Hardware geprüft wurde. **GitHub-CI maximal zwei Läufe pro Tag insgesamt, manuelle Läufe eingeschlossen.** Keine automatischen Checks pro Push oder PR; für den Start keinen Workflow hinzufügen.
