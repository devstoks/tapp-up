-- O log de auditoria só aceita INSERT. UPDATE, DELETE e TRUNCATE são barrados pelo próprio banco,
-- então nem um bug no código nem um comando solto apaga o histórico "de passagem".
--
-- Limite honesto: quem é DONO da tabela (o usuário que rodou as migrations) ainda consegue remover o gatilho.
-- Em produção, a API deve conectar com um usuário SEM esse poder (ver docs/01-arquitetura.md, seção "Auditoria").

CREATE OR REPLACE FUNCTION audit_logs_bloqueia_alteracao() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs é somente de inserção (% bloqueado)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_sem_update_delete
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION audit_logs_bloqueia_alteracao();

CREATE TRIGGER audit_logs_sem_truncate
  BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_bloqueia_alteracao();
