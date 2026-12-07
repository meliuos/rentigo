const express = require('express');
const { pool, inTransaction } = require('../db');
const { Problem } = require('../problem');
const { idempotent } = require('../idempotency');
const { toMaintenanceOrder } = require('../mappers');
const { ID, checkNewOrder, checkClose } = require('../validation');

const router = express.Router();

// POST /maintenance-orders (B.4 step 2: open the order). One OPEN order per vehicle:
// the partial unique index mnt_one_open_order_per_vehicle refuses a second one, even under concurrent calls.
router.post('/', async (req, res) => {
  const body = req.body ?? {};
  checkNewOrder(body);

  try {
    await idempotent(req, res, async (client) => {
      const { rows } = await client.query(
        `INSERT INTO maintenance_order (vehicle_id, type, description, agency_id, opened_by_employee_id,
                                        contract_id, process_instance_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [body.vehicleId, body.type, body.description, body.agencyId,
          body.openedByEmployeeId || req.employeeId || null, body.contractId || null, body.processInstanceId || null]);
      const order = toMaintenanceOrder(rows[0]);
      return { status: 201, body: order, location: `/maintenance-orders/${order.orderId}` };
    });
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'mnt_one_open_order_per_vehicle') {
      throw new Problem(409, 'OPEN_ORDER_EXISTS', 'Open order exists',
        `Vehicle ${body.vehicleId} already has an open maintenance order.`, { constraint: err.constraint });
    }
    throw err;
  }
});

router.get('/:orderId', async (req, res) => {
  const { orderId } = req.params;
  if (!ID.order.test(orderId)) throw notFound(orderId);
  const { rows } = await pool.query('SELECT * FROM maintenance_order WHERE order_id = $1', [orderId]);
  if (rows.length === 0) throw notFound(orderId);
  res.json(toMaintenanceOrder(rows[0]));
});

// PUT /maintenance-orders/{id} (B.4 step 9: close the order after repair and check).
// Idempotent: the same close sent again (Camunda retry) answers 200 with the order unchanged.
router.put('/:orderId', async (req, res) => {
  const { orderId } = req.params;
  const body = req.body ?? {};
  if (!ID.order.test(orderId)) throw notFound(orderId);
  checkClose(body);
  const mechanic = body.mechanicEmployeeId || req.employeeId || null;

  const order = await inTransaction(async (client) => {
    const { rows } = await client.query('SELECT * FROM maintenance_order WHERE order_id = $1 FOR UPDATE', [orderId]);
    if (rows.length === 0) throw notFound(orderId);
    const current = rows[0];

    if (current.status === 'CLOSED' && sameClose(current, body)) return current;
    if (current.status !== 'OPEN') {
      throw new Problem(409, 'ORDER_NOT_OPEN', 'Order not open',
        `Maintenance order ${orderId} is ${current.status}${current.status === 'CLOSED' ? ' with other values' : ''}.`,
        { orderStatus: current.status });
    }

    const { rows: updated } = await client.query(
      `UPDATE maintenance_order
       SET status = 'CLOSED', closed_at = now(), report = $2, cost = $3, mechanic_employee_id = $4
       WHERE order_id = $1
       RETURNING *`,
      [orderId, body.report, body.cost.amount, mechanic]);
    return updated[0];
  });

  res.json(toMaintenanceOrder(order));
});

// NUMERIC(10,3): compare amounts in thousandths
const thousandths = (amount) => Math.round(Number(amount) * 1000);

function sameClose(row, body) {
  return row.report === body.report
    && thousandths(row.cost) === thousandths(body.cost.amount)
    && (!body.mechanicEmployeeId || body.mechanicEmployeeId === row.mechanic_employee_id);
}

function notFound(orderId) {
  return new Problem(404, 'MAINTENANCE_ORDER_NOT_FOUND', 'Maintenance order not found',
    `No maintenance order with id ${orderId}.`);
}

module.exports = router;
