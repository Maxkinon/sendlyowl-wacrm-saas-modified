-- ============================================================
-- 082_time_zones.sql
--
-- Booking messages ("your appointment is at 3:00 PM") must show the
-- business's local time, not the server's.
--
--   accounts.timezone   — company default (IANA name, e.g. Asia/Dhaka);
--                         filled from the first booking made in the
--                         dashboard when empty
--   bookings.time_zone  — zone the booking was made in
--
-- Read order for {{booking.time}}: booking → company → UTC.
-- ============================================================
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS timezone TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS time_zone TEXT;
