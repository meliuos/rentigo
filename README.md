# Rentigo, step 3 - Data and Booking Service (Sarra)

Folders follow the repository layout of the team (sync rule 2):

| Folder | Content |
|---|---|
| `infra/db/init/` | SQL scripts of `customer_db`, `fleet_db`, `booking_db`, `maintenance_db` (run in order by PostgreSQL at start-up) |
| `infra/db/tests/` | `test_constraints.sql` (21 refused writes, all PASS) and `demo_double_booking.sql` (demo step 3) |
| `infra/docker-compose.data.yml` | PostgreSQL + Fleet Service + Booking Service, to merge into the main docker-compose |
| `services/booking-service/` | Booking Service (Node.js), its tests and Dockerfile |
| `services/fleet-service/` | Fleet Service + fake `POST /notifications` (Oussama), owner of `Vehicle.status` |

Run the three together: `docker compose -f infra/docker-compose.data.yml up --build`
(Fleet on 8082, Booking on 8083; Booking checks the vehicle with Fleet before each booking).

Quick check with a local PostgreSQL:

```bash
for f in infra/db/init/*.sql; do psql -h localhost -U postgres -f "$f"; done
psql -h localhost -U postgres -f infra/db/tests/test_constraints.sql
psql -h localhost -U postgres -f infra/db/tests/demo_double_booking.sql
```
