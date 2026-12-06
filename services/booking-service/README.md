# Booking Service

Owns **Booking** and **Contract** in `booking_db` (C.3). Exposed through ESB 1. Node.js 20+, Express 5, PostgreSQL.

## Routes

| Route | Use (B.3) | Success | Business errors |
|---|---|---|---|
| `POST /bookings` | Step 4: reserve the slot | 201 Booking CONFIRMED | 409 `VEHICLE_UNAVAILABLE`, 422, 503 `FLEET_SERVICE_UNAVAILABLE` |
| `GET /bookings?vehicleId=&status=&customerId=` | Maintenance: find affected bookings | 200 list | 422 |
| `GET /bookings/{id}` | Read a booking | 200 | 404 |
| `POST /bookings/{id}/cancel` | Step 6: cancellation or no-show | 200 Booking CANCELLED | 404, 409 `BOOKING_NOT_CONFIRMED` |
| `POST /bookings/{id}/contract` | Step 8: pick-up | 201 Contract ACTIVE, Booking CONVERTED | 404, 409 `CONTRACT_ALREADY_EXISTS`, 422 `DRIVER_REQUIRED` |
| `GET /contracts/{id}` | Read a contract | 200 | 404 |
| `POST /contracts/{id}/return` | Step 11: return | 200 Contract CLOSED (+ `damage`) | 404, 409 `CONTRACT_NOT_ACTIVE`, 422 |
| `GET /health` | Monitoring | 200 | |

Every `POST` needs an `Idempotency-Key` header (400 otherwise). `X-Correlation-Id`, `X-Agency-Id` and `X-Employee-Id` are read, logged and sent on to the Fleet Service. Errors use RFC 7807 (`application/problem+json`).

## Run

```bash
npm install
DATABASE_URL=postgres://postgres:postgres@localhost:5432/booking_db \
FLEET_URL=http://localhost:8082 npm start          # FLEET_CHECK=disabled to run without the Fleet Service
```

## Test

Needs `booking_db` created by `infra/db/init` (the tests start their own mock Fleet Service):

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5432/booking_db npm test
```

## Example

```bash
curl -i -X POST localhost:8083/bookings \
  -H 'Content-Type: application/json' -H 'Idempotency-Key: rental-42-CreateBooking' \
  -H 'X-Correlation-Id: demo-001' -H 'X-Agency-Id: AGY-003' \
  -d '{"customerId":"CUS-000001","vehicleId":"VEH-000001","channel":"WEBSITE",
       "pickupAgencyId":"AGY-003","returnAgencyId":"AGY-004",
       "pickupDateTime":"2027-01-10T09:00:00+01:00","returnDateTime":"2027-01-14T18:00:00+01:00",
       "estimatedPrice":{"amount":530,"currency":"TND"}}'
```
