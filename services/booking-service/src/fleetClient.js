const config = require('./config');
const { Problem } = require('./problem');

// Synchronous availability check (minimum scope: no RabbitMQ cache of Vehicle.status).
// Expected answer of GET /vehicles/availability: an array of vehicles, or { vehicles: [...] }.
async function assertVehicleAvailable(vehicleId, pickupDateTime, returnDateTime, headers) {
  if (config.fleetCheck === 'disabled') return;

  const url = new URL('/vehicles/availability', config.fleetUrl);
  url.searchParams.set('vehicleId', vehicleId);
  url.searchParams.set('pickupDateTime', pickupDateTime);
  url.searchParams.set('returnDateTime', returnDateTime);

  let response;
  try {
    response = await fetch(url, {
      headers: { Accept: 'application/json', ...headers },
      signal: AbortSignal.timeout(config.fleetTimeoutMs),
    });
  } catch {
    throw new Problem(503, 'FLEET_SERVICE_UNAVAILABLE', 'Fleet Service unreachable',
      'The availability of the vehicle could not be checked. Retry later.');
  }
  if (!response.ok) {
    throw new Problem(503, 'FLEET_SERVICE_UNAVAILABLE', 'Fleet Service error',
      `The Fleet Service answered ${response.status} to the availability check.`);
  }

  // A 2xx answer without a JSON body (for example 202 from an ESB whose fault sequence sends nothing back)
  // is not an availability list: treated like an unreachable Fleet Service, not as a server error.
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Problem(503, 'FLEET_SERVICE_UNAVAILABLE', 'Fleet Service error',
      `The Fleet Service answered ${response.status} without a JSON body to the availability check.`);
  }
  const vehicles = Array.isArray(body) ? body : body.vehicles || body.items || [];
  if (!vehicles.some((v) => v.vehicleId === vehicleId)) {
    throw new Problem(409, 'VEHICLE_UNAVAILABLE', 'Vehicle unavailable',
      `Vehicle ${vehicleId} is not available for this period (status not AVAILABLE).`);
  }
}

module.exports = { assertVehicleAvailable };
