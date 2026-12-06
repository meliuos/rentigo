// Database row (snake_case) to canonical JSON (C.1 conventions: camelCase, ISO 8601)
const iso = (value) => (value ? new Date(value).toISOString() : null);
const day = (value) => {
  if (!value) return null;
  if (typeof value === 'string') return value.slice(0, 10);
  // pg returns DATE as a local-midnight Date: rebuild the calendar day without a UTC shift
  const pad = (n) => String(n).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
};

function toCustomer(row) {
  return {
    customerId: row.customer_id,
    type: row.type,
    firstName: row.first_name,
    lastName: row.last_name,
    companyName: row.company_name,
    email: row.email,
    phone: row.phone,
    idDocumentType: row.id_document_type,
    idDocumentNumber: row.id_document_number,
    drivingLicenseNumber: row.driving_license_number,
    licenseExpiry: day(row.license_expiry),
    address: row.address,
    nationality: row.nationality,
    createdAt: iso(row.created_at),
  };
}

module.exports = { toCustomer };
