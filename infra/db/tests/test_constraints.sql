-- Each block tries an insert or update that must be refused, and prints PASS or FAIL.
-- Run: psql -h localhost -U postgres -f infra/db/tests/test_constraints.sql
-- Everything runs inside a transaction that is rolled back: the test data stays unchanged.
\set ON_ERROR_STOP on
\pset tuples_only on
\pset format unaligned

\echo '--- customer_db'
\connect customer_db
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.expect_refused(label TEXT, stmt TEXT, expected_state TEXT)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN EXECUTE stmt; RAISE NOTICE 'FAIL  %: accepted', label;
    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE = expected_state THEN RAISE NOTICE 'PASS  %: %', label, SQLERRM;
        ELSE RAISE NOTICE 'FAIL  %: wrong error % (%)', label, SQLERRM, SQLSTATE; END IF;
    END;
END $$;
SELECT pg_temp.expect_refused('Same ID document twice (UNIQUE)',
    $q$INSERT INTO customer (type, first_name, last_name, phone, id_document_type, id_document_number)
       VALUES ('INDIVIDUAL', 'Ahmed', 'Bensalah', '+21620000000', 'CIN', '08123456')$q$, '23505');
SELECT pg_temp.expect_refused('Individual without last name (CHECK)',
    $q$INSERT INTO customer (type, first_name, phone, id_document_type, id_document_number)
       VALUES ('INDIVIDUAL', 'Sami', '+21620000001', 'CIN', '07654321')$q$, '23514');
SELECT pg_temp.expect_refused('CIN with 6 digits (CHECK)',
    $q$INSERT INTO customer (type, first_name, last_name, phone, id_document_type, id_document_number)
       VALUES ('INDIVIDUAL', 'Sami', 'Trabelsi', '+21620000001', 'CIN', '123456')$q$, '23514');
SELECT pg_temp.expect_refused('Unknown customer type (CHECK)',
    $q$INSERT INTO customer (type, company_name, phone, id_document_type, id_document_number)
       VALUES ('TOURIST', 'X', '+21620000002', 'PASSPORT', 'AB123')$q$, '23514');
ROLLBACK;

\echo '--- fleet_db'
\connect fleet_db
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.expect_refused(label TEXT, stmt TEXT, expected_state TEXT)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN EXECUTE stmt; RAISE NOTICE 'FAIL  %: accepted', label;
    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE = expected_state THEN RAISE NOTICE 'PASS  %: %', label, SQLERRM;
        ELSE RAISE NOTICE 'FAIL  %: wrong error % (%)', label, SQLERRM, SQLSTATE; END IF;
    END;
END $$;
SELECT pg_temp.expect_refused('Same plate twice (UNIQUE)',
    $q$INSERT INTO vehicle (plate_number, vin, brand, model, category, fuel_type, transmission, seats, current_agency_id)
       VALUES ('215 TU 4821', 'VF1RJA00X68999999', 'Renault', 'Clio', 'ECONOMY', 'PETROL', 'MANUAL', 5, 'AGY-001')$q$, '23505');
SELECT pg_temp.expect_refused('Same VIN twice (UNIQUE)',
    $q$INSERT INTO vehicle (plate_number, vin, brand, model, category, fuel_type, transmission, seats, current_agency_id)
       VALUES ('999 TU 9999', 'VF1RJA00X68123451', 'Renault', 'Clio', 'ECONOMY', 'PETROL', 'MANUAL', 5, 'AGY-001')$q$, '23505');
SELECT pg_temp.expect_refused('Unknown agency (FK)',
    $q$INSERT INTO vehicle (plate_number, vin, brand, model, category, fuel_type, transmission, seats, current_agency_id)
       VALUES ('999 TU 9999', 'VF1RJA00X68999999', 'Renault', 'Clio', 'ECONOMY', 'PETROL', 'MANUAL', 5, 'AGY-999')$q$, '23503');
SELECT pg_temp.expect_refused('Unknown vehicle status (CHECK)',
    $q$UPDATE vehicle SET status = 'BROKEN' WHERE vehicle_id = 'VEH-000001'$q$, '23514');
SELECT pg_temp.expect_refused('Overlapping tariff for same category and season (EXCLUDE)',
    $q$INSERT INTO tariff (vehicle_category, season, rental_type, daily_rate, included_km_per_day, valid_from, valid_to)
       VALUES ('ECONOMY', 'LOW', 'SHORT_TERM', 75, 200, '2026-06-01', '2026-09-01')$q$, '23P01');
SELECT pg_temp.expect_refused('Transfer to the same agency (CHECK)',
    $q$INSERT INTO transfer (vehicle_id, from_agency_id, to_agency_id, planned_departure, planned_arrival)
       VALUES ('VEH-000001', 'AGY-001', 'AGY-001', now(), now() + interval '2 hours')$q$, '23514');
ROLLBACK;

\echo '--- booking_db'
\connect booking_db
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.expect_refused(label TEXT, stmt TEXT, expected_state TEXT)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN EXECUTE stmt; RAISE NOTICE 'FAIL  %: accepted', label;
    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE = expected_state THEN RAISE NOTICE 'PASS  %: %', label, SQLERRM;
        ELSE RAISE NOTICE 'FAIL  %: wrong error % (%)', label, SQLERRM, SQLSTATE; END IF;
    END;
