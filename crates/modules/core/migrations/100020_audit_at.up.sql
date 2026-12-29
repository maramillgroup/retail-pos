-- «История» разделов (ADR-0135) читает журнал по времени: с конца, за период.
CREATE INDEX audit_log_at ON audit_log (tenant_id, at DESC);
