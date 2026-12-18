# Hardwaretest Art-Net (erster Test)

Ziel: prüfen, dass ein echter Art-Net-Node erkannt wird und genau ein Kanal reagiert. Das ersetzt keinen Dauertest. Die Adresse des Nodes gehört nie ins Repo: sie wird als Argument oder im lokalen `data/profiles.json` (nicht eingecheckt) angegeben.

## Sicherheitsgrenzen

- Isoliertes Testnetz oder Test-VM, nicht das Produktivnetz. Kein Zugriff auf Produktionssysteme.
- Ein Node, ein Kanal, Level höchstens 25 %, höchstens 10 s. Das Skript verweigert Broadcast-Adressen (`…255`, `255.255.255.255`).
- Der Test sendet ein volles Universum: **alle anderen Kanäle dieses Universums werden auf 0 gesetzt.** Ein freies Test-Universum wählen, keine laufende Anlage.
- Vorher prüfen: Was hängt am Kanal? Nichts, was bei Dunkel, plötzlichem Licht oder Strobe zu Schaden führen kann (Personen, empfindliche Geräte). Jemand ist beim Scheinwerfer.
- Abbruch jederzeit mit Strg+C: das Skript sendet dann Nullen. Nach Ende steht der Kanal auf 0.

## Ablauf

1. Von Hand das Netz prüfen: Node und Testrechner im selben Subnetz, UDP 6454 in beide Richtungen frei (auch lokale Firewall). Nodes antworten an Port 6454, kein anderes Programm (z. B. Lichtsoftware) darf ihn auf dem Testrechner belegen.
2. Erkennung (sendet kein DMX):
   `cd server && npm run artnet:check -- --host <Node> --universe <U>`
   Erwartet: Antwort mit Namen und Ausgabe-Universen des Nodes. Warnung, wenn das Universum nicht dabei ist. Keine Antwort = Netz, Firewall, Adresse oder Antwortport prüfen.
3. DMX-Test: `npm run artnet:check -- --host <Node> --universe <U> --channel <K> --level 0.1 --hold 3 --send`
   Erwartet: genau der Scheinwerfer an Kanal K leuchtet schwach und geht danach aus. Ergebnis notieren (Node-Typ, Firmware, Universum).
4. Profil-Test mit der App: Profil `artnet` anlegen (README), Server starten, im Browser den Regler langsam bis ca. 10 % ziehen und zurück. Anzeige muss „gesendet“ zeigen, nie bestätigt.
5. Ausfalltest: Node vom Netz trennen. Erwartet: nach ca. 3 Poll-Intervallen (Standard 9 s) zeigt die App „offline“ und sendet kein DMX. Node wieder anschließen: wieder online. Szene „Sprechveranstaltung“ mit offenem Node: erreichbarer Teil läuft, Ausfall wird angezeigt.
6. Neustarttest: Server neu starten. Erwartet: kein DMX, bis ein Befehl kommt (Licht springt nicht).

## Was dieser Test nicht beweist

- Ob der Scheinwerfer wirklich leuchtet, sieht nur ein Mensch vor Ort. ArtPollReply sagt nur, dass der Node lebt.
- Die Universen-Anzeige ist nach Spec aus der Antwort gelesen und nicht an Hardware verifiziert, bis Schritt 2 gelaufen ist.
- Mehrere Nodes, Dauerbetrieb und 16-Bit-/RGB-Fixtures sind nicht Teil des Tests.
