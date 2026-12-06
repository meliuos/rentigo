// Integration tests against a real customer_db (DATABASE_URL), created by infra/db/init.
// Run: DATABASE_URL=postgres://postgres:postgres@localhost:5432/customer_db npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

let server;
let base;

// Random identity documents keep each run independent from the data left by previous runs
const cin = () => String(Math.floor(10000000 + Math.random() * 89999999));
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
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, headers: res.headers, body: await res.json() };
}

const person = (extra = {}) => ({
  firstName: 'Ahmed', lastName: 'Ben Salah', phone: '+21620123456',
  idDocumentType: 'CIN', idDocumentNumber: cin(),
  drivingLicenseNumber: 'TN-DL-551203', licenseExpiry: '2030-05-31', nationality: 'TN', ...extra,
});
const create = (body, k = key()) => call('POST', '/customers', body, { 'Idempotency-Key': k });

test('creates an individual customer: 201, CUS id, Location, canonical fields', async () => {
  const body = person();
  const res = await create(body);
  assert.equal(res.status, 201);
  assert.match(res.body.customerId, /^CUS-\d{6}$/);
  assert.equal(res.headers.get('location'), `/customers/${res.body.customerId}`);
  assert.equal(res.headers.get('x-correlation-id'), 'test-corr');
  assert.equal(res.body.type, 'INDIVIDUAL');
  assert.equal(res.body.idDocumentNumber, body.idDocumentNumber);
  assert.equal(res.body.licenseExpiry, '2030-05-31');
  assert.equal(res.body.companyName, null);
});

test('creates a company customer with a tax id', async () => {
  const res = await create({
    type: 'COMPANY', companyName: 'Cap Bon Logistics', phone: '+21672000111',
    idDocumentType: 'TAX_ID', idDocumentNumber: `${cin()}ABM000`,
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.type, 'COMPANY');
  assert.equal(res.body.firstName, null);
});

test('one customer per identity document: second creation returns the existing one with 200', async () => {
  const body = person();
  const first = await create(body);
  const second = await create({ ...body, firstName: 'Other' });
  assert.equal(second.status, 200);
  assert.equal(second.body.customerId, first.body.customerId);
  assert.equal(second.body.firstName, 'Ahmed');
});

test('only one customer is created under concurrent requests', async () => {
  const body = person();
  const results = await Promise.all(Array.from({ length: 6 }, () => create(body)));
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.equal(results.filter((r) => r.status === 200).length, 5);
  assert.equal(new Set(results.map((r) => r.body.customerId)).size, 1);
});

test('same number with another document type is another customer', async () => {
  const number = cin();
  const a = await create(person({ idDocumentNumber: number }));
  const b = await create(person({ idDocumentType: 'PASSPORT', idDocumentNumber: number }));
  assert.equal(b.status, 201);
  assert.notEqual(a.body.customerId, b.body.customerId);
});

test('Idempotency-Key: same key and body replays, another body is refused', async () => {
  const k = key();
  const body = person();
  const first = await create(body, k);
  const replay = await create(body, k);
  assert.equal(replay.status, 201);
  assert.equal(replay.headers.get('idempotent-replayed'), 'true');
  assert.deepEqual(replay.body, first.body);

  const other = await create(person(), k);
  assert.equal(other.status, 409);
  assert.equal(other.body.code, 'IDEMPOTENCY_KEY_REUSED');
});

test('POST without Idempotency-Key is refused with 400', async () => {
  const res = await call('POST', '/customers', person());
  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'IDEMPOTENCY_KEY_REQUIRED');
});

test('validation: 422 VALIDATION_ERROR lists every bad field', async () => {
  const res = await create({ idDocumentType: 'CIN', idDocumentNumber: '123', email: 'nope',
    drivingLicenseNumber: 'X' });
  assert.equal(res.status, 422);
  assert.equal(res.headers.get('content-type'), 'application/problem+json; charset=utf-8');
  assert.equal(res.body.code, 'VALIDATION_ERROR');
  const fields = res.body.errors.map((e) => e.field).sort();
  assert.deepEqual(fields, ['email', 'firstName', 'idDocumentNumber', 'lastName', 'licenseExpiry', 'phone']);
});

test('a company needs companyName', async () => {
  const res = await create({ type: 'COMPANY', phone: '+21672000111', idDocumentType: 'TAX_ID', idDocumentNumber: 'X1' });
  assert.equal(res.status, 422);
  assert.deepEqual(res.body.errors.map((e) => e.field), ['companyName']);
});

test('an email already used by another customer gives 409 EMAIL_ALREADY_USED', async () => {
  const email = `${key()}@example.tn`;
  await create(person({ email }));
  const res = await create(person({ email: email.toUpperCase() }));
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'EMAIL_ALREADY_USED');
});

test('GET /customers?idDocument= finds the customer, or returns []', async () => {
  const created = await create(person());
  const found = await call('GET', `/customers?idDocument=${created.body.idDocumentNumber}`);
  assert.equal(found.status, 200);
  assert.deepEqual(found.body, [created.body]);

  const none = await call('GET', '/customers?idDocument=00000000');
  assert.deepEqual(none.body, []);
});

test('GET /customers filters by idDocumentType and requires idDocument', async () => {
  const number = cin();
  await create(person({ idDocumentNumber: number }));
  await create(person({ idDocumentType: 'PASSPORT', idDocumentNumber: number }));
  const passports = await call('GET', `/customers?idDocument=${number}&idDocumentType=PASSPORT`);
  assert.equal(passports.body.length, 1);
  assert.equal(passports.body[0].idDocumentType, 'PASSPORT');

  const missing = await call('GET', '/customers');
  assert.equal(missing.status, 422);
  const badType = await call('GET', `/customers?idDocument=${number}&idDocumentType=DRIVER`);
  assert.equal(badType.status, 422);
});

test('GET /customers/{id}: 200, or 404 CUSTOMER_NOT_FOUND', async () => {
  const created = await create(person());
  const found = await call('GET', `/customers/${created.body.customerId}`);
  assert.equal(found.status, 200);
  assert.deepEqual(found.body, created.body);

  const unknown = await call('GET', '/customers/CUS-999999');
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.code, 'CUSTOMER_NOT_FOUND');
  assert.equal(unknown.body.correlationId, 'test-corr');
});

test('seed data of 01_customer_db.sql is readable', async () => {
  const res = await call('GET', '/customers/CUS-000001');
  assert.equal(res.status, 200);
  assert.equal(res.body.lastName, 'Ben Salah');
});

test('unknown route gives 404 ROUTE_NOT_FOUND', async () => {
  const res = await call('GET', '/vehicles');
  assert.equal(res.status, 404);
  assert.equal(res.body.code, 'ROUTE_NOT_FOUND');
});
