-- Pesquisa de Preços — Fase 7: a fila de capturas passa a aceitar as lojas da coleta automática
-- (Pacheco, Indiana e Santa Lúcia), além de Drogasil e Pague Menos.
-- Seguro: mexe SOMENTE no schema "precos", em UMA regra (check) da tabela capturas.
-- Não cria tabela nova, não toca em preços. Pode ser executado mais de uma vez.

alter table precos.capturas drop constraint if exists capturas_loja_check;
alter table precos.capturas add constraint capturas_loja_check
  check (loja in ('Drogasil', 'Pague Menos', 'Pacheco', 'Indiana', 'Santa Lúcia'));

notify pgrst, 'reload schema';
