const express = require('express');
const { pool } = require('../db');
const { Problem } = require('../problem');
const { idempotent } = require('../idempotency');
const { assertVehicleAvailable } = require('../fleetClient');
const { toBooking, toContract } = require('../mappers');
const { Checker, ID, CHANNELS, RENTAL_TYPES, BOOKING_STATUSES } = require('../validation');

const router = express.Router();

// GET /bookings?vehicleId=&status=&customerId=  (used by the maintenance process to find affected bookings)
router.get('/', async (req, res) => {
  const filters = [];
  const values = [];
  const add = (column, value) => { values.push(value); filters.push(`${column} = $${values.length}`); };

  if (req.query.vehicleId) add('vehicle_id', req.query.vehicleId);
  if (req.query.customerId) add('customer_id', req.query.customerId);
  if (req.query.status) {
    if (!BOOKING_STATUSES.includes(req.query.status)) {
      throw new Problem(422, 'VALIDATION_ERROR', 'Invalid status', `status must be one of ${BOOKING_STATUSES.join(', ')}`);
    }
    add('status', req.query.status);
  }
  const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
  const { rows } = await pool.query(`SELECT * FROM booking ${where} ORDER BY pickup_date_time LIMIT 200`, values);
  res.json(rows.map(toBooking));
});

router.get('/:bookingId', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM booking WHERE booking_id = $1', [req.params.bookingId]);
  if (rows.length === 0) throw notFound(req.params.bookingId);
  res.json(toBooking(rows[0]));
});

// POST /bookings: reserves the slot atomically; 409 VEHICLE_UNAVAILABLE otherwise (B.3 rule 1)
router.post('/', async (req, res) => {
  const body = req.body ?? {};
  const check = new Checker();
  check.pattern(body, 'customerId', ID.customer);
  check.pattern(body, 'vehicleId', ID.vehicle);
  check.pattern(body, 'tariffId', ID.tariff, true);
  check.oneOf(body, 'channel', CHANNELS);
  check.pattern(body, 'pickupAgencyId', ID.agency);
  check.pattern(body, 'returnAgencyId', ID.agency);
  check.dateTime(body, 'pickupDateTime');
  check.dateTime(body, 'returnDateTime');
  check.oneOf(body, 'rentalType', RENTAL_TYPES, true);
  check.boolean(body, 'withDriver', true);
  if (body.channel === 'PARTNER_API') check.text(body, 'partnerReference');
  check.done();

  if (Date.parse(body.returnDateTime) <= Date.parse(body.pickupDateTime)) {
    throw new Problem(422, 'INVALID_PERIOD', 'Invalid period', 'returnDateTime must be after pickupDateTime.');
  }
  const agencyId = req.agencyId || body.pickupAgencyId;
  if (['AGENCY', 'AIRPORT'].includes(body.channel) && !req.employeeId) {
    throw new Problem(422, 'EMPLOYEE_REQUIRED', 'Employee required',
      'A booking taken at an agency or airport desk needs the X-Employee-Id header (traceability).');
  }

  await idempotent(req, res, async (client) => {
    await assertVehicleAvailable(body.vehicleId, body.pickupDateTime, body.returnDateTime, req.traceHeaders);

    const { rows } = await client.query(
      `INSERT INTO booking (customer_id, vehicle_id, tariff_id, pickup_agency_id, return_agency_id, channel,
                            partner_reference, pickup_date_time, return_date_time, rental_type, with_driver,
                            estimated_price, agency_id, created_by_employee_id, correlation_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       RETURNING *`,
      [body.customerId, body.vehicleId, body.tariffId ?? null, body.pickupAgencyId, body.returnAgencyId, body.channel,
        body.channel === 'PARTNER_API' ? body.partnerReference : null, body.pickupDateTime, body.returnDateTime,
        body.rentalType ?? 'SHORT_TERM', body.withDriver ?? false, body.estimatedPrice?.amount ?? null,
        agencyId, req.employeeId ?? null, req.correlationId]);

    const booking = toBooking(rows[0]);
    return { status: 201, body: booking, location: `/bookings/${booking.bookingId}` };
  });
});

// POST /bookings/{id}/cancel: cancellation message or no-show timer of B.3 step 6 frees the slot
router.post('/:bookingId/cancel', async (req, res) => {
  await idempotent(req, res, async (client) => {
    const booking = await lockBooking(client, req.params.bookingId);
    if (booking.status !== 'CONFIRMED') {
      throw new Problem(409, 'BOOKING_NOT_CONFIRMED', 'Booking cannot be cancelled',
        `Booking ${booking.booking_id} is ${booking.status}; only a CONFIRMED booking can be cancelled.`);
    }
    const { rows } = await client.query(
      `UPDATE booking SET status = 'CANCELLED', updated_at = now() WHERE booking_id = $1 RETURNING *`,
      [booking.booking_id]);
    return { status: 200, body: toBooking(rows[0]) };
  });
});

// POST /bookings/{id}/contract: pick-up (B.3 step 8) - Contract ACTIVE, Booking CONVERTED, in one transaction
router.post('/:bookingId/contract', async (req, res) => {
  const body = req.body ?? {};
  const signedBy = body.signedByEmployeeId ?? req.employeeId;
  const check = new Checker();
  check.nonNegativeInteger(body, 'startMileage');
  check.text(body, 'pickupInspection');
  check.dateTime(body, 'actualPickupDateTime', true);
  check.pattern(body, 'driverEmployeeId', ID.employee, true);
  check.pattern({ signedByEmployeeId: signedBy }, 'signedByEmployeeId', ID.employee);
  check.done();

  await idempotent(req, res, async (client) => {
    const booking = await lockBooking(client, req.params.bookingId);
    if (booking.status === 'CONVERTED') {
      throw new Problem(409, 'CONTRACT_ALREADY_EXISTS', 'Contract already exists',
        `Booking ${booking.booking_id} already has a contract.`);
    }
    if (booking.status !== 'CONFIRMED') {
      throw new Problem(409, 'BOOKING_NOT_CONFIRMED', 'Booking not confirmed',
        `Booking ${booking.booking_id} is ${booking.status}; a contract needs a CONFIRMED booking.`);
    }
    if (booking.with_driver && !body.driverEmployeeId) {
      throw new Problem(422, 'DRIVER_REQUIRED', 'Driver required',
        'The booking is with driver: driverEmployeeId is required.');
    }

    const { rows } = await client.query(
      `INSERT INTO contract (booking_id, signed_by_employee_id, driver_employee_id, actual_pickup_date_time,
                             start_mileage, pickup_inspection)
       VALUES ($1, $2, $3, COALESCE($4::timestamptz, now()), $5, $6)
       RETURNING *`,
      [booking.booking_id, signedBy, body.driverEmployeeId ?? null, body.actualPickupDateTime ?? null,
        body.startMileage, body.pickupInspection]);
    await client.query(
      `UPDATE booking SET status = 'CONVERTED', updated_at = now() WHERE booking_id = $1`, [booking.booking_id]);

    const contract = toContract({ ...rows[0], customer_id: booking.customer_id, vehicle_id: booking.vehicle_id });
    return { status: 201, body: contract, location: `/contracts/${contract.contractId}` };
  });
});

async function lockBooking(client, bookingId) {
  const { rows } = await client.query('SELECT * FROM booking WHERE booking_id = $1 FOR UPDATE', [bookingId]);
  if (rows.length === 0) throw notFound(bookingId);
  return rows[0];
}

function notFound(bookingId) {
  return new Problem(404, 'BOOKING_NOT_FOUND', 'Booking not found', `No booking with id ${bookingId}.`);
}

module.exports = router;
