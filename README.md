# Produktivitäts-Tagesplaner v18

Lokaler, modularer Tagesplaner (HTML/CSS/Vanilla JS + lokaler Python-Server ohne externe Abhängigkeiten) mit 1-Klick-Gemini-JSON-Import, **1:1- & N:M-Feld-/Block-Tausch**, kontextabhängigem Rechtsklick-Menü, Live-Countdown, Dark Mode und `.ics`-Kalender-Export.

## Schnellstart (Windows)
1. Projektordner in `C:\Users\khuat\Projects\App_v2` öffnen.
2. Doppelklick auf **`Start_Tagesplaner.bat`** (oder im PyCharm-Terminal `python start_planer.py`).
3. Der Browser öffnet automatisch `http://localhost:8765`.

## Neu in v18: Felder & ganze Gruppen tauschen (`⇄`)
- **Methode 1 (Schnell-Tausch via Auswahl):** Zwei Zeilen (z. B. *Spanisch* morgens und *Tigrinya* abends) – oder zwei getrennte Gruppen (z. B. *Spanisch + Puffer* und *Tigrinya + Puffer*) – über den runden Kreis `○` oder `Strg + Klick` markieren und auf **`⇄ Tauschen`** klicken (oder **`Alt + X`** drücken).
- **Methode 2 (2-Klick-Tausch via Rechtsklick):** Rechtsklick auf die erste Zeile/Gruppe → **`⇄ Zum Tauschen vormerken`** → Rechtsklick auf die Zielzeile/Gruppe → **`⇄ Mit … tauschen`**. Funktioniert auch für direkt benachbarte Gruppen und unterschiedlich große Blöcke (1:1, 1:N, N:M). `Esc` bricht ab, `Strg + Z` macht jeden Tausch rückgängig.

## Tests ausführen
```bash
python -m unittest discover -s tests -v
```
