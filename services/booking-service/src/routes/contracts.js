const express = require('express');
const { pool } = require('../db');
const { Problem } = require('../problem');
const { idempotent } = require('../idempotency');
const { toContract } = require('../mappers');
const { Checker } = require('../validation');

const router = express.Router();

const SELECT_CONTRACT = `
  SELECT c.*, b.customer_id, b.vehicle_id
  FROM contract c JOIN booking b ON b.booking_id = c.booking_id
  WHERE c.contract_id = $1`;

router.get('/:contractId', async (req, res) => {
  const { rows } = await pool.query(SELECT_CONTRACT, [req.params.contractId]);
  if (rows.length === 0) throw notFound(req.params.contractId);
  res.json(toContract(rows[0]));
});

// POST /contracts/{id}/return: return (B.3 step 11) - Contract CLOSED; "damage" drives the maintenance gateway
router.post('/:contractId/return', async (req, res) => {
  const body = req.body ?? {};
  const check = new Checker();
  check.nonNegativeInteger(body, 'endMileage');
  check.text(body, 'returnInspection');
  check.boolean(body, 'damage');
  check.dateTime(body, 'actualReturnDateTime', true);
  check.done();

  await idempotent(req, res, async (client) => {
    const { rows: found } = await client.query(
      'SELECT * FROM contract WHERE contract_id = $1 FOR UPDATE', [req.params.contractId]);
    if (found.length === 0) throw notFound(req.params.contractId);
    const contract = found[0];
    if (contract.status !== 'ACTIVE') {
      throw new Problem(409, 'CONTRACT_NOT_ACTIVE', 'Contract not active',
        `Contract ${contract.contract_id} is ${contract.status}; only an ACTIVE contract can be returned.`);
    }
    if (body.endMileage < contract.start_mileage) {
      throw new Problem(422, 'INVALID_MILEAGE', 'Invalid mileage',
        `endMileage (${body.endMileage}) is below startMileage (${contract.start_mileage}).`);
    }

    await client.query(
      `UPDATE contract
       SET actual_return_date_time = COALESCE($2::timestamptz, now()), end_mileage = $3,
           return_inspection = $4, damage = $5, status = 'CLOSED', updated_at = now()
       WHERE contract_id = $1`,
      [contract.contract_id, body.actualReturnDateTime ?? null, body.endMileage, body.returnInspection, body.damage]);
    const { rows } = await client.query(SELECT_CONTRACT, [contract.contract_id]);
    return { status: 200, body: toContract(rows[0]) };
  });
});

function notFound(contractId) {
  return new Problem(404, 'CONTRACT_NOT_FOUND', 'Contract not found', `No contract with id ${contractId}.`);
}

module.exports = router;
