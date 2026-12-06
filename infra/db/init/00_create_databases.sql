-- 00 – Bases et comptes (infrastructure, Mootez). Remplace la version de Sarra : les mêmes 4 bases,
-- plus un compte par service (C.3, règle 1 : une base par service propriétaire).
-- L'image postgres lance les fichiers de ce dossier par ordre alphabétique, une seule fois,
-- au premier démarrage (volume pgdata vide) :
--   00 bases et comptes -> 01 à 04 tables, contraintes et données de test (Sarra)
--   -> 05 table d'idempotence du Customer Repository (Yassine) -> 99 droits des comptes.
-- Un service ne lit jamais la base d'un autre : il passe par l'ESB. Mot de passe de démo = nom du compte.

CREATE ROLE customer_svc    LOGIN PASSWORD 'customer_svc';     -- Customer Repository (Yassine)
CREATE ROLE fleet_svc       LOGIN PASSWORD 'fleet_svc';        -- Fleet Service (Oussama)
CREATE ROLE booking_svc     LOGIN PASSWORD 'booking_svc';      -- Booking Service (Sarra)
CREATE ROLE maintenance_svc LOGIN PASSWORD 'maintenance_svc';  -- Maintenance Service (Adam B.)

CREATE DATABASE customer_db    OWNER customer_svc;
CREATE DATABASE fleet_db       OWNER fleet_svc;
CREATE DATABASE booking_db     OWNER booking_svc;
CREATE DATABASE maintenance_db OWNER maintenance_svc;

-- Par défaut, tout compte peut se connecter à toute base : chaque base est réservée à son compte
-- (et au compte d'administration postgres, qui lance les scripts).
REVOKE CONNECT ON DATABASE customer_db, fleet_db, booking_db, maintenance_db FROM PUBLIC;
