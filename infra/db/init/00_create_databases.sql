-- Rentigo - one PostgreSQL instance, one database per owning service (C.3, rule 1).
-- Files in this folder run in alphabetical order (docker-entrypoint-initdb.d).

CREATE DATABASE customer_db;
CREATE DATABASE fleet_db;
CREATE DATABASE booking_db;
CREATE DATABASE maintenance_db;
