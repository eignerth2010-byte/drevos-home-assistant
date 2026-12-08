# Einrichtung und Fernwartung in Home Assistant

[English](HA-MAINTENANCE.en.md) · [Pi einmalig aktualisieren](MAINTENANCE.de.md)

Ab **Drevos-Integration 0.4.0** kannst du den Wertevergleich und die freiwillige Fernwartung direkt in Home Assistant verwenden. Eine zusätzliche Handy-App ist dafür nicht erforderlich. Der Pi benötigt **Gateway 0.2.0 oder neuer**. Die gewöhnliche HA-Verbindung und der Wertevergleich bleiben lokal.

## Öffnen

1. Drevos Smoker im Marketplace aktualisieren (bei älteren Installationen: HACS). Bei manueller Installation den Ordner `custom_components/drevos` vollständig durch die neue Version ersetzen.
2. Home Assistant neu starten und anschließend die Browserseite bzw. Companion-App neu laden. Keine Integration löschen und nicht neu koppeln.
3. Als **Home-Assistant-Administrator** anmelden, links **Drevos** öffnen und **Einrichtung & Wartung** wählen.
4. Bei mehreren Öfen oben den gewünschten Ofen auswählen. Der Vergleich und alle Aktionen gelten ausschließlich für diesen Ofen.

Falls „Pi-Update erforderlich“ erscheint, zuerst die [Pi-Anleitung](MAINTENANCE.de.md) befolgen. Ein reines HA-Update aktualisiert den Pi nicht. Bereits mit Gateway 0.2.0 aktualisierte Pis benötigen für diese HA-Oberfläche kein weiteres Pi-Update.

## Werte vergleichen

**Werte jetzt ablesen** zeigt die 15 unterstützten Werte. Für jeden **Stimmt**, **Weicht ab** oder **Nicht prüfbar** wählen. Bei einer Abweichung kann der wirkliche Displaywert eingetragen werden. Erst nach allen Markierungen lässt sich der Prüfbericht speichern.

Der Bericht bleibt privat auf dem Pi. Der Vergleich muss innerhalb von fünf Minuten gespeichert werden; danach frische Werte ablesen. Ein Bericht ersetzt keine Prüfung der SPS-Schreibbelegung und schaltet keine Ofenbedienung frei.

## Falsche Isttemperaturen zuordnen

Unter **Temperaturadresse finden** Kammer oder Kern wählen und den echten Displaywert eingeben, z. B. `17,5` oder `−2,2`. Fühlertemperatur verändern und neue Displaywerte vergleichen. Heizung, Rauch, Timer und Automatik bleiben dabei aus.

Die Suche liest ausschließlich **D300–D319**. Mindestens drei unterschiedliche Displaywerte mit insgesamt mindestens **0,5 °C Abstand** sind erforderlich. Nur eine eindeutig passende Folge wird auf dem Pi als Leseadresse gespeichert. Home Assistant liest anschließend die neue Zuordnung.

Wenn etwa D301 und D311 beide alle Vergleichswerte liefern, bleibt die Zuordnung unverändert: Ein doppelter Treffer beweist keine eindeutige Adresse. Bei vertauschten Fühlern beide unabhängig prüfen. **Neue Suche beginnen** verwirft die laufende Auswahl in der Oberfläche. Die Suche verändert keine SPS-Schreibadressen, startet keine Ofenfunktion und verändert keine Bedienfreigabe.

## Fernwartung freigeben

1. Den Vollzugriffshinweis lesen und das Kontrollkästchen ausdrücklich aktivieren.
2. **Vollzugriff für 15 Minuten freigeben** wählen. Die Zeit läuft ab dieser Freigabe.
3. Den angezeigten privaten Code nur mit einer vertrauten wartenden Person teilen. Diese verbindet sich über die Drevos-App/Web-App unter **Info → Als Wartender verbinden** oder mit dem PC-Wartungswerkzeug.
4. Status und Restzeit bleiben in diesem Bereich sichtbar. **Fernwartung jetzt beenden** schließt den Zugang jederzeit.

Die Freigabe erlaubt vollständiges Lesen und Schreiben auf dem Pi mit Systemrechten, etwa für Dateien, Programme, Konfiguration und Dienste. Einzelne Reparaturen benötigen keine weitere Bestätigung. Beim Beenden oder Ablauf werden laufende Wartungsbefehle abgebrochen; bereits vorgenommene Änderungen bleiben bestehen.

**App und Home Assistant teilen dieselbe Sitzung.** Beim Wechsel zur Ofenbedienung, Schließen der Seite oder Neustart von HA wird die Pi-Sitzung nicht automatisch beendet. Öffne diesen Bereich erneut, um Status und verbleibende Zeit abzufragen, oder beende sie über die App. Nach spätestens 15 Minuten endet diese Freigabe automatisch. Ein Pi-Neustart beendet sie ebenfalls. Das Wartungszeitlimit ist kein Ofentimer und schaltet den Ofen nicht aus.

Wartungscode und Berichte werden nicht als normale HA-Entitäten, Zustandsattribute oder Recorder-Einträge veröffentlicht. Auch die HA-Schnittstelle prüft die Administratorberechtigung. Der Code wird in dieser Oberfläche nur vorübergehend gehalten und beim Verlassen ausgeblendet. Für den eigentlichen Fernzugriff verwendet der Pi den bestehenden verschlüsselten Vermittlungsdienst; dessen kostenlose Betreiber-Nutzungsgrenzen gelten weiterhin. Nutzer benötigen kein zusätzliches Konto, VPN oder eine Router-Portfreigabe.

## Wenn etwas nicht funktioniert

| Meldung | Nächster Schritt |
| --- | --- |
| Bereich fehlt | Integration 0.4.0 installieren, HA neu starten, Seite neu laden und Administratorkonto prüfen. |
| Pi-Update erforderlich | Pi-Gateway einmalig aktualisieren; danach Status aktualisieren. |
| Ofenverbindung noch nicht geladen | Pi und Verbindung der HA-Integration prüfen. |
| Schnittstelle belegt | Kurz warten und selbst erneut ablesen. Aktionen werden nicht automatisch wiederholt. |
| Anfrage nicht bestätigt | Zuerst Status und Ofenwerte aktualisieren. Eine Freigabe könnte bereits erfolgt sein; nicht blind erneut ausführen. |
| Vergleich abgelaufen | Frische Werte ablesen und den Displayvergleich erneut durchführen. |
| Mehrdeutige Zuordnung | Weitere echte Displayvergleiche durchführen; keine Adresse erraten. |

HA-Integration und Oberfläche bleiben unter MIT; die getrennten Lizenzbedingungen für Pi-Software und Apps ändern sich nicht.
