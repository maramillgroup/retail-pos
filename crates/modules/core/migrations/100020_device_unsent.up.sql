-- Сколько изменений компьютер ещё не отправил: пока они есть, магазин из копии не восстанавливают (ADR-0068).
ALTER TABLE device_links ADD COLUMN unsent bigint NOT NULL DEFAULT 0;
