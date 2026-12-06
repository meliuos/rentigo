module.exports = {
  port: Number(process.env.PORT || 8081),
  databaseUrl: process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/customer_db',
};
