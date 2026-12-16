-- Testes de carga com várias empresas ao mesmo tempo.
-- targets: as empresas do teste (real → cópia, clientes no pico, mesas). As colunas sourceCompanyId/sandboxCompanyId
--          continuam apontando para a primeira empresa (testes antigos e o histórico seguem funcionando).
-- server:  em que máquina o teste rodou (nome, processador, memória, disco, versão) — para o relatório dizer de onde vêm os números.
ALTER TABLE "load_test_runs" ADD COLUMN "targets" JSONB;
ALTER TABLE "load_test_runs" ADD COLUMN "server" JSONB;
