-- Demo, step 3: the database itself refuses a double booking, preparation buffer included.
-- Run: psql -h localhost -U postgres -d booking_db -f infra/db/tests/demo_double_booking.sql
\connect booking_db

\echo '1) Booking A: VEH-000001 from 10 January 09:00 to 14 January 18:00'
INSERT INTO booking (customer_id, vehicle_id, pickup_agency_id, return_agency_id, channel,
                     pickup_date_time, return_date_time, agency_id)
VALUES ('CUS-000001', 'VEH-000001', 'AGY-003', 'AGY-003', 'WEBSITE',
        '2027-01-10T09:00:00+01:00', '2027-01-14T18:00:00+01:00', 'AGY-003')
RETURNING booking_id, vehicle_id, pickup_date_time, return_date_time, available_again_at, status;

\echo '2) Booking B: same vehicle, 12 to 16 January (overlaps A) -> refused by booking_no_double_booking'
INSERT INTO booking (customer_id, vehicle_id, pickup_agency_id, return_agency_id, channel, partner_reference,
                     pickup_date_time, return_date_time, agency_id)
VALUES ('CUS-000002', 'VEH-000001', 'AGY-003', 'AGY-003', 'PARTNER_API', 'TRV-88721',
        '2027-01-12T09:00:00+01:00', '2027-01-16T18:00:00+01:00', 'AGY-003');

\echo '3) Booking C: same vehicle, from 14 January 18:00 (no time to prepare the car) -> refused'
INSERT INTO booking (customer_id, vehicle_id, pickup_agency_id, return_agency_id, channel,
                     pickup_date_time, return_date_time, agency_id)
VALUES ('CUS-000002', 'VEH-000001', 'AGY-003', 'AGY-003', 'WEBSITE',
        '2027-01-14T18:00:00+01:00', '2027-01-17T10:00:00+01:00', 'AGY-003');

\echo '4) Booking D: same vehicle, from 14 January 20:00 (after the 2 h buffer) -> accepted'
INSERT INTO booking (customer_id, vehicle_id, pickup_agency_id, return_agency_id, channel,
                     pickup_date_time, return_date_time, agency_id)
VALUES ('CUS-000002', 'VEH-000001', 'AGY-003', 'AGY-003', 'WEBSITE',
        '2027-01-14T20:00:00+01:00', '2027-01-17T10:00:00+01:00', 'AGY-003')
RETURNING booking_id, vehicle_id, pickup_date_time, return_date_time, available_again_at, status;

\echo '5) Only A and D exist for VEH-000001 in January'
SELECT booking_id, channel, pickup_date_time, return_date_time, available_again_at, status
FROM booking WHERE vehicle_id = 'VEH-000001' ORDER BY pickup_date_time;
