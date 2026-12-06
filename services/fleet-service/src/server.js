// Rentigo - Fleet Service (ESB 1)
// Owns Vehicle, Agency (and Transfer later). ONLY this service writes Vehicle.status.
// Routes (C.4): GET /vehicles/availability, GET /vehicles/{id}, PUT /vehicles/{id}/status
// Plus the fake Notification service: POST /notifications (writes to a log file).

const express = require('express');
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { Pool } = require('pg');

const PORT = process.env.PORT || 8082;
const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME || 'fleet_db',
  user: process.env.DB_USER || 'rentigo',
  password: process.env.DB_PASSWORD || 'rentigo',
});
// An idle connection dropped by PostgreSQL (restart) must not crash the service.
pool.on('error', (e) => console.error('fleet_db idle client error:', e.message));
const NOTIF_LOG =process.env.NOTIF_LOG || path.join(__dirname, '..', 'logs', 'notifications.log');
fs.mkdirSync(path.dirname(NOTIF_LOG), { recursive: true });

const STATUSES = ['AVAILABLE', 'BOOKED', 'RENTED', 'IN_MAINTENANCE', 'IN_TRANSFER'];

const app = express();

// ---- Traceability: read the 3 headers, log every call, echo the correlationId ----
// Runs before express.json() so that a malformed body still gets a correlationId.
// The gateway normally creates the correlationId; if it is missing (direct call), we create one.
app.use((req, res, next) => {
  req.trace = {
    correlationId: req.get('X-Correlation-Id') || randomUUID(),
    agencyId: req.get('X-Agency-Id') || null,
    employeeId: req.get('X-Employee-Id') || null,
  };
  res.set('X-Correlation-Id', req.trace.correlationId);
  console.log(JSON.stringify({ at: new Date().toISOString(), method: req.method, path: req.originalUrl, ...req.trace }));
  next();
});

app.use(express.json());

// ---- Errors in RFC 7807 format (application/problem+json) ----
function problem(res, status, code, title, detail, req) {
  res.status(status).type('application/problem+json').json({
    type: `https://rentigo.tn/errors/${code}`,
    title,
    status,
    detail,
    code,
    instance: req.originalUrl,
    correlationId: req.trace.correlationId,
  });
}

// Map a fleet_db row (Sarra's schema, infra/db/init/02_fleet_db.sql) to the canonical Vehicle (C.1).
// The price is not on the vehicle: it is in the tariff table (per category, season, rental type).
const toVehicle = (r) => ({
  vehicleId: r.vehicle_id,
  plateNumber: r.plate_number,
  vin: r.vin,
  brand: r.brand,
  model: r.model,
  category: r.category,
  fuelType: r.fuel_type,
  transmission: r.transmission,
  seats: r.seats,
  mileage: r.mileage,
  agencyId: r.current_agency_id,
  status: r.status,
  gpsDeviceId: r.gps_device_id,
  lastPosition: r.last_position_at
    ? { lat: Number(r.last_latitude), lon: Number(r.last_longitude), at: r.last_position_at }
    : null,
  updatedAt: r.updated_at,
});

app.get('/health', (req, res) => res.json({ status: 'UP', service: 'fleet-service' }));

// GET /vehicles/availability?agencyId=AGY-001&category=ECONOMY&vehicleId=VEH-000001
// Indicative read (flow F1): vehicles whose status is AVAILABLE right now.
// The Booking Service calls it with vehicleId (+ pickupDateTime/returnDateTime, accepted but not used:
// the period check against other bookings is done by the Booking Service at write time).
app.get('/vehicles/availability', async (req, res) => {
  try {
    const { agencyId, category, vehicleId } = req.query;
    const params = [];
    let sql = "SELECT * FROM vehicle WHERE status = 'AVAILABLE'";
    if (vehicleId) { params.push(vehicleId); sql += ` AND vehicle_id = $${params.length}`; }
    if (agencyId) { params.push(agencyId); sql += ` AND current_agency_id = $${params.length}`; }
    if (category) { params.push(category); sql += ` AND category = $${params.length}`; }
    sql += ' ORDER BY vehicle_id';
    const { rows } = await pool.query(sql, params);
    res.json({ count: rows.length, vehicles: rows.map(toVehicle) });
  } catch (e) {
    console.error(e);
    problem(res, 503, 'DATABASE_UNAVAILABLE', 'Service unavailable', 'fleet_db does not answer', req);
  }
});

// GET /vehicles/{id}  -> read one vehicle (any status)
app.get('/vehicles/:id', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM vehicle WHERE vehicle_id = $1', [req.params.id]);
    if (!rows.length) return problem(res, 404, 'VEHICLE_NOT_FOUND', 'Unknown vehicle', `No vehicle ${req.params.id}`, req);
    res.json(toVehicle(rows[0]));
  } catch (e) {
    console.error(e);
    problem(res, 503, 'DATABASE_UNAVAILABLE', 'Service unavailable', 'fleet_db does not answer', req);
  }
});

// Allowed transitions (contracts/fleet.yaml). In the PoC, Vehicle.status is the physical state of the
// car; booked periods live in booking_db. BOOKED and IN_TRANSFER are never reached by a transition.
const TRANSITIONS = {
  AVAILABLE: ['RENTED', 'IN_MAINTENANCE'],        // pick-up; scheduled service or accident
  RENTED: ['AVAILABLE', 'IN_MAINTENANCE'],        // return without / with damage
  IN_MAINTENANCE: ['AVAILABLE'],                  // maintenance order closed
};
const REASONS = ['PICKUP', 'RETURN', 'MAINTENANCE_OPENED', 'MAINTENANCE_CLOSED'];

