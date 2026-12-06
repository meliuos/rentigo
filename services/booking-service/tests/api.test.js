// Integration tests: real booking_db (DATABASE_URL) + an in-process mock of the Fleet Service.
// Run: DATABASE_URL=postgres://postgres@localhost:5432/booking_db npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const unavailable = new Set(['VEH-000009']);
let fleetUp = true;
let fleetEmpty = false; // 202 without a body, as an ESB with an empty fault sequence answers
const fleet = http.createServer((req, res) => {
  if (!fleetUp) { res.writeHead(500); return res.end(); }
  if (fleetEmpty) { res.writeHead(202); return res.end(); }
  const vehicleId = new URL(req.url, 'http://x').searchParams.get('vehicleId');
  const list = unavailable.has(vehicleId) ? [] : [{ vehicleId, status: 'AVAILABLE' }];
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(list));
});

let server;
let base;
// A random year keeps each run independent from the data left by previous runs
const year = 2100 + Math.floor(Math.random() * 800);
const at = (day, hour = 9) => `${year}-03-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00+01:00`;
const key = () => `test-${Math.random().toString(36).slice(2)}`;

before(async () => {
  await new Promise((resolve) => fleet.listen(0, resolve));
  process.env.FLEET_URL = `http://127.0.0.1:${fleet.address().port}`;
  const app = require('../src/app');
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.close();
  fleet.close();
  await require('../src/db').pool.end();
});

async function call(method, path, body, headers = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Correlation-Id': 'test-corr', ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, headers: res.headers, body: await res.json() };
}

const bookingBody = (vehicleId, from, to, extra = {}) => ({
  customerId: 'CUS-000001', vehicleId, channel: 'WEBSITE',
  pickupAgencyId: 'AGY-003', returnAgencyId: 'AGY-004', pickupDateTime: from, returnDateTime: to,
  estimatedPrice: { amount: 530, currency: 'TND' }, ...extra,
});

test('full rental: booking, contract, return', async () => {
  const k = key();
  const created = await call('POST', '/bookings', bookingBody('VEH-000005', at(1), at(4)), { 'Idempotency-Key': k });
  assert.equal(created.status, 201);
  assert.equal(created.body.status, 'CONFIRMED');
  assert.match(created.body.bookingId, /^BKG-\d{6}$/);
  assert.equal(created.headers.get('x-correlation-id'), 'test-corr');

  const replay = await call('POST', '/bookings', bookingBody('VEH-000005', at(1), at(4)), { 'Idempotency-Key': k });
  assert.equal(replay.status, 201);
  assert.equal(replay.headers.get('idempotent-replayed'), 'true');
  assert.equal(replay.body.bookingId, created.body.bookingId);

  const contract = await call('POST', `/bookings/${created.body.bookingId}/contract`,
    { startMileage: 23000, pickupInspection: 'No damage, fuel full' },
    { 'Idempotency-Key': key(), 'X-Employee-Id': 'EMP-000003', 'X-Agency-Id': 'AGY-003' });
  assert.equal(contract.status, 201);
  assert.equal(contract.body.status, 'ACTIVE');
  assert.equal(contract.body.vehicleId, 'VEH-000005');

  const booking = await call('GET', `/bookings/${created.body.bookingId}`);
  assert.equal(booking.body.status, 'CONVERTED');

  const second = await call('POST', `/bookings/${created.body.bookingId}/contract`,
    { startMileage: 23000, pickupInspection: 'OK' }, { 'Idempotency-Key': key(), 'X-Employee-Id': 'EMP-000003' });
  assert.equal(second.status, 409);
  assert.equal(second.body.code, 'CONTRACT_ALREADY_EXISTS');

  const returned = await call('POST', `/contracts/${contract.body.contractId}/return`,
    { endMileage: 23885, returnInspection: 'Scratch on rear bumper', damage: true }, { 'Idempotency-Key': key() });
  assert.equal(returned.status, 200);
  assert.equal(returned.body.status, 'CLOSED');
  assert.equal(returned.body.damage, true);

  const again = await call('POST', `/contracts/${contract.body.contractId}/return`,
    { endMileage: 23900, returnInspection: 'x', damage: false }, { 'Idempotency-Key': key() });
  assert.equal(again.status, 409);
  assert.equal(again.body.code, 'CONTRACT_NOT_ACTIVE');
});

