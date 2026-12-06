// Database rows (snake_case) to canonical JSON (C.1 conventions: camelCase, ISO 8601, amounts in TND)
const iso = (value) => (value ? new Date(value).toISOString() : null);

function toBooking(row) {
  return {
    bookingId: row.booking_id,
    customerId: row.customer_id,
    vehicleId: row.vehicle_id,
    tariffId: row.tariff_id,
    channel: row.channel,
    partnerReference: row.partner_reference,
    pickupAgencyId: row.pickup_agency_id,
    returnAgencyId: row.return_agency_id,
    pickupDateTime: iso(row.pickup_date_time),
    returnDateTime: iso(row.return_date_time),
    availableAgainAt: iso(row.available_again_at),
    rentalType: row.rental_type,
    withDriver: row.with_driver,
    estimatedPrice: row.estimated_price === null ? null : { amount: Number(row.estimated_price), currency: row.currency },
    status: row.status,
    agencyId: row.agency_id,
    createdByEmployeeId: row.created_by_employee_id,
    createdAt: iso(row.created_at),
  };
}

function toContract(row) {
  return {
    contractId: row.contract_id,
    bookingId: row.booking_id,
    customerId: row.customer_id,
    vehicleId: row.vehicle_id,
    signedAt: iso(row.signed_at),
    signedByEmployeeId: row.signed_by_employee_id,
    driverEmployeeId: row.driver_employee_id,
    actualPickupDateTime: iso(row.actual_pickup_date_time),
    actualReturnDateTime: iso(row.actual_return_date_time),
    startMileage: row.start_mileage,
    endMileage: row.end_mileage,
    pickupInspection: row.pickup_inspection,
    returnInspection: row.return_inspection,
    damage: row.damage,
    status: row.status,
  };
}

module.exports = { toBooking, toContract };
