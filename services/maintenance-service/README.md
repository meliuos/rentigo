# Maintenance Service

Owns **MaintenanceOrder** in `maintenance_db` (C.3). Exposed through **ESB 2** (`esb2/`). Node.js 20+, Express 5, PostgreSQL.
Contract: [`contracts/maintenance.yaml`](../../contracts/maintenance.yaml).

## Routes

| Route | Use (B.4) | Success | Business errors |
|---|---|---|---|
| `POST /maintenance-orders` | Step 2: open the order | 201 OPEN | 400, 409 `OPEN_ORDER_EXISTS` / `IDEMPOTENCY_KEY_REUSED`, 422 |
| `GET /maintenance-orders/{orderId}` | Read an order | 200 | 404 `MAINTENANCE_ORDER_NOT_FOUND` |
| `PUT /maintenance-orders/{orderId}` | Step 9: close the order (report, cost) | 200 CLOSED | 404, 409 `ORDER_NOT_OPEN`, 422 |
| `GET /health` | Monitoring | 200 | |

- **One OPEN order per vehicle**: the partial unique index `mnt_one_open_order_per_vehicle` refuses a
  second one, even under concurrent calls (409 `OPEN_ORDER_EXISTS`). Once the order is CLOSED the vehicle
  can get a new one.
- `RETURN_DAMAGE` needs a `contractId` (same rule as the CHECK `mnt_return_contract`).
- `POST` needs an `Idempotency-Key` (400 otherwise); a Camunda retry gets the stored answer, no second order.
- `PUT` is idempotent: the same close sent again answers 200 with the order unchanged; a close with other
  values on a CLOSED order is 409 `ORDER_NOT_OPEN`.
- `openedByEmployeeId` / `mechanicEmployeeId` default to the `X-Employee-Id` header when not in the body.
- This service never touches `Vehicle.status`: the maintenance process blocks and releases the car through
  the Fleet Service on ESB 1.
- Same structure as the Customer Repository and the Booking Service (`db.js` and `idempotency.js` are the same files).

## Database

`maintenance_db` and the `maintenance_svc` account are created by `infra/db/init/00_create_databases.sql`,
the table by `04_maintenance_db.sql`. This service adds its Idempotency-Key table with
`06_maintenance_db_idempotency.sql`; `99_grants.sql` (run last) gives `maintenance_svc` access to both.

## Run

```bash
npm install
DATABASE_URL=postgres://postgres:postgres@localhost:5432/maintenance_db npm start   # port 8084
```

## Test

Needs `maintenance_db` created by `infra/db/init` (18 tests, real database):

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5432/maintenance_db npm test
```

Checked against the contract with the Prism validating proxy (no violation):

```bash
npx @stoplight/prism-cli proxy contracts/maintenance.yaml http://localhost:8084 --errors -p 4010
```

## In the platform (`compose.yaml`)

The `maintenance-service` block builds this folder and connects with the `maintenance_svc` account
(`infra/db/init/00` and `99`). With ESB 2:

```bash
docker compose up -d --build postgres maintenance-service esb2
```

## Example (through ESB 2, host port 8291)

```bash
curl -i -X POST localhost:8291/maintenance-orders \
  -H 'Content-Type: application/json' -H 'Idempotency-Key: rental-42-OpenMaintenanceOrder' \
  -H 'X-Correlation-Id: demo-001' -H 'X-Agency-Id: AGY-001' -H 'X-Employee-Id: EMP-000001' \
  -d '{"vehicleId":"VEH-000001","type":"RETURN_DAMAGE","description":"Dented front-left door.",
       "agencyId":"AGY-001","contractId":"CTR-000001"}'

curl -i -X PUT localhost:8291/maintenance-orders/MNT-000002 \
  -H 'Content-Type: application/json' -H 'X-Correlation-Id: demo-001' -H 'X-Employee-Id: EMP-000007' \
  -d '{"status":"CLOSED","report":"Door panel replaced. Check passed.","cost":{"amount":650,"currency":"TND"}}'
```
