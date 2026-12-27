-- Уведомления каких ролей меняет сотрудник с правом «Настройки уведомлений» (ADR-0102); NULL — всех.
ALTER TABLE roles ADD COLUMN notify_roles uuid[];
