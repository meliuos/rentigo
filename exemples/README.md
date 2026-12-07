# Exemples testés

Ces fichiers marchent avec les images de la plateforme (WSO2 MI 4.7.0, Camunda 7.24 Run) : ils ont été lancés et vérifiés le 7 décembre 2026. `docker compose up -d` ne les déploie jamais ; seule la démo ci-dessous les utilise. Pour s'en servir, copier un fichier dans son propre projet, puis changer les noms et les adresses.

| Fichier | Ce qu'il montre | Pour |
|---|---|---|
| `esb1/apis/ExempleVehiclesAPI.xml`, `esb1/endpoints/ExempleFleetEP.xml` | API `/vehicles` relayée vers le Fleet Service par un endpoint séparé (chemin et paramètres conservés) ; journal du `X-Correlation-Id` reçu ; lecture d'un champ d'une erreur `application/problem+json` ; `faultSequence` qui répond 503 si le Fleet Service ne répond pas ; endpoint suspendu 5 s après un échec | Eya |
| `esb2/apis/ExempleMaintenanceOrdersAPI.xml`, `esb2/endpoints/ExempleMaintenanceEP.xml` | API `/maintenance-orders` (POST et PUT) relayée vers le Maintenance Service | Adam B. |
| `bpmn/exemple-connecteur-http.bpmn` | connecteur HTTP : GET vers l'ESB 1, appel qui reçoit un 404, POST JSON vers l'ESB 2 avec `X-Correlation-Id` et `Idempotency-Key` ; code HTTP et réponse dans des variables ; tâche du groupe `agent` | auteur des BPMN |
| `contracts/maintenance.yaml` | contrat minimal de l'ancien mock Maintenance ; plus utilisé depuis que le vrai Maintenance Service est branché (les vrais contrats sont ceux de Yassine, dans `contracts/` à la racine) | — |
| `reservation.json` | corps d'un `POST /bookings` pour le vrai Booking Service (VEH-000010, février 2027) | démo |
| `maintenance-order.json` | corps d'un `POST /maintenance-orders` pour le vrai Maintenance Service (VEH-000009 ; VEH-000010 sert au BPMN d'exemple) | démo |
| `demo/` | démo sur plusieurs portables : `compose.override.yaml` (adresses dans `.env`, modèle `ips.env`), script `scenario.ps1` (11 étapes) et corps JSON ; plan B sur un seul PC : `un-seul-pc.yaml` | tous |
| `compose.exemples.yaml` | lance la plateforme avec ces dossiers à la place de `bpmn/`, `esb1/` et `esb2/` (le Maintenance Service est le vrai), et fait passer la vérification de disponibilité du Booking Service par l'ESB 1 (`FLEET_URL: http://esb1:8290`) | tous |

## Ce que le test a montré

- Pour le connecteur HTTP de Camunda, une réponse 4xx ou 5xx n'est pas une erreur : le processus continue et le code arrive dans la variable (`esb1ErrorStatus` = 404). Pour le 409 VEHICLE_UNAVAILABLE, le BPMN doit donc tester ce code.
- Les ESB relaient les erreurs RFC 7807 (`application/problem+json`) et savent les lire.
- L'ESB 1 reçoit le `X-Correlation-Id` envoyé par Camunda (journal : `X-Correlation-Id = exemple-001`).
- Fleet Service arrêté : avec une `faultSequence` vide, l'ESB 1 ne répond pas (l'appelant attend), puis répond 202 sans corps. La `faultSequence` de l'exemple répond 503 tout de suite. WSO2 MI suspend un endpoint 30 s après un échec ; l'exemple réduit ce délai à 5 s.
- Le vrai Booking Service vérifie la disponibilité auprès du vrai Fleet Service, à travers l'ESB 1 (`FLEET_URL` = `http://esb1:8290`) : le véhicule doit être dans la réponse de `GET /vehicles/availability` (statut `AVAILABLE`), sinon 409 `VEHICLE_UNAVAILABLE`. Un véhicule passé en `IN_MAINTENANCE` par `PUT /vehicles/{id}/status` (à travers l'ESB 1 aussi) est donc refusé. Une réservation qui en chevauche une autre est refusée par la base (409 aussi).

## Lancer la démo

Depuis la racine du dépôt (Docker Compose 2.24 ou plus récent) :

```powershell
docker compose -f compose.yaml -f exemples/compose.exemples.yaml up -d
```

Puis :

| Test | Commande | Résultat attendu |
|---|---|---|
| ESB 1 → Fleet | `curl.exe "http://localhost:8290/vehicles/availability?vehicleId=VEH-000010"` | 200, `"count":1` et le véhicule (statut `AVAILABLE`) |
| Booking → ESB 1 → Fleet | `curl.exe -i -X POST -H "Content-Type: application/json" -H "Idempotency-Key: demo-001" -d "@exemples/reservation.json" http://localhost:8083/bookings` | 201, réservation `CONFIRMED` ; relancée telle quelle : même réponse et `Idempotent-Replayed: true` |
| Double réservation | la même commande avec `Idempotency-Key: demo-002` | 409 `VEHICLE_UNAVAILABLE`, refusée par la base |
| Erreur RFC 7807 à travers l'ESB 1 | `curl.exe -i http://localhost:8290/vehicles/VEH-999999` | 404, `application/problem+json` et l'en-tête `X-Esb-Parsed-Title: Unknown vehicle` |
| Fleet arrêté | `docker compose stop fleet-service`, puis la commande « ESB 1 → Fleet » | 503 `SERVICE_UNAVAILABLE` ; après `docker compose start fleet-service` : 200 en quelques secondes |
| ESB 2 → Maintenance | `curl.exe -i -X POST -H "Content-Type: application/json" -H "Idempotency-Key: demo-mnt-001" -d "@exemples/maintenance-order.json" http://localhost:8291/maintenance-orders` | 201, ordre `OPEN` ; relancée telle quelle : même ordre et `Idempotent-Replayed: true` ; avec une autre `Idempotency-Key` : 409 `OPEN_ORDER_EXISTS` (un seul ordre ouvert par véhicule) |
| Camunda → ESB 1 → ESB 2 | `curl.exe -X POST -H "Content-Type: application/json" -d "{}" http://localhost:8080/engine-rest/process-definition/key/exemple-connecteur-http/start` | une instance ; dans Cockpit (http://localhost:8080/camunda/app/cockpit/, demo / demo) : `esb1Status` 200, `esb1ErrorStatus` 404, `esb2Status` 201 |

Retour à la normale :

```powershell
docker compose -f compose.yaml -f exemples/compose.exemples.yaml down
docker compose up -d
```