// PUT /vehicles/{id}/status   body: { "status": "IN_MAINTENANCE", "reason": "MAINTENANCE_OPENED", "referenceId": "MNT-000002" }
// Idempotent: the current status again -> 200, no change, no event (safe for Camunda retries).
// Other transitions than TRANSITIONS -> 409 INVALID_STATUS_TRANSITION.
app.put('/vehicles/:id/status', async (req, res) => {
  const { status, reason, referenceId } = req.body || {};
  if (!STATUSES.includes(status)) {
    return problem(res, 422, 'INVALID_STATUS', 'Invalid status', `status must be one of ${STATUSES.join(', ')}`, req);
  }
  if (reason !== undefined && !REASONS.includes(reason)) {
    return problem(res, 422, 'INVALID_STATUS', 'Invalid reason', `reason must be one of ${REASONS.join(', ')}`, req);
  }
  const client = await pool.connect().catch((e) => { console.error(e); return null; });
  if (!client) return problem(res, 503, 'DATABASE_UNAVAILABLE', 'Service unavailable', 'fleet_db does not answer', req);
  try {
    await client.query('BEGIN');
    // Lock the row: two concurrent changes of the same vehicle are checked one after the other.
    const current = await client.query('SELECT * FROM vehicle WHERE vehicle_id = $1 FOR UPDATE', [req.params.id]);
    if (!current.rows.length) {
      await client.query('ROLLBACK');
      return problem(res, 404, 'VEHICLE_NOT_FOUND', 'Unknown vehicle', `No vehicle ${req.params.id}`, req);
    }
    const from = current.rows[0].status;
    if (from === status) {
      await client.query('ROLLBACK');
      return res.json(toVehicle(current.rows[0]));
    }
    if (!(TRANSITIONS[from] || []).includes(status)) {
      await client.query('ROLLBACK');
      return problem(res, 409, 'INVALID_STATUS_TRANSITION', 'Invalid status transition',
        `Vehicle ${req.params.id} cannot go from ${from} to ${status}.`, req);
    }
    const { rows } = await client.query(
      'UPDATE vehicle SET status = $1, updated_at = now() WHERE vehicle_id = $2 RETURNING *',
      [status, req.params.id]
    );
    await client.query('COMMIT');
    // Reduced scope: no RabbitMQ. The event is logged in the common envelope (6.3),
    // so it can be published later without changing the route.
    console.log(JSON.stringify({
      eventType: 'VehicleStatusChanged',
      eventId: `EVT-${randomUUID()}`,
      occurredAt: new Date().toISOString(),
      agencyId: req.trace.agencyId,
      employeeId: req.trace.employeeId,
      correlationId: req.trace.correlationId,
      payload: { vehicleId: req.params.id, previousStatus: from, status, reason: reason || null, referenceId: referenceId || null },
    }));
    res.json(toVehicle(rows[0]));
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error(e);
    problem(res, 503, 'DATABASE_UNAVAILABLE', 'Service unavailable', 'fleet_db does not answer', req);
  } finally {
    client.release();
  }
});

// ---- Fake Notification service: POST /notifications -> writes to a log, answers 202 ----
// body: { "customerId": "CUS-000123", "channel": "EMAIL", "subject": "...", "message": "..." }
// Idempotency (contracts/common.yaml): a retry with the same Idempotency-Key and the same body returns
// the stored answer (Idempotent-Replayed: true) and writes nothing; the same key with another body
// is 409 IDEMPOTENCY_KEY_REUSED. The key is optional here (fake service). Kept in memory (lost on restart).
const notificationsByKey = new Map(); // key -> { body (JSON string), answer }

app.post('/notifications', (req, res) => {
  const key = req.get('Idempotency-Key');
  const bodyText = JSON.stringify(req.body || {});
  if (key && notificationsByKey.has(key)) {
    const stored = notificationsByKey.get(key);
    if (stored.body !== bodyText) {
      return problem(res, 409, 'IDEMPOTENCY_KEY_REUSED', 'Idempotency-Key already used',
        'This Idempotency-Key was already used for a different request.', req);
    }
    return res.status(202).set('Idempotent-Replayed', 'true').json(stored.answer);
  }

  const b = req.body || {};
  if (typeof b.message !== 'string' || !b.message) {
    return problem(res, 422, 'MESSAGE_REQUIRED', 'Missing message', 'message is required', req);
  }
  const notificationId = `NOT-${randomUUID()}`;
  // Body first, then the fields set by the service, so the caller cannot overwrite them.
  const line = JSON.stringify({
    ...b,
    channel: b.channel || 'EMAIL',
    notificationId,
    at: new Date().toISOString(),
    idempotencyKey: key || null,
    ...req.trace,
  });
  fs.appendFileSync(NOTIF_LOG, line + '\n');
  const answer = { notificationId, status: 'QUEUED' };
  if (key) notificationsByKey.set(key, { body: bodyText, answer });
  res.status(202).json(answer);
});

app.use((req, res) => problem(res, 404, 'ROUTE_NOT_FOUND', 'Not found', `${req.method} ${req.originalUrl}`, req));

// ---- Any other error (e.g. malformed JSON body) also answers in RFC 7807 ----
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.parse.failed') {
    return problem(res, 400, 'MALFORMED_JSON', 'Malformed JSON', 'The request body is not valid JSON', req);
  }
  console.error(err);
  problem(res, err.status || 500, 'INTERNAL_ERROR', 'Internal error', 'Unexpected error', req);
});

app.listen(PORT, '0.0.0.0', () => console.log(`fleet-service listening on 0.0.0.0:${PORT}`));
