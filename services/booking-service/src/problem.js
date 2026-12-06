// Errors in the RFC 7807 format required by C.4, with a business code
class Problem extends Error {
  constructor(status, code, title, detail, extra = {}) {
    super(detail || title);
    this.status = status;
    this.code = code;
    this.title = title;
    this.detail = detail;
    this.extra = extra;
  }
}

function sendProblem(req, res, problem) {
  res
    .status(problem.status)
    .type('application/problem+json')
    .json({
      type: `https://rentigo.tn/problems/${problem.code.toLowerCase().replace(/_/g, '-')}`,
      title: problem.title,
      status: problem.status,
      detail: problem.detail,
      code: problem.code,
      instance: req.originalUrl,
      correlationId: req.correlationId,
      ...problem.extra,
    });
}

// Maps PostgreSQL errors to business problems: the database is the last line of defence
function fromDatabaseError(err) {
  switch (err.code) {
    case '23P01':
      return new Problem(409, 'VEHICLE_UNAVAILABLE', 'Vehicle unavailable',
        'The vehicle already has an active booking that overlaps this period, including the 2 h preparation after each return.',
        { constraint: err.constraint });
    case '23505':
      return new Problem(409, 'DUPLICATE', 'Duplicate value',
        `A record with the same unique value already exists (${err.constraint}).`, { constraint: err.constraint });
    case '23514':
    case '23502':
      return new Problem(422, 'BUSINESS_RULE_VIOLATION', 'Business rule violated',
        `The data breaks the integrity rule ${err.constraint || err.column}.`, { constraint: err.constraint || err.column });
    case '22007':
    case '22008':
    case '22P02':
      return new Problem(422, 'VALIDATION_ERROR', 'Invalid value', err.message);
    default:
      return null;
  }
}

module.exports = { Problem, sendProblem, fromDatabaseError };
