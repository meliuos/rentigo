// Database row (snake_case) to canonical JSON (C.1 conventions: camelCase, ISO 8601, money as { amount, currency })
const iso = (value) => (value ? new Date(value).toISOString() : null);

function toMaintenanceOrder(row) {
  return {
    orderId: row.order_id,
    vehicleId: row.vehicle_id,
    type: row.type,
    description: row.description,
    agencyId: row.agency_id,
    openedByEmployeeId: row.opened_by_employee_id,
    mechanicEmployeeId: row.mechanic_employee_id,
    contractId: row.contract_id,
    processInstanceId: row.process_instance_id,
    status: row.status,
    openedAt: iso(row.opened_at),
    closedAt: iso(row.closed_at),
    // pg returns NUMERIC as a string; maintenance_db stores TND only
    cost: row.cost === null || row.cost === undefined ? null : { amount: Number(row.cost), currency: 'TND' },
    report: row.report,
  };
}

module.exports = { toMaintenanceOrder };
