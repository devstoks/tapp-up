-- Em produção a API NÃO conecta como "dono" do banco: usa o papel limitado "upvo_app" (criado em infra/db/10-papel-da-api.sh).
-- Aqui tiramos dele o poder de alterar, apagar ou esvaziar o registro de auditoria. Ele só consegue ler e acrescentar linhas.
-- Como "upvo_app" não é dono da tabela, também não consegue remover os gatilhos de proteção da migration anterior.
-- Se o papel não existir (desenvolvimento, testes), não faz nada.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'upvo_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "audit_logs" FROM "upvo_app";
  END IF;
END
$$;
