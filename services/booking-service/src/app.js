const crypto = require('crypto');
const express = require('express');
const { pool } = require('./db');
const { Problem, sendProblem, fromDatabaseError } = require('./problem');

const app = express();
app.use(express.json());

// Traceability headers (C.4): who, where, which request
app.use((req, res, next) => {
  req.correlationId = req.get('X-Correlation-Id') || crypto.randomUUID();
  req.agencyId = req.get('X-Agency-Id');
  req.employeeId = req.get('X-Employee-Id');
  req.traceHeaders = {
    'X-Correlation-Id': req.correlationId,
    ...(req.agencyId && { 'X-Agency-Id': req.agencyId }),
    ...(req.employeeId && { 'X-Employee-Id': req.employeeId }),
  };
  res.set('X-Correlation-Id', req.correlationId);
  res.on('finish', () => {
    console.log(JSON.stringify({
      at: new Date().toISOString(), correlationId: req.correlationId, agencyId: req.agencyId,
      employeeId: req.employeeId, method: req.method, path: req.originalUrl, status: res.statusCode,
    }));
  });
  next();
});

app.get('/health', async (req, res) => {
  await pool.query('SELECT 1');
  res.json({ status: 'UP', database: 'booking_db' });
});

app.use('/bookings', require('./routes/bookings'));
app.use('/contracts', require('./routes/contracts'));

app.use((req, res) => {
  sendProblem(req, res, new Problem(404, 'ROUTE_NOT_FOUND', 'Route not found', `${req.method} ${req.path} does not exist.`));
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return sendProblem(req, res, new Problem(400, 'MALFORMED_JSON', 'Malformed JSON', 'The request body is not valid JSON.'));
  }
  const problem = err instanceof Problem ? err : fromDatabaseError(err);
  if (problem) return sendProblem(req, res, problem);
  console.error(err);
  return sendProblem(req, res, new Problem(500, 'INTERNAL_ERROR', 'Internal error', 'Unexpected error.'));
});

module.exports = app;
