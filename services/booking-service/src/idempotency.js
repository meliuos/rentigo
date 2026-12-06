const crypto = require('crypto');
const { pool, inTransaction } = require('./db');
const { Problem } = require('./problem');

// Every creating call carries an Idempotency-Key (C.4). A retry with the same key and body
// returns the stored answer; the same key with another body is refused.
async function idempotent(req, res, work) {
  const key = req.get('Idempotency-Key');
  if (!key) {
    throw new Problem(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Missing Idempotency-Key',
      'Every creating call needs an Idempotency-Key header (for example businessKey + BPMN element id).');
  }
  const route = `${req.method} ${req.baseUrl}${req.route.path}`;
  const hash = crypto.createHash('sha256')
    .update(`${route}|${req.originalUrl}|${JSON.stringify(req.body ?? {})}`)
    .digest('hex');

  const replayed = await replay(key, hash, res);
  if (replayed) return;

  let result;
  try {
    result = await inTransaction(async (client) => {
      const outcome = await work(client);
      await client.query(
        `INSERT INTO idempotency_key (idempotency_key, route, request_hash, response_status, response_body)
         VALUES ($1, $2, $3, $4, $5)`,
        [key, route, hash, outcome.status, outcome.body]);
      return outcome;
    });
  } catch (err) {
    // Two identical calls at the same time: the second one returns the first one's answer
    if (err.code === '23505' && err.constraint === 'idempotency_key_pkey' && await replay(key, hash, res)) return;
    throw err;
  }

  if (result.location) res.location(result.location);
  res.status(result.status).json(result.body);
}

async function replay(key, hash, res) {
  const { rows } = await pool.query(
    'SELECT request_hash, response_status, response_body FROM idempotency_key WHERE idempotency_key = $1', [key]);
  if (rows.length === 0) return false;
  if (rows[0].request_hash !== hash) {
    throw new Problem(409, 'IDEMPOTENCY_KEY_REUSED', 'Idempotency-Key already used',
      'This Idempotency-Key was already used for a different request.');
  }
  res.set('Idempotent-Replayed', 'true').status(rows[0].response_status).json(rows[0].response_body);
  return true;
}

module.exports = { idempotent };
