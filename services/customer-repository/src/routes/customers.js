const express = require('express');
const { pool } = require('../db');
const { Problem } = require('../problem');
const { idempotent } = require('../idempotency');
const { toCustomer } = require('../mappers');
const { ID, ID_DOCUMENT_TYPES, checkNewCustomer } = require('../validation');

const router = express.Router();

// GET /customers?idDocument=&idDocumentType=  (B.3 step 2: identify the customer)
// Returns [] when the customer is unknown, so the BPMN gateway "client connu ?" tests the size.
router.get('/', async (req, res) => {
  const { idDocument, idDocumentType } = req.query;
  if (!idDocument) {
    throw new Problem(422, 'VALIDATION_ERROR', 'Invalid request', 'idDocument is required.',
      { errors: [{ field: 'idDocument', message: 'is required' }] });
  }
  if (idDocumentType && !ID_DOCUMENT_TYPES.includes(idDocumentType)) {
    throw new Problem(422, 'VALIDATION_ERROR', 'Invalid request',
      `idDocumentType must be one of ${ID_DOCUMENT_TYPES.join(', ')}.`,
      { errors: [{ field: 'idDocumentType', message: `must be one of ${ID_DOCUMENT_TYPES.join(', ')}` }] });
  }
  const { rows } = await pool.query(
    `SELECT * FROM customer
     WHERE id_document_number = $1 AND ($2::text IS NULL OR id_document_type = $2)
     ORDER BY customer_id`,
    [idDocument, idDocumentType ?? null]);
  res.json(rows.map(toCustomer));
});

router.get('/:customerId', async (req, res) => {
  if (!ID.customer.test(req.params.customerId)) throw notFound(req.params.customerId);
  const { rows } = await pool.query('SELECT * FROM customer WHERE customer_id = $1', [req.params.customerId]);
  if (rows.length === 0) throw notFound(req.params.customerId);
  res.json(toCustomer(rows[0]));
});

// POST /customers (B.3 step 3b): one customer record per identity document (C.1 rule).
// 201 when created; 200 with the existing customer when the document is already known.
router.post('/', async (req, res) => {
  const body = req.body ?? {};
  const type = checkNewCustomer(body);

  await idempotent(req, res, async (client) => {
    const { rows: inserted } = await client.query(
      `INSERT INTO customer (type, first_name, last_name, company_name, email, phone, id_document_type,
                             id_document_number, driving_license_number, license_expiry, address, nationality)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT ON CONSTRAINT customer_id_doc_unique DO NOTHING
       RETURNING *`,
      [type, type === 'INDIVIDUAL' ? body.firstName : null, type === 'INDIVIDUAL' ? body.lastName : null,
        type === 'COMPANY' ? body.companyName : null, body.email || null, body.phone, body.idDocumentType,
        body.idDocumentNumber, body.drivingLicenseNumber || null, body.licenseExpiry || null,
        body.address || null, body.nationality || null]);

    if (inserted.length > 0) {
      const customer = toCustomer(inserted[0]);
      return { status: 201, body: customer, location: `/customers/${customer.customerId}` };
    }
    const { rows: existing } = await client.query(
      'SELECT * FROM customer WHERE id_document_type = $1 AND id_document_number = $2',
      [body.idDocumentType, body.idDocumentNumber]);
    const customer = toCustomer(existing[0]);
    return { status: 200, body: customer, location: `/customers/${customer.customerId}` };
  });
});

function notFound(customerId) {
  return new Problem(404, 'CUSTOMER_NOT_FOUND', 'Customer not found', `No customer with id ${customerId}.`);
}

module.exports = router;
