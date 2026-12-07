const { Problem } = require('./problem');

// Same rules as the CHECK constraints of maintenance_db, so most errors are caught before the database
const ID = {
  order: /^MNT-[0-9]{6}$/,
  vehicle: /^VEH-[0-9]{6}$/,
  agency: /^AGY-[0-9]{3}$/,
  employee: /^EMP-[0-9]{6}$/,
  contract: /^CTR-[0-9]{6}$/,
};
const MAINTENANCE_TYPES = ['RETURN_DAMAGE', 'SCHEDULED_SERVICE', 'POST_ACCIDENT'];
const MAX_COST = 9999999.999; // NUMERIC(10,3)

class Checker {
  constructor() { this.errors = []; }

  error(field, message) { this.errors.push({ field, message }); }

  present(body, field) {
    return body[field] !== undefined && body[field] !== null && body[field] !== '';
  }

  required(body, field) {
    if (!this.present(body, field)) {
      this.error(field, 'is required');
      return false;
    }
    return true;
  }

  text(body, field, { optional = false, max = 255, regex } = {}) {
    if (optional && !this.present(body, field)) return;
    if (!this.required(body, field)) return;
    if (typeof body[field] !== 'string') return this.error(field, 'must be a string');
    if (body[field].length > max) return this.error(field, `must be at most ${max} characters`);
    if (regex && !regex.test(body[field])) this.error(field, `has an invalid format (${regex})`);
  }

  oneOf(body, field, values) {
    if (!this.required(body, field)) return;
    if (!values.includes(body[field])) this.error(field, `must be one of ${values.join(', ')}`);
  }

  money(body, field) {
    if (!this.required(body, field)) return;
    const money = body[field];
    if (typeof money !== 'object' || Array.isArray(money)) return this.error(field, 'must be { amount, currency }');
    if (typeof money.amount !== 'number' || !Number.isFinite(money.amount) || money.amount < 0 || money.amount > MAX_COST) {
      this.error(`${field}.amount`, `must be a number between 0 and ${MAX_COST}`);
    }
    if (money.currency !== 'TND') this.error(`${field}.currency`, 'must be TND');
  }

  done() {
    if (this.errors.length > 0) {
      throw new Problem(422, 'VALIDATION_ERROR', 'Invalid request', 'Some fields are missing or invalid.',
        { errors: this.errors });
    }
  }
}

// POST /maintenance-orders (B.4 step 2)
function checkNewOrder(body) {
  const check = new Checker();
  check.text(body, 'vehicleId', { regex: ID.vehicle });
  check.oneOf(body, 'type', MAINTENANCE_TYPES);
  check.text(body, 'description', { max: 2000 });
  check.text(body, 'agencyId', { regex: ID.agency });
  check.text(body, 'openedByEmployeeId', { optional: true, regex: ID.employee });
  check.text(body, 'contractId', { optional: true, regex: ID.contract });
  check.text(body, 'processInstanceId', { optional: true, max: 64 });
  // Same rule as mnt_return_contract: a return damage comes from a rental contract
  if (body.type === 'RETURN_DAMAGE' && !check.present(body, 'contractId')) {
    check.error('contractId', 'is required when type is RETURN_DAMAGE');
  }
  check.done();
}

// PUT /maintenance-orders/{id} (B.4 step 9)
function checkClose(body) {
  const check = new Checker();
  check.oneOf(body, 'status', ['CLOSED']);
  check.text(body, 'report', { max: 4000 });
  check.money(body, 'cost');
  check.text(body, 'mechanicEmployeeId', { optional: true, regex: ID.employee });
  check.done();
}

module.exports = { Checker, ID, MAINTENANCE_TYPES, checkNewOrder, checkClose };
