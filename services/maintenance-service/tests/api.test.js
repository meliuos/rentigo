// Integration tests against a real maintenance_db (DATABASE_URL), created by infra/db/init.
// Run: DATABASE_URL=postgres://postgres:postgres@localhost:5432/maintenance_db npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

let server;
let base;

// Random vehicle ids keep each run independent from the OPEN orders left by previous runs
const vehicle = () => `VEH-${String(100000 + Math.floor(Math.random() * 899999))}`;
const key = () => `test-${Math.random().toString(36).slice(2)}`;

before(() => {
  const app = require('../src/app');
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.close();
  await require('../src/db').pool.end();
});

async function call(method, path, body, headers = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Correlation-Id': 'test-corr', ...headers },
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  return { status: res.status, headers: res.headers, body: await res.json() };
}

const newOrder = (extra = {}) => ({
  vehicleId: vehicle(), type: 'RETURN_DAMAGE', description: 'Dented front-left door.',
  agencyId: 'AGY-001', openedByEmployeeId: 'EMP-000001', contractId: 'CTR-000001',
  processInstanceId: 'pi-test', ...extra,
});
const open = (body, k = key()) => call('POST', '/maintenance-orders', body, { 'Idempotency-Key': k });
const close = (id, extra = {}) => call('PUT', `/maintenance-orders/${id}`, {
  status: 'CLOSED', report: 'Door panel replaced. Check passed.', cost: { amount: 650, currency: 'TND' },
  mechanicEmployeeId: 'EMP-000007', ...extra,
});

test('opens an order: 201, MNT id, OPEN, Location, correlation id echoed', async () => {
  const body = newOrder();
  const res = await open(body);
  assert.equal(res.status, 201);
  assert.match(res.body.orderId, /^MNT-\d{6}$/);
  assert.equal(res.headers.get('location'), `/maintenance-orders/${res.body.orderId}`);
  assert.equal(res.headers.get('x-correlation-id'), 'test-corr');
  assert.equal(res.body.status, 'OPEN');
  assert.equal(res.body.vehicleId, body.vehicleId);
  assert.equal(res.body.contractId, 'CTR-000001');
  assert.equal(res.body.processInstanceId, 'pi-test');
  assert.equal(res.body.closedAt, null);
  assert.equal(res.body.cost, null);
  assert.ok(!Number.isNaN(Date.parse(res.body.openedAt)));
});

test('second OPEN order for the same vehicle: 409 OPEN_ORDER_EXISTS', async () => {
  const body = newOrder();
  assert.equal((await open(body)).status, 201);
  const res = await open({ ...body, type: 'SCHEDULED_SERVICE', description: 'Other' });
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'OPEN_ORDER_EXISTS');
  assert.equal(res.body.constraint, 'mnt_one_open_order_per_vehicle');
  assert.match(res.headers.get('content-type'), /application\/problem\+json/);
});

test('concurrent opens for one vehicle: exactly one 201, the others 409', async () => {
  const v = vehicle();
  const results = await Promise.all([1, 2, 3, 4].map(() => open(newOrder({ vehicleId: v }))));
  const statuses = results.map((r) => r.status).sort();
  assert.deepEqual(statuses, [201, 409, 409, 409]);
});

test('retry with the same Idempotency-Key returns the same order, no second one', async () => {
  const body = newOrder();
  const k = key();
  const first = await open(body, k);
  const second = await open(body, k);
  assert.equal(second.status, 201);
  assert.equal(second.headers.get('idempotent-replayed'), 'true');
  assert.equal(second.body.orderId, first.body.orderId);
});

test('same Idempotency-Key with another body: 409 IDEMPOTENCY_KEY_REUSED', async () => {
  const k = key();
  await open(newOrder(), k);
  const res = await open(newOrder(), k);
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'IDEMPOTENCY_KEY_REUSED');
});

test('POST without Idempotency-Key: 400 IDEMPOTENCY_KEY_REQUIRED', async () => {
  const res = await call('POST', '/maintenance-orders', newOrder());
  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'IDEMPOTENCY_KEY_REQUIRED');
});

