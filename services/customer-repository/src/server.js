const app = require('./app');
const config = require('./config');

app.listen(config.port, () => {
  console.log(`Customer Repository listening on port ${config.port}`);
});