END $$;
SELECT pg_temp.expect_refused('Double booking, overlapping period (EXCLUDE)',
    $q$INSERT INTO booking (customer_id, vehicle_id, pickup_agency_id, return_agency_id, channel, partner_reference,
                           pickup_date_time, return_date_time, agency_id)
       VALUES ('CUS-000002', 'VEH-000002', 'AGY-001', 'AGY-001', 'PARTNER_API', 'TRV-1',
               '2026-12-22T10:00:00+01:00', '2026-12-26T10:00:00+01:00', 'AGY-001')$q$, '23P01');
SELECT pg_temp.expect_refused('Pick-up 1 h after previous return, inside the 2 h buffer (EXCLUDE)',
    $q$INSERT INTO booking (customer_id, vehicle_id, pickup_agency_id, return_agency_id, channel,
                           pickup_date_time, return_date_time, agency_id)
       VALUES ('CUS-000002', 'VEH-000002', 'AGY-001', 'AGY-001', 'WEBSITE',
               '2026-12-23T10:00:00+01:00', '2026-12-26T10:00:00+01:00', 'AGY-001')$q$, '23P01');
SELECT pg_temp.expect_refused('Return before pick-up (CHECK)',
    $q$INSERT INTO booking (customer_id, vehicle_id, pickup_agency_id, return_agency_id, channel,
                           pickup_date_time, return_date_time, agency_id)
       VALUES ('CUS-000002', 'VEH-000003', 'AGY-001', 'AGY-001', 'WEBSITE',
               '2026-12-26T10:00:00+01:00', '2026-12-22T10:00:00+01:00', 'AGY-001')$q$, '23514');
SELECT pg_temp.expect_refused('Partner booking without partner reference (CHECK)',
    $q$INSERT INTO booking (customer_id, vehicle_id, pickup_agency_id, return_agency_id, channel,
                           pickup_date_time, return_date_time, agency_id)
       VALUES ('CUS-000002', 'VEH-000003', 'AGY-001', 'AGY-001', 'PARTNER_API',
               '2026-12-22T10:00:00+01:00', '2026-12-26T10:00:00+01:00', 'AGY-001')$q$, '23514');
SELECT pg_temp.expect_refused('Desk booking without employee (CHECK)',
    $q$INSERT INTO booking (customer_id, vehicle_id, pickup_agency_id, return_agency_id, channel,
                           pickup_date_time, return_date_time, agency_id)
       VALUES ('CUS-000002', 'VEH-000003', 'AGY-001', 'AGY-001', 'AGENCY',
               '2026-12-22T10:00:00+01:00', '2026-12-26T10:00:00+01:00', 'AGY-001')$q$, '23514');
SELECT pg_temp.expect_refused('Contract for an unknown booking (FK)',
    $q$INSERT INTO contract (booking_id, signed_by_employee_id, start_mileage, pickup_inspection)
       VALUES ('BKG-999999', 'EMP-000001', 1000, 'OK')$q$, '23503');
SELECT pg_temp.expect_refused('End mileage below start mileage (CHECK)',
    $q$INSERT INTO contract (booking_id, signed_by_employee_id, start_mileage, end_mileage, pickup_inspection)
       VALUES ('BKG-000001', 'EMP-000001', 1000, 900, 'OK')$q$, '23514');
SELECT pg_temp.expect_refused('Closed contract without return data (CHECK)',
    $q$INSERT INTO contract (booking_id, signed_by_employee_id, start_mileage, pickup_inspection, status)
       VALUES ('BKG-000001', 'EMP-000001', 1000, 'OK', 'CLOSED')$q$, '23514');
ROLLBACK;

\echo '--- maintenance_db'
\connect maintenance_db
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.expect_refused(label TEXT, stmt TEXT, expected_state TEXT)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN EXECUTE stmt; RAISE NOTICE 'FAIL  %: accepted', label;
    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE = expected_state THEN RAISE NOTICE 'PASS  %: %', label, SQLERRM;
        ELSE RAISE NOTICE 'FAIL  %: wrong error % (%)', label, SQLERRM, SQLSTATE; END IF;
    END;
END $$;
INSERT INTO maintenance_order (vehicle_id, type, description, agency_id)
VALUES ('VEH-000001', 'SCHEDULED_SERVICE', 'Test order', 'AGY-001');
SELECT pg_temp.expect_refused('Second open order for the same vehicle (UNIQUE partial index)',
    $q$INSERT INTO maintenance_order (vehicle_id, type, description, agency_id)
       VALUES ('VEH-000001', 'SCHEDULED_SERVICE', 'Another order', 'AGY-001')$q$, '23505');
SELECT pg_temp.expect_refused('Return damage without contract (CHECK)',
    $q$INSERT INTO maintenance_order (vehicle_id, type, description, agency_id)
       VALUES ('VEH-000003', 'RETURN_DAMAGE', 'Scratch', 'AGY-001')$q$, '23514');
SELECT pg_temp.expect_refused('Closed order without cost and report (CHECK)',
    $q$INSERT INTO maintenance_order (vehicle_id, type, description, agency_id, status, closed_at)
       VALUES ('VEH-000004', 'SCHEDULED_SERVICE', 'Service', 'AGY-002', 'CLOSED', now())$q$, '23514');
SELECT pg_temp.expect_refused('Old maintenance type PREVENTIVE (CHECK)',
    $q$INSERT INTO maintenance_order (vehicle_id, type, description, agency_id)
       VALUES ('VEH-000004', 'PREVENTIVE', 'Service', 'AGY-002')$q$, '23514');
ROLLBACK;
