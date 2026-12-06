const app = require('./app');
const config = require('./config');

app.listen(config.port, () => {
  console.log(`Booking Service listening on port ${config.port} (fleet check: ${config.fleetCheck}, ${config.fleetUrl})`);
});
