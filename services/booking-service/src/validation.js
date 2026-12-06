const { Problem } = require('./problem');

const ID = {
  customer: /^CUS-[0-9]{6}$/,
  vehicle: /^VEH-[0-9]{6}$/,
  tariff: /^TAR-[0-9]{6}$/,
  agency: /^AGY-[0-9]{3}$/,
  employee: /^EMP-[0-9]{6}$/,
};
const CHANNELS = ['AGENCY', 'AIRPORT', 'WEBSITE', 'PARTNER_API'];
const RENTAL_TYPES = ['SHORT_TERM', 'LONG_TERM'];
const BOOKING_STATUSES = ['CONFIRMED', 'CANCELLED', 'CONVERTED'];
// ISO 8601 with an explicit time zone, as required by the canonical conventions
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

class Checker {
  constructor() { this.errors = []; }

  required(body, field) {
    if (body[field] === undefined || body[field] === null || body[field] === '') {
      this.errors.push({ field, message: 'is required' });
      return false;
    }
    return true;
  }

  pattern(body, field, regex, optional = false) {
    if (optional && (body[field] === undefined || body[field] === null)) return;
    if (!this.required(body, field)) return;
    if (typeof body[field] !== 'string' || !regex.test(body[field])) {
      this.errors.push({ field, message: `has an invalid format (${regex})` });
    }
  }

  oneOf(body, field, values, optional = false) {
    if (optional && body[field] === undefined) return;
    if (!this.required(body, field)) return;
    if (!values.includes(body[field])) this.errors.push({ field, message: `must be one of ${values.join(', ')}` });
  }

  dateTime(body, field, optional = false) {
    if (optional && body[field] === undefined) return;
    if (!this.required(body, field)) return;
    if (typeof body[field] !== 'string' || !ISO_WITH_ZONE.test(body[field]) || Number.isNaN(Date.parse(body[field]))) {
      this.errors.push({ field, message: 'must be an ISO 8601 date-time with a time zone' });
    }
  }

  nonNegativeInteger(body, field) {
    if (!this.required(body, field)) return;
    if (!Number.isInteger(body[field]) || body[field] < 0) this.errors.push({ field, message: 'must be an integer >= 0' });
  }

  boolean(body, field, optional = false) {
    if (optional && body[field] === undefined) return;
    if (!this.required(body, field) && body[field] !== false) return;
    if (typeof body[field] !== 'boolean') this.errors.push({ field, message: 'must be true or false' });
  }

  text(body, field) {
    if (!this.required(body, field)) return;
    if (typeof body[field] !== 'string') this.errors.push({ field, message: 'must be a string' });
  }

  done() {
    if (this.errors.length > 0) {
      throw new Problem(422, 'VALIDATION_ERROR', 'Invalid request', 'Some fields are missing or invalid.',
        { errors: this.errors });
    }
  }
}

module.exports = { Checker, ID, CHANNELS, RENTAL_TYPES, BOOKING_STATUSES };
