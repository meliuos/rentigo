module.exports = {
  port: Number(process.env.PORT || 8083),
  databaseUrl: process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/booking_db',
  // Base URL of the Fleet Service (directly, or through ESB 1). Route to confirm with the Fleet Service owner.
  fleetUrl: process.env.FLEET_URL || 'http://localhost:8082',
  fleetTimeoutMs: Number(process.env.FLEET_TIMEOUT_MS || 3000),
  // "disabled" skips the synchronous availability call (database exclusion constraint still applies)
  fleetCheck: process.env.FLEET_CHECK || 'enabled',
};
