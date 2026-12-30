-- Касса на устройстве (ADR-0141): общая со всем магазином или отдельная — со своей сменой и наличными.
ALTER TABLE devices ADD COLUMN own_till boolean NOT NULL DEFAULT false;
