-- Компьютер, на котором документ начат (devices.number): меняют, проводят и отменяют его только там (вопрос 129,
-- ADR-0063). 0 — начат на сервере или до появления номеров: можно на любом.
ALTER TABLE documents ADD COLUMN node integer NOT NULL DEFAULT 0;
UPDATE documents SET node = number / 1000000 WHERE number >= 1000000;
