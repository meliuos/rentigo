const { Problem } = require('./problem');

// Same rules as the CHECK constraints of customer_db, so most errors are caught before the database
const ID = { customer: /^CUS-[0-9]{6}$/ };
const CUSTOMER_TYPES = ['INDIVIDUAL', 'COMPANY'];
const ID_DOCUMENT_TYPES = ['CIN', 'PASSPORT', 'TAX_ID'];
const CIN = /^[0-9]{8}$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE = /^\+?[0-9 ]{8,20}$/;
const COUNTRY = /^[A-Z]{2}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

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

  date(body, field) {
    if (!this.present(body, field)) return;
    if (typeof body[field] !== 'string' || !DATE.test(body[field]) || Number.isNaN(Date.parse(body[field]))) {
      this.error(field, 'must be a date YYYY-MM-DD');
    }
  }

  done() {
    if (this.errors.length > 0) {
      throw new Problem(422, 'VALIDATION_ERROR', 'Invalid request', 'Some fields are missing or invalid.',
        { errors: this.errors });
    }
  }
}

function checkNewCustomer(body) {
  const check = new Checker();
  const type = body.type ?? 'INDIVIDUAL';
  check.oneOf({ type }, 'type', CUSTOMER_TYPES);
  if (type === 'COMPANY') {
    check.text(body, 'companyName', { max: 150 });
  } else {
    check.text(body, 'firstName', { max: 80 });
    check.text(body, 'lastName', { max: 80 });
  }
  check.oneOf(body, 'idDocumentType', ID_DOCUMENT_TYPES);
  check.text(body, 'idDocumentNumber', {
    max: 30, regex: body.idDocumentType === 'CIN' ? CIN : undefined,
  });
  check.text(body, 'phone', { max: 20, regex: PHONE });
  check.text(body, 'email', { optional: true, max: 254, regex: EMAIL });
  check.text(body, 'drivingLicenseNumber', { optional: true, max: 30 });
  check.date(body, 'licenseExpiry');
  if (check.present(body, 'drivingLicenseNumber') !== check.present(body, 'licenseExpiry')) {
    check.error('licenseExpiry', 'drivingLicenseNumber and licenseExpiry go together');
  }
  check.text(body, 'address', { optional: true, max: 255 });
  check.text(body, 'nationality', { optional: true, max: 2, regex: COUNTRY });
  check.done();
  return type;
}

module.exports = { Checker, ID, ID_DOCUMENT_TYPES, checkNewCustomer };
