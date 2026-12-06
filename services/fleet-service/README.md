# Fleet Service + Notification (Oussama)

Owns **Vehicle**, **Agency** (and later **Transfer**) in `fleet_db` (C.3). Exposed through ESB 1.
It is the **only writer** of `Vehicle.status`. Node.js 22, Express 4, PostgreSQL.
`fleet_db` is created by `infra/db/init/02_fleet_db.sql`.

## Routes

| Route | Use | Success | Errors |
|---|---|---|---|
| `GET /vehicles/availability?agencyId=&category=&vehicleId=` | F1 search; Booking Service check before `POST /bookings` | 200 `{ count, vehicles }` (AVAILABLE only) | 503 |
| `GET /vehicles/{id}` | Read one vehicle, any status | 200 | 404 |
| `PUT /vehicles/{id}/status` `{"status":"IN_MAINTENANCE","reason":"MAINTENANCE_OPENED","referenceId":"MNT-000002"}` | B.3 pick-up/return, B.4 steps 2/8 | 200 (same status again = no change) | 404, 409 `INVALID_STATUS_TRANSITION`, 422 `INVALID_STATUS` |
| `POST /notifications` `{"customerId":"…","message":"…"}` | Fake Notification Adapter (B.4 step 4) | 202, line in `logs/notifications.log` | 422 `MESSAGE_REQUIRED` |
| `GET /health` | Monitoring | 200 | |

- Errors: RFC 7807 (`application/problem+json`), including malformed JSON (400 `MALFORMED_JSON`).
- Allowed status changes (`contracts/fleet.yaml`): AVAILABLE → RENTED or IN_MAINTENANCE; RENTED → AVAILABLE or
  IN_MAINTENANCE; IN_MAINTENANCE → AVAILABLE. Anything else is 409 `INVALID_STATUS_TRANSITION`.
  BOOKED and IN_TRANSFER are not used by the PoC (booked periods live in `booking_db`).
- `X-Correlation-Id` (generated if missing), `X-Agency-Id`, `X-Employee-Id` are read, logged and echoed.
- `POST /notifications` accepts an `Idempotency-Key`: a retry returns the same `notificationId` and writes nothing.
- No RabbitMQ in the reduced scope: `VehicleStatusChanged` is logged in the common envelope (6.3).

## Link with the Booking Service

Booking Service (`services/booking-service/src/fleetClient.js`) calls
`GET /vehicles/availability?vehicleId=…&pickupDateTime=…&returnDateTime=…` before inserting a booking.
The list contains the vehicle only if its status is AVAILABLE, otherwise Booking answers
**409 VEHICLE_UNAVAILABLE**. The dates are accepted but ignored: the period overlap is checked in `booking_db`.

## Run

Everything together (PostgreSQL + Fleet + Booking): `docker compose -f infra/docker-compose.data.yml up --build`

Alone, with a local PostgreSQL that already has `fleet_db`:

```bash
npm install
DB_PORT=5432 DB_USER=postgres DB_PASSWORD=postgres npm start      # http://localhost:8082
```

## Demo (deliverable: a vehicle in maintenance cannot be booked)

```bash
curl -X PUT localhost:8082/vehicles/VEH-000001/status -H 'Content-Type: application/json' -d '{"status":"IN_MAINTENANCE"}'
curl -i -X POST localhost:8083/bookings -H 'Content-Type: application/json' -H 'Idempotency-Key: demo-1' \
  -H 'X-Correlation-Id: demo-1' -H 'X-Agency-Id: AGY-001' -H 'X-Employee-Id: EMP-0001' \
  -d '{"customerId":"CUS-000001","vehicleId":"VEH-000001","channel":"AGENCY","pickupAgencyId":"AGY-001",
       "returnAgencyId":"AGY-001","pickupDateTime":"2027-02-10T09:00:00+01:00",
       "returnDateTime":"2027-02-14T18:00:00+01:00","estimatedPrice":{"amount":400,"currency":"TND"}}'
# -> 409 VEHICLE_UNAVAILABLE
```
