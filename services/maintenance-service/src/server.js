const app = require('./app');
const config = require('./config');

app.listen(config.port, () => {
  console.log(`Maintenance Service listening on port ${config.port}`);
});
