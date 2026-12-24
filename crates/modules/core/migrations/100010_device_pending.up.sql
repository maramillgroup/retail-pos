-- Сколько записей компьютер ещё не передал на сервер (ADR-0063): «все передали данные» — по нему и по времени связи.
ALTER TABLE device_links ADD COLUMN pending bigint NOT NULL DEFAULT 0;
