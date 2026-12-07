# Rentigo – plateforme de l'étape 3

Périmètre réduit (location + maintenance) : 4 services métier, 2 ESB WSO2 Micro Integrator, Camunda 7 et PostgreSQL, sur un réseau Docker commun (`rentigo-net`). Tout se lance avec une seule commande.

## Démarrer en une commande

Prérequis : Docker Desktop (ou Docker Engine avec Compose sous Linux ; la commande est `docker compose`, avec un espace), environ 3 Go de mémoire pour Docker (2,5 Go mesurés ; l'API Manager en demande 2 à 3 de plus), 3 Go de disque et Internet au premier démarrage (environ 1,1 Go à télécharger).

```powershell
git clone https://github.com/meliuos/rentigo.git
cd rentigo
docker compose up -d
```

- Le premier démarrage télécharge les images et construit celles de Camunda, du Customer Repository, du Fleet Service, du Booking Service et du Maintenance Service : environ 2 minutes sur le PC de Mootez (quelques secondes pour chaque service Node.js). Ensuite, tout redémarre sans Internet.
- `docker compose ps` : attendre que `postgres`, `customer-service`, `fleet-service`, `booking-service`, `maintenance-service`, `camunda`, `esb1` et `esb2` soient `healthy` (environ 15 secondes une fois les images prêtes).
- Camunda : http://localhost:8080/camunda/app/ (demo / demo).

## Conteneurs et ports

Chaque service a un nom fixe sur le réseau `rentigo-net` et le même port dans Docker et sur le PC. Dans une configuration lue par un conteneur (endpoint d'ESB, connecteur Camunda, variable d'environnement), on écrit ce nom, jamais `localhost`. Dans `docker ps`, les conteneurs s'appellent `rentigo-<nom>` (par exemple `rentigo-esb1`), pour ne pas gêner ceux d'autres projets.

| Nom | Rôle | Responsable | Depuis un conteneur | Depuis le PC |
|---|---|---|---|---|
| `customer-service` | Customer Repository (code : `services/customer-repository/`) | Yassine | `http://customer-service:8081` | http://localhost:8081 |
| `fleet-service` | Fleet Service, seul à écrire `Vehicle.status` ; faux `POST /notifications` qui écrit dans `logs/notifications.log`, dans le conteneur | Oussama | `http://fleet-service:8082` | http://localhost:8082 |
| `booking-service` | Booking Service | Sarra | `http://booking-service:8083` | http://localhost:8083 |
| `maintenance-service` | Maintenance Service (code : `services/maintenance-service/`) | Adam B. | `http://maintenance-service:8084` | http://localhost:8084 |
| `esb1` | WSO2 MI n°1 | Eya | `http://esb1:8290` | http://localhost:8290 |
| `esb2` | WSO2 MI n°2 | Adam B. | `http://esb2:8291` | http://localhost:8291 |
| `camunda` | Camunda 7.24 : Cockpit, Tasklist, Admin, API REST | Mootez | `http://camunda:8080/engine-rest` | http://localhost:8080/camunda/app/ |
| `postgres` | PostgreSQL 17 : `customer_db`, `fleet_db`, `booking_db`, `maintenance_db` | Mootez (conteneur), Sarra (scripts) | `postgres:5432` | `localhost:5432` |
| `api-manager` (optionnel) | WSO2 API Manager | Cyrine | — | https://localhost:9443/publisher |

Autres ports : HTTPS des ESB 8253 et 8254, API de gestion des ESB 9164 et 9165, gateway de l'API Manager 8280 (HTTP) et 8243 (HTTPS).

### Endpoints des ESB (Eya, Adam B.)

| API de l'ESB | Service appelé | Routes |
|---|---|---|
| ESB 1 `/customers` | `http://customer-service:8081` | `GET /customers?idDocument=&idDocumentType=`, `POST /customers`, `GET /customers/{id}` ; détail dans [services/customer-repository/README.md](services/customer-repository/README.md) |
| ESB 1 `/vehicles` | `http://fleet-service:8082` | `GET /vehicles/availability?vehicleId=&agencyId=&category=` (réponse `{count, vehicles}` ; le Booking Service y cherche le véhicule), `GET /vehicles/{id}`, `PUT /vehicles/{id}/status` ; détail dans [services/fleet-service/README.md](services/fleet-service/README.md) |
| ESB 1 `/bookings` et `/contracts` | `http://booking-service:8083` | `POST /bookings`, `GET /bookings?vehicleId=&status=&customerId=`, `GET /bookings/{id}`, `POST /bookings/{id}/cancel`, `POST /bookings/{id}/contract`, `GET /contracts/{id}`, `POST /contracts/{id}/return` ; détail dans [services/booking-service/README.md](services/booking-service/README.md) |
| ESB 1 `/notifications` (optionnel) | `http://fleet-service:8082` (route du Fleet Service) | `POST /notifications` |
| ESB 2 `/maintenance-orders` | `http://maintenance-service:8084` | `POST /maintenance-orders` (avec `Idempotency-Key`), `GET /maintenance-orders/{id}`, `PUT /maintenance-orders/{id}` (clôture) ; détail dans [services/maintenance-service/README.md](services/maintenance-service/README.md) et [esb2/README.md](esb2/README.md) |

Les ports sont ceux des contrats ([contracts/README.md](contracts/README.md)).

### Qui appelle les ESB et Camunda

| Appelant | Adresse |
|---|---|
| Camunda, connecteur HTTP (déjà installé) | `http://esb1:8290/…` et `http://esb2:8291/maintenance-orders` |
| Booking Service, disponibilité du véhicule (synchrone) | variable `FLEET_URL` = `http://fleet-service:8082` : appel direct pour l'instant ; `http://esb1:8290` quand l'ESB 1 aura son API `/vehicles` |
| API Manager : API Location/Maintenance et API Disponibilité | `http://camunda:8080/engine-rest` et `http://esb1:8290` |

Processus Camunda (id dans le BPMN) : `rental` et `maintenance`. Démarrage par REST : `POST http://localhost:8080/engine-rest/process-definition/key/maintenance/start`.

## Où mettre quoi

Chacun travaille dans ses dossiers. Dans `compose.yaml`, chacun ne modifie que le bloc de son service ; le reste de `compose.yaml` et `infra/` : Mootez, sauf les scripts de Sarra dans `infra/db/`.

| Dossier | Contenu | Responsable | Pris en compte par |
|---|---|---|---|
| `contracts/` | `customer.yaml`, `fleet.yaml`, `booking.yaml`, `maintenance.yaml` (OpenAPI 3, ces noms-là) | Yassine | tests de contrat avec le proxy Prism ([contracts/README.md](contracts/README.md)) |
| `infra/db/init/` | `00_create_databases.sql` (bases et comptes) ; `01_customer_db.sql` à `04_maintenance_db.sql` (tables, contraintes, données de test) ; `05_customer_db_idempotency.sql` et `06_maintenance_db_idempotency.sql` (tables d'idempotence du Customer Repository et du Maintenance Service) ; `99_grants.sql` (droits des comptes, en dernier) | Sarra (01 à 04), Yassine (05), Adam B. (06), Mootez (00, 99) | premier démarrage, sur une base vide |
| `infra/db/tests/` | `test_constraints.sql` (écritures qui doivent être refusées), `demo_double_booking.sql` | Sarra | `docker compose exec postgres psql -U postgres -f /tests/test_constraints.sql` |
| `esb1/`, `esb2/` | projets WSO2 MI de VS Code ; fichiers dans `src/main/wso2mi/artifacts/` (`apis`, `endpoints`, `sequences`, `templates`) | Eya, Adam B. | `docker compose restart esb1` (ou `esb2`) |
| `bpmn/` | `rental.bpmn`, `maintenance.bpmn` et les 4 formulaires `.form` ; n'y mettre que des fichiers à déployer | à attribuer | `docker compose restart camunda`, ou « Deploy » de Camunda Modeler vers `http://localhost:8080/engine-rest` |
| `services/<nom>/` | code et `Dockerfile` du service ; `services/customer-repository/` (Yassine), `services/fleet-service/` (Oussama), `services/booking-service/` (Sarra) et `services/maintenance-service/` (Adam B.) sont branchés | chaque responsable | voir « Brancher un vrai service » |
| `exemples/` | fichiers testés : une API par ESB, un BPMN avec le connecteur HTTP, une démo complète | Mootez | jamais déployés, sauf par la démo ([exemples/README.md](exemples/README.md)) |

**Scripts SQL (Sarra).** PostgreSQL lance les fichiers de `infra/db/init/` par ordre alphabétique : `00` crée les bases et les comptes, `01` à `06` créent les tables et les données de test (avec le compte d'administration `postgres`), puis `99`, en dernier, donne à chaque compte de service la lecture et l'écriture sur les tables de sa base. Une table créée par un script numéroté avant `99` n'a besoin de rien d'autre.

PostgreSQL ne lance les scripts qu'au premier démarrage, quand le volume est vide. Après une modification, on repart d'une base vide (seules les bases sont effacées) :

```powershell
docker compose rm -sf postgres
docker volume rm rentigo_pgdata
docker compose up -d postgres
```

Si un script échoue, `postgres` reste `unhealthy` et les services Node.js ne démarrent pas : l'erreur est dans `docker compose logs postgres`. Corriger, puis repartir d'une base vide comme ci-dessus.

Tests de Sarra, sur la plateforme qui tourne (chaque écriture refusée affiche `PASS`) :

```powershell
docker compose exec postgres psql -U postgres -f /tests/test_constraints.sql
docker compose exec postgres psql -U postgres -f /tests/demo_double_booking.sql
```

`demo_double_booking.sql` laisse deux réservations de démo sur `VEH-000001` (janvier 2027) ; repartir d'une base vide pour les effacer.

**ESB (Eya, Adam B.).** Créer le projet avec l'extension WSO2 MI de VS Code, nommé `esb1` (ou `esb2`), à la racine du dépôt. Si Docker a déjà créé un dossier `esb1/` vide, le supprimer d'abord. Après une modification : `docker compose restart esb1`. Après avoir supprimé ou renommé un fichier : `docker compose up -d --force-recreate esb1`. Seuls `apis`, `endpoints`, `sequences` et `templates` sont montés : pour un autre type (local entries, proxy services…), demander à Mootez.

**Camunda.** Les groupes `agent`, `mechanic` et `agy-001` à `agy-004` se créent une fois dans Admin (http://localhost:8080/camunda/app/admin/). Ils sont gardés dans le volume `camunda-data`, comme les instances.

## Brancher un vrai service

Les quatre services sont branchés : il n'y a plus de mock dans `compose.yaml`. Pour un nouveau service, ou pour remplacer un mock par le vrai service :

1. Ajouter `services/<nom>/Dockerfile`.
2. Dans `compose.yaml`, bloc du service : supprimer les 4 lignes sous `# --- mock ---` et décommenter les 3 lignes sous `# --- vrai service ---`.
3. `docker compose up -d --build maintenance-service` (avec le nom du service).

Le service lit sa configuration dans les variables d'environnement déjà prévues dans `compose.yaml` : `PORT` (son port du tableau), `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`. Un service qui lit plutôt une adresse complète, comme le Customer Repository, le Booking Service et le Maintenance Service (`DATABASE_URL`), change ces lignes dans son bloc. Exemple Spring Boot (`application.properties`), qui marche aussi hors Docker grâce aux valeurs par défaut :

```properties
server.port=${PORT:8084}
spring.datasource.url=jdbc:postgresql://${DB_HOST:localhost}:${DB_PORT:5432}/${DB_NAME:maintenance_db}
spring.datasource.username=${DB_USER:maintenance_svc}
spring.datasource.password=${DB_PASSWORD:maintenance_svc}
```

Exemple de `Dockerfile` pour un projet Maven ; le jar est construit dans Docker, donc `docker compose up` suffit sur n'importe quel PC :

```dockerfile
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /src
COPY pom.xml .
RUN mvn -q -B dependency:go-offline
COPY src ./src
RUN mvn -q -B -DskipTests package

FROM eclipse-temurin:21-jre
COPY --from=build /src/target/*.jar /app/app.jar
CMD ["java", "-jar", "/app/app.jar"]
```

**Booking Service et Fleet.** Avant chaque réservation, le Booking Service vérifie que le véhicule est dans la réponse de `GET /vehicles/availability` du Fleet Service (statut `AVAILABLE`) ; sinon, il répond 409 `VEHICLE_UNAVAILABLE`. Pour l'instant, il appelle le Fleet Service directement (`FLEET_URL: http://fleet-service:8082`). Quand l'ESB 1 aura son API `/vehicles` : `FLEET_URL: http://esb1:8290` dans le bloc `booking-service`, puis `docker compose up -d booking-service`. `FLEET_CHECK: disabled` coupe la vérification ; la base refuse quand même les doubles réservations.

## Exemples testés

Le dossier [exemples/](exemples/) contient des fichiers qui marchent avec nos images : une API pour chaque ESB (avec son endpoint) et un BPMN qui appelle les deux ESB avec le connecteur HTTP. C'est un point de départ pour Eya, Adam B. et l'auteur des BPMN. La démo complète se lance avec `docker compose -f compose.yaml -f exemples/compose.exemples.yaml up -d` ; détails et résultats attendus dans [exemples/README.md](exemples/README.md).

## Comptes de démo

Pour la démo seulement.

| Outil | Identifiant / mot de passe |
|---|---|
| Camunda (Cockpit, Tasklist, Admin) | `demo` / `demo` |
| PostgreSQL, administrateur | `postgres` / `postgres` |
| PostgreSQL, comptes des services | `customer_svc`, `fleet_svc`, `booking_svc`, `maintenance_svc`, mot de passe = nom du compte ; chacun n'ouvre que sa base, où il lit et écrit les tables |
| WSO2 MI, API de gestion | `admin` / `admin` |
| WSO2 API Manager | `admin` / `admin` |

## Commandes utiles

| Commande | Effet |
|---|---|
| `docker compose up -d` | démarre tout, ou relance ce qui est arrêté |
| `docker compose ps` | état des conteneurs |
| `docker compose logs -f esb1` | journal d'un conteneur (Ctrl+C pour quitter) |
| `docker compose restart esb1` | recharge les fichiers de l'ESB 1 (de même pour `esb2` et `camunda`) |
| `docker compose up -d --build booking-service` | reconstruit et relance un vrai service |
| `docker compose exec postgres psql -U postgres -d booking_db` | console SQL sur une base |
| `docker compose --profile gateway up -d` | démarre aussi l'API Manager |
| `docker compose down` | arrête tout ; les données restent |
| `docker compose down -v` | arrête tout et **efface** les données : bases, instances et groupes Camunda |

## Mode réparti : une partie par portable

Chaque partie tourne sur le portable de son responsable, avec sa propre base ; les portables communiquent par les ESB.

1. Tous sur le même réseau. Le partage de connexion d'un téléphone marche mieux que le Wi-Fi de l'école, qui bloque souvent les échanges entre PC.
2. Chacun relève son adresse IPv4 avec `ipconfig`. Les six lignes `IP_…` vont dans le `.env` de chaque portable, identiques partout. Modèle : [exemples/demo/ips.env](exemples/demo/ips.env).
3. Sur chaque portable, copier une fois le fichier du mode réparti à la racine (non versionné, lu tout seul par Docker ; Mac, Linux : `cp`) :
   - démo : `copy exemples\demo\compose.override.yaml compose.override.yaml` (ESB 1 d'Eya, ESB 2 d'Adam B. et le vrai Maintenance Service ; Camunda charge le BPMN d'exemple tant que `bpmn/` est vide) ;
   - quand `bpmn/` a aussi ses fichiers : `copy infra\compose.override.example.yaml compose.override.yaml`.
4. Pare-feu Windows, dans PowerShell lancé en administrateur :
   ```powershell
   Set-NetConnectionProfile -InterfaceAlias Wi-Fi -NetworkCategory Private
   New-NetFirewallRule -DisplayName "Rentigo demo" -Direction Inbound -Protocol TCP -LocalPort 8080,8081,8082,8083,8084,8290,8291,8243,8280,9443 -Action Allow -Profile Private
   ```
5. Chacun lance seulement sa partie :
   - Yassine : `docker compose up -d postgres customer-service`
   - Oussama : `docker compose up -d postgres fleet-service`
   - Sarra : `docker compose up -d postgres booking-service`
   - Eya : `docker compose up -d esb1`
   - Adam B. : `docker compose up -d postgres maintenance-service esb2`
   - Mootez : `docker compose up -d camunda`
   - Cyrine (optionnel) : `docker compose --profile gateway up -d api-manager`
6. Démo, depuis le portable du projecteur : `powershell -ExecutionPolicy Bypass -File exemples\demo\scenario.ps1` (une seule étape : `-Step 0`). L'étape 0 vérifie que chaque portable répond et que les données de départ sont propres.

Les noms et les ports ne changent pas ; seules les adresses du `.env` changent. Après une répétition, Sarra et Oussama remettent leur base à zéro : `docker compose down -v`, puis leur commande `up -d`.

Plan B, sans réseau entre les portables : toute la démo sur un seul PC. Dans son `.env`, les six adresses valent `127.0.0.1` ; puis `docker compose -f compose.yaml -f exemples/demo/un-seul-pc.yaml up -d --wait` et le même script.

## Réglages propres à un PC (.env)

Si 5432 ou 8080 est déjà pris sur votre PC (autre PostgreSQL, autre application), créer à la racine un fichier `.env` (non versionné) :

```ini
POSTGRES_HOST_PORT=5433
CAMUNDA_HOST_PORT=8180
```

Seule l'adresse depuis le PC change (`localhost:5433`, http://localhost:8180/camunda/app/). Les conteneurs utilisent toujours `postgres:5432` et `camunda:8080`. Les ports des services et des ESB, eux, ne changent pas : les autres parties les appellent.

## Problèmes fréquents

- **`port is already allocated` ou `address already in use`** : un autre programme utilise le port. Pour 5432 et 8080, voir le fichier `.env` ci-dessus. Pour les autres, trouver le programme avec `netstat -ano | findstr :8290`, puis l'arrêter.
- **`The container name "/rentigo-…" is already in use`** : un conteneur d'un autre dossier porte déjà ce nom (souvent une ancienne copie du dépôt). Le retrouver avec `docker ps -a`, puis l'arrêter et le supprimer s'il ne sert plus.
- **L'ESB 2 répond 503 `SERVICE_UNAVAILABLE`** : le Maintenance Service ne répond pas (arrêté, ou adresse fausse en mode réparti). `docker compose ps maintenance-service`, puis `docker compose logs maintenance-service`.
- **La construction de `camunda` échoue** : elle télécharge Camunda (downloads.camunda.cloud) et le connecteur HTTP (repo1.maven.org). Vérifier Internet, puis `docker compose build camunda`.
- **Un ESB ne voit pas mes changements** : `docker compose restart esb1` ; après une suppression ou un renommage, `docker compose up -d --force-recreate esb1`.
- **Un BPMN n'apparaît pas dans Cockpit** : l'erreur de déploiement est dans `docker compose logs camunda`.
- **Mes tables n'existent pas, ou `postgres` reste `unhealthy`** : les scripts SQL ne tournent que sur un volume vide, et un script en erreur arrête l'initialisation (voir « Scripts SQL »).
- **Conteneurs lents ou qui redémarrent en boucle** : mémoire insuffisante. Sous Windows, dans `%UserProfile%\.wslconfig`, mettre `[wsl2]` puis `memory=6GB` sur la ligne suivante, lancer `wsl --shutdown`, puis redémarrer Docker Desktop. Ou ne pas lancer l'API Manager.

## Pourquoi une image Camunda construite ici

L'image Docker de Camunda 7 n'est plus disponible sur Docker Hub. [infra/camunda/Dockerfile](infra/camunda/Dockerfile) construit donc l'image à partir de l'archive officielle Camunda 7.24 Run (Community Edition, la dernière version communautaire) et y ajoute le connecteur HTTP, absent de Run, après vérification de son empreinte SHA-1. Si l'archive disparaît un jour, Operaton (`operaton/operaton`), un fork de Camunda 7, est la solution de repli.

## État au 7 décembre 2026

Plateforme lancée pour de vrai sur le PC de Mootez (Windows 11, Docker 29.9), à partir de volumes vides, avec les bases de Sarra, le Customer Repository de Yassine, le Fleet Service d'Oussama, le Booking Service de Sarra et les fichiers d'exemple : 70 vérifications, toutes passées.

- `docker compose up` : les 8 conteneurs sont prêts en 19 secondes (images déjà construites) ; environ 2,2 Go de mémoire au démarrage.
- PostgreSQL 17 : les 8 scripts de `infra/db/init/` tournent sans erreur ; tables et données de test présentes ; chaque compte lit et écrit dans sa base et ne peut pas ouvrir celle d'un autre ; fuseau `Africa/Tunis`.
- Tests : `test_constraints.sql` 22 PASS sur 22 ; `demo_double_booking.sql` refuse le chevauchement ; `node --test` : les 7 tests du Booking Service, les 15 du Customer Repository et les 18 du Maintenance Service passent, chacun avec son compte (`booking_svc`, `customer_svc`, `maintenance_svc`). Le Fleet Service n'a pas encore de tests.
- Customer Repository : le client de test est trouvé par sa pièce d'identité (`CUS-000001`).
- Fleet Service : 10 véhicules disponibles ; véhicule inconnu : 404 en `application/problem+json` ; `AVAILABLE` → `IN_MAINTENANCE` → `AVAILABLE` avec le compte `fleet_svc` ; transition interdite : 409 `INVALID_STATUS_TRANSITION` ; `POST /notifications` écrit dans `logs/notifications.log`.
- Booking Service → Fleet Service (appel direct) : un véhicule en maintenance est refusé (409 `VEHICLE_UNAVAILABLE`), puis accepté une fois revenu `AVAILABLE` (201).
- Démo des exemples (`exemples/compose.exemples.yaml`) : Booking → ESB 1 → Fleet : 201, même réponse si la même `Idempotency-Key` revient, 409 sur une période qui chevauche, 409 pour un véhicule mis en maintenance à travers l'ESB 1 ; une erreur RFC 7807 du Fleet Service traverse l'ESB 1, qui en lit le titre ; ESB 2 → Maintenance Service : 201 ; Camunda → ESB 1 → ESB 2 : 200, 404 et 201 dans les variables ; voir [exemples/README.md](exemples/README.md).
- Mode réparti, répété sur un seul PC (`exemples/demo`, les six adresses du `.env` = l'adresse du PC) : chaque conteneur joint les autres par cette adresse ; les 11 étapes de `scenario.ps1` donnent le résultat attendu ; `demo-002` apparaît dans les journaux de Booking, de l'ESB 1 et de Fleet. Fleet arrêté : 503 tout de suite, de l'ESB 1 comme du Booking Service ; Fleet relancé : 201 avec la même `Idempotency-Key`, quelques secondes plus tard.
- ESB 1 d'Eya (`esb1/`), en mode réparti : `esb1/test/test_esb1.py` passe (33 tests sur 33) ; les 11 étapes de `scenario.ps1` passent par cet ESB 1, que la démo utilise à la place de l'exemple.
- Redémarrage de `postgres` : les scripts ne sont pas relancés ; aucun service ne s'arrête (chacun écrit la connexion coupée dans son journal) et les trois répondent de nouveau dès que PostgreSQL est relancé.
- Un script SQL en erreur (essai avec une division par zéro) laisse `postgres` `unhealthy`.
- Camunda : Cockpit, Tasklist et Admin répondent (demo / demo) ; le BPMN du dossier monté est déployé au démarrage.
- `docker compose config` valide aussi avec le profil `gateway` et en mode réparti ; sans adresses dans `.env`, le message nomme celle qui manque.
- Maintenance Service et ESB 2 d'Adam B., sur le PC d'Adam B. (Windows 11, Docker 29.10), avec `docker compose up -d --build postgres maintenance-service esb2` : `node --test` 18 tests sur 18 ; aucune violation du contrat `contracts/maintenance.yaml` (proxy Prism). À travers l'ESB 2 (`localhost:8291`), avec le compte `maintenance_svc` : ouverture 201, même `Idempotency-Key` : même ordre (`Idempotent-Replayed: true`), 2e ordre ouvert sur le même véhicule : 409 `OPEN_ORDER_EXISTS`, clôture 200 (et 200 si elle revient), ordre inconnu 404, `X-Correlation-Id` créé par l'ESB 2 quand il manque. Maintenance Service arrêté : 503 `SERVICE_UNAVAILABLE` en RFC 7807 après le délai de 10 s ; relancé : 200 tout de suite. Redémarrage de `postgres` : le service ne s'arrête pas. Appel `callEsb2` du BPMN d'exemple : 201, puis 201 rejoué.
- Mode réparti avec l'ESB 2 d'Adam B. et le vrai Maintenance Service, répété sur le PC de Mootez : les 11 étapes de `scenario.ps1` passent (étape 0 : `GET /maintenance-orders/MNT-000001` à travers l'ESB 2 : 200). Plan B, tout sur un PC (`exemples/demo/un-seul-pc.yaml`) : les 11 étapes passent aussi.

Pas encore testé : l'API Manager (profil `gateway`), le mode réparti sur plusieurs vrais portables (répété sur un seul PC), les BPMN `rental` et `maintenance` (pas encore écrits).
