module.exports = {
  port: Number(process.env.PORT || 8084),
  databaseUrl: process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/maintenance_db',
};
