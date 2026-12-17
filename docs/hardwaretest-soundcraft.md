# Hardwaretest Soundcraft Ui (Test-VM)

Ziel: das Plugin `soundcraft-ui` gegen ein echtes Ui12, Ui16 oder Ui24R prüfen. Bisher ist es nur gegen ein simuliertes Pult getestet. Test-VM und Pult gehören in ein isoliertes Testnetz, nicht ins Produktivnetz. Keine Adressen ins Repo schreiben; Host per Parameter oder `SOUNDCRAFT_HOST`.

## Vorbereitung

- Pult nicht im Livebetrieb: Der Schreibtest bewegt einen Fader um 0,02 und zurück.
- Test-VM: Node 22, `npm install`, Pult per Browser (Soundcraft-Oberfläche) erreichbar.
- Ein ungenutzter Kanal, möglichst stumm geschaltet oder ohne Signal.

## 1. Automatischer Check (Skript)

```sh
npm run check:soundcraft -w server -- --host <Host> --model ui24            # nur lesen
npm run check:soundcraft -w server -- --host <Host> --model ui24 --channel input:3 --write
npm run check:soundcraft -w server -- --host <Host> --model ui24 --reconnect  # Netzwerk trennen, wenn gefragt
```

`--model` ist `ui12`, `ui16` oder `ui24` (Ui24R). Das Skript nutzt dasselbe Plugin wie der Server und beendet sich mit Exit-Code 1, wenn ein Schritt fehlschlägt. Erwartet:

| Schritt | Erwartung |
|---|---|
| verbindet sich | online innerhalb 10 s |
| Zustand zurückgemeldet | Fader und Stumm kommen ohne eigenen Befehl an |
| Fader in 0..1 | Wert plausibel zur Stellung am Pult |
| `--write`: eigener Befehl | wird vom Pult zurückgemeldet (Zielwert ±0,005) |
| `--reconnect`: Ausfall | offline erkannt, Befehle werden abgewiesen, danach von selbst wieder online |

Bitte die Ausgabe als Kommentar im PR festhalten.

## 2. Manuell mit dem Server

Profil in `data/profiles.json` auf `soundcraft-ui` umstellen (Beispiel im README), Server starten und prüfen:

- [ ] Server startet auch bei ausgeschaltetem Pult; Gerät steht auf „offline“, es werden keine Befehle gesendet.
- [ ] Pult einschalten: Gerät geht ohne Neustart auf „online“, Reglerstände stimmen mit dem Pult überein.
- [ ] Fader am Pult bewegen: beide Browser folgen ohne Neuladen. Dasselbe für Stumm.
- [ ] Fader und Stumm in der Oberfläche setzen: Pult folgt, Anzeige bleibt konsistent.
- [ ] Szene „Sprechveranstaltung“ mit Pult online: Kanalwerte kommen am Pult an.
- [ ] Szene mit Pult offline (Netzwerkkabel ziehen): erreichbarer Teil wird ausgeführt, Ausfall wird angezeigt.
- [ ] Pult neu starten: Server verbindet sich ohne Eingriff wieder, es wird keine Szene gesendet.
- [ ] Mehrere Clients: Soundcraft-Weboberfläche und Tablet gleichzeitig offen; bei Verbindungslimit des Pults verhält sich der Server weiter vernünftig (Ausfallanzeige statt Absturz).
- [ ] Server beenden (Strg+C) mit unerreichbarem Pult: beendet sich innerhalb weniger Sekunden.

## 3. Modellgrenzen prüfen

Die Kanalgrenzen stammen aus der Bibliothek (Version 7.1.0), nicht vom Pult:

| Modell | input | line | player | fx | sub | aux | vca |
|---|---|---|---|---|---|---|---|
| ui12 | 8 | 2 | 2 | 4 | 4 | 4 | 0 |
| ui16 | 12 | 2 | 2 | 4 | 4 | 6 | 0 |
| ui24 | 24 | 2 | 2 | 4 | 6 | 10 | 6 |

- [ ] Stimmen die Zahlen mit dem echten Pult und der Firmware überein? Abweichungen mit Modell und Firmwarestand melden.
- [ ] Der letzte Kanal je Typ lässt sich ansteuern (`--channel <typ>:<max>`).

## Offene Annahmen

- Das Plugin erkennt das Modell nicht selbst; `model` im Profil muss stimmen.
- Rückmeldung eigener Befehle ist angenommen und wird im Schritt „eigener Befehl“ geprüft.