test('invalid body: 422 VALIDATION_ERROR with the fields', async () => {
  const res = await open({ vehicleId: 'CAR-1', type: 'WASH', agencyId: 'AGY-1' });
  assert.equal(res.status, 422);
  assert.equal(res.body.code, 'VALIDATION_ERROR');
  const fields = res.body.errors.map((e) => e.field).sort();
  assert.deepEqual(fields, ['agencyId', 'description', 'type', 'vehicleId']);
});

test('RETURN_DAMAGE without contractId: 422 on contractId', async () => {
  const res = await open(newOrder({ contractId: undefined }));
  assert.equal(res.status, 422);
  assert.deepEqual(res.body.errors.map((e) => e.field), ['contractId']);
});

test('SCHEDULED_SERVICE and POST_ACCIDENT need no contract', async () => {
  for (const type of ['SCHEDULED_SERVICE', 'POST_ACCIDENT']) {
    const res = await open(newOrder({ type, contractId: undefined }));
    assert.equal(res.status, 201, type);
    assert.equal(res.body.contractId, null);
  }
});

test('malformed JSON: 400 MALFORMED_JSON', async () => {
  const res = await call('POST', '/maintenance-orders', '{"vehicleId":', { 'Idempotency-Key': key() });
  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'MALFORMED_JSON');
});

test('GET an order; unknown or badly formed id: 404', async () => {
  const created = await open(newOrder());
  const res = await call('GET', `/maintenance-orders/${created.body.orderId}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, created.body);
  assert.equal((await call('GET', '/maintenance-orders/MNT-999999')).body.code, 'MAINTENANCE_ORDER_NOT_FOUND');
  assert.equal((await call('GET', '/maintenance-orders/nope')).status, 404);
});

test('closes an order: 200 CLOSED with report, cost and mechanic', async () => {
  const created = await open(newOrder());
  const res = await close(created.body.orderId);
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'CLOSED');
  assert.deepEqual(res.body.cost, { amount: 650, currency: 'TND' });
  assert.equal(res.body.report, 'Door panel replaced. Check passed.');
  assert.equal(res.body.mechanicEmployeeId, 'EMP-000007');
  assert.ok(Date.parse(res.body.closedAt) >= Date.parse(res.body.openedAt));
});

test('same close sent again: 200, order unchanged (idempotent PUT)', async () => {
  const created = await open(newOrder());
  const first = await close(created.body.orderId);
  const second = await close(created.body.orderId);
  assert.equal(second.status, 200);
  assert.deepEqual(second.body, first.body);
});

test('close again with other values: 409 ORDER_NOT_OPEN', async () => {
  const created = await open(newOrder());
  await close(created.body.orderId);
  const res = await close(created.body.orderId, { cost: { amount: 700, currency: 'TND' } });
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'ORDER_NOT_OPEN');
});

test('after closing, the vehicle can get a new OPEN order', async () => {
  const body = newOrder();
  const created = await open(body);
  await close(created.body.orderId);
  const res = await open({ ...body, type: 'SCHEDULED_SERVICE' });
  assert.equal(res.status, 201);
});

test('invalid close body: 422; unknown order: 404', async () => {
  const created = await open(newOrder());
  const bad = await call('PUT', `/maintenance-orders/${created.body.orderId}`,
    { status: 'OPEN', cost: { amount: -1, currency: 'EUR' } });
  assert.equal(bad.status, 422);
  const fields = bad.body.errors.map((e) => e.field).sort();
  assert.deepEqual(fields, ['cost.amount', 'cost.currency', 'report', 'status']);
  const missing = await close('MNT-999999');
  assert.equal(missing.status, 404);
  assert.equal(missing.body.code, 'MAINTENANCE_ORDER_NOT_FOUND');
});

test('seed data: the closed scheduled service of VEH-000010 reads back in canonical form', async () => {
  const res = await call('GET', '/maintenance-orders/MNT-000001');
  assert.equal(res.status, 200);
  assert.equal(res.body.vehicleId, 'VEH-000010');
  assert.deepEqual(res.body.cost, { amount: 320, currency: 'TND' });
  assert.equal(res.body.closedAt, '2026-11-02T15:30:00.000Z');
});

test('health and unknown route', async () => {
  assert.equal((await call('GET', '/health')).body.status, 'UP');
  const res = await call('GET', '/nothing');
  assert.equal(res.status, 404);
  assert.equal(res.body.code, 'ROUTE_NOT_FOUND');
});