test('double booking is refused by the database, 2 h preparation buffer included', async () => {
  const first = await call('POST', '/bookings', bookingBody('VEH-000006', at(10), at(14)), { 'Idempotency-Key': key() });
  assert.equal(first.status, 201);
  const overlap = await call('POST', '/bookings',
    bookingBody('VEH-000006', at(12), at(16), { channel: 'PARTNER_API', partnerReference: `TRV-${key()}` }),
    { 'Idempotency-Key': key() });
  assert.equal(overlap.status, 409);
  assert.equal(overlap.body.code, 'VEHICLE_UNAVAILABLE');
  assert.equal(overlap.headers.get('content-type'), 'application/problem+json; charset=utf-8');
  const noPreparation = await call('POST', '/bookings', bookingBody('VEH-000006', at(14), at(16)), { 'Idempotency-Key': key() });
  assert.equal(noPreparation.status, 409);
  const afterBuffer = await call('POST', '/bookings', bookingBody('VEH-000006', at(14, 11), at(16)), { 'Idempotency-Key': key() });
  assert.equal(afterBuffer.status, 201);
  assert.equal(Date.parse(first.body.availableAgainAt) - Date.parse(first.body.returnDateTime), 2 * 3600 * 1000);

  const list = await call('GET', '/bookings?vehicleId=VEH-000006&status=CONFIRMED');
  assert.ok(list.body.some((b) => b.bookingId === first.body.bookingId));
});

test('vehicle in maintenance is refused (Fleet Service says not available)', async () => {
  const res = await call('POST', '/bookings', bookingBody('VEH-000009', at(20), at(22)), { 'Idempotency-Key': key() });
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'VEHICLE_UNAVAILABLE');
});

test('Fleet Service down gives 503', async () => {
  fleetUp = false;
  const res = await call('POST', '/bookings', bookingBody('VEH-000007', at(20), at(22)), { 'Idempotency-Key': key() });
  fleetUp = true;
  assert.equal(res.status, 503);
  assert.equal(res.body.code, 'FLEET_SERVICE_UNAVAILABLE');
});

test('Fleet answer without a body (202 from an ESB) gives 503, not 500', async () => {
  fleetEmpty = true;
  const res = await call('POST', '/bookings', bookingBody('VEH-000007', at(24), at(26)), { 'Idempotency-Key': key() });
  fleetEmpty = false;
  assert.equal(res.status, 503);
  assert.equal(res.body.code, 'FLEET_SERVICE_UNAVAILABLE');
});

test('cancelling a booking frees the slot', async () => {
  const first = await call('POST', '/bookings', bookingBody('VEH-000008', at(5), at(8)), { 'Idempotency-Key': key() });
  const cancelled = await call('POST', `/bookings/${first.body.bookingId}/cancel`, undefined, { 'Idempotency-Key': key() });
  assert.equal(cancelled.body.status, 'CANCELLED');
  const rebooked = await call('POST', '/bookings', bookingBody('VEH-000008', at(5), at(8)), { 'Idempotency-Key': key() });
  assert.equal(rebooked.status, 201);
});

test('request errors: 400 without Idempotency-Key, 422 on invalid data, 404 on unknown booking', async () => {
  const noKey = await call('POST', '/bookings', bookingBody('VEH-000004', at(1), at(2)));
  assert.equal(noKey.status, 400);
  assert.equal(noKey.body.code, 'IDEMPOTENCY_KEY_REQUIRED');

  const invalid = await call('POST', '/bookings',
    { customerId: 'client-1', vehicleId: 'VEH-000004', channel: 'FAX' }, { 'Idempotency-Key': key() });
  assert.equal(invalid.status, 422);
  assert.ok(invalid.body.errors.some((e) => e.field === 'customerId'));
  assert.ok(invalid.body.errors.some((e) => e.field === 'channel'));

  const desk = await call('POST', '/bookings', bookingBody('VEH-000004', at(1), at(2), { channel: 'AGENCY' }),
    { 'Idempotency-Key': key() });
  assert.equal(desk.status, 422);
  assert.equal(desk.body.code, 'EMPLOYEE_REQUIRED');

  const missing = await call('GET', '/bookings/BKG-999999');
  assert.equal(missing.status, 404);
  assert.equal(missing.body.code, 'BOOKING_NOT_FOUND');

  const k = key();
  await call('POST', '/bookings', bookingBody('VEH-000004', at(3), at(4)), { 'Idempotency-Key': k });
  const reused = await call('POST', '/bookings', bookingBody('VEH-000004', at(5), at(6)), { 'Idempotency-Key': k });
  assert.equal(reused.status, 409);
  assert.equal(reused.body.code, 'IDEMPOTENCY_KEY_REUSED');
});
