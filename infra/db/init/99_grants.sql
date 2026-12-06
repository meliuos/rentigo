-- 99 – Droits des comptes des services (infrastructure, Mootez).
-- Les scripts 01 à 04 créent les tables avec le compte d'administration (postgres). Ici, chaque compte
-- reçoit la lecture et l'écriture sur les tables de SA base, et l'usage de ses séquences (identifiants
-- CUS-000001, BKG-000001...). Sans ce script : « permission denied for table ... » dès la 1re requête.
-- Les scripts de tables passent avant celui-ci (numéro inférieur à 99) : leurs tables sont couvertes
-- sans rien changer ici.

\connect customer_db
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO customer_svc;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO customer_svc;

\connect fleet_db
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO fleet_svc;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO fleet_svc;

\connect booking_db
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO booking_svc;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO booking_svc;

-- En dernier : le healthcheck de compose.yaml lit maintenance_order avec maintenance_svc,
-- donc « healthy » veut dire que tous les scripts ont tourné sans erreur jusqu'ici.
\connect maintenance_db
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO maintenance_svc;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO maintenance_svc;
