-- Pesquisa de Preços — Fase 6: fila de capturas enviadas pelo favorito (Drogasil e Pague Menos)
-- Seguro: mexe SOMENTE no schema "precos". Pode ser executado mais de uma vez.
-- Não altera nenhuma tabela existente. Nada aqui grava preço: a captura só entra numa FILA,
-- e o usuário Chave confere no app antes de salvar.

-- 1) Código pessoal do favorito (um por usuário Chave). Só o próprio usuário lê.
create table if not exists precos.captura_token (
  user_id   uuid primary key references auth.users(id) on delete cascade,
  token     text not null unique,
  criado_em timestamptz not null default now()
);

-- 2) Fila de capturas a conferir
create table if not exists precos.capturas (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  loja        text not null check (loja in ('Drogasil', 'Pague Menos')),
  titulo      text not null check (char_length(titulo) between 1 and 200),
  preco       numeric(12,2) not null check (preco > 0 and preco < 100000),
  promo_qtd   integer check (promo_qtd is null or (promo_qtd >= 2 and promo_qtd <= 999)),
  promo_valor numeric(12,2) check (promo_valor is null or (promo_valor > 0 and promo_valor < 100000)),
  cep         text check (cep is null or cep ~ '^[0-9]{5}-[0-9]{3}$'),
  url         text check (url is null or char_length(url) <= 500),
  criado_em   timestamptz not null default now()
);
create index if not exists capturas_user_idx on precos.capturas (user_id, criado_em);

-- 3) Regras de acesso (RLS): o usuário Chave vê e descarta SÓ as próprias capturas.
--    Ninguém insere direto na tabela: a entrada é pela função receber_captura (abaixo).
alter table precos.captura_token enable row level security;
alter table precos.capturas      enable row level security;

do $$
begin
  begin
    create policy captura_token_ler on precos.captura_token for select to authenticated
      using (user_id = auth.uid() and precos.eh_chave());
  exception when duplicate_object then null; end;
  begin
    create policy capturas_ler on precos.capturas for select to authenticated
      using (user_id = auth.uid() and precos.eh_chave());
  exception when duplicate_object then null; end;
  begin
    create policy capturas_apagar on precos.capturas for delete to authenticated
      using (user_id = auth.uid() and precos.eh_chave());
  exception when duplicate_object then null; end;
end $$;

grant select on precos.captura_token to authenticated;
grant select, delete on precos.capturas to authenticated;

-- 4) Gera (ou devolve) o código pessoal. p_novo = true troca o código (o favorito antigo para de funcionar).
create or replace function precos.token_captura(p_novo boolean default false)
returns text
language plpgsql security definer set search_path = '' as $$
declare t text;
begin
  if auth.uid() is null or not precos.eh_chave() then
    raise exception 'Somente o usuário chave pode usar o favorito.' using errcode = '42501';
  end if;
  select token into t from precos.captura_token where user_id = auth.uid();
  if t is null or p_novo then
    t := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    insert into precos.captura_token (user_id, token) values (auth.uid(), t)
    on conflict (user_id) do update set token = excluded.token, criado_em = now();
  end if;
  return t;
end $$;
revoke all on function precos.token_captura(boolean) from public, anon;
grant execute on function precos.token_captura(boolean) to authenticated;

-- 5) Recebe uma captura do favorito (chamada SEM login, com o código pessoal).
--    Valida tudo, limita a fila a 300 itens e só faz INSERT na fila.
create or replace function precos.receber_captura(p_token text, p jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid;
  n   integer;
  v_preco numeric; v_pq integer; v_pv numeric;
begin
  if p_token is null or char_length(p_token) <> 64 then
    return jsonb_build_object('ok', false, 'erro', 'codigo');
  end if;
  select user_id into uid from precos.captura_token where token = p_token;
  if uid is null then
    return jsonb_build_object('ok', false, 'erro', 'codigo');
  end if;
  select count(*) into n from precos.capturas where user_id = uid;
  if n >= 300 then
    return jsonb_build_object('ok', false, 'erro', 'fila_cheia');
  end if;
  begin
    v_preco := (p->>'p')::numeric;
    v_pq := nullif(p->>'q', '')::integer;
    v_pv := nullif(p->>'v', '')::numeric;
    insert into precos.capturas (user_id, loja, titulo, preco, promo_qtd, promo_valor, cep, url)
    values (uid, p->>'l', left(p->>'t', 200), v_preco, v_pq, v_pv, nullif(p->>'c', ''), left(nullif(p->>'u', ''), 500));
  exception when others then
    return jsonb_build_object('ok', false, 'erro', 'dados');
  end;
  return jsonb_build_object('ok', true, 'fila', n + 1);
end $$;
revoke all on function precos.receber_captura(text, jsonb) from public;
grant execute on function precos.receber_captura(text, jsonb) to anon, authenticated;

-- 6) O favorito chama a função SEM login: o papel anônimo precisa poder usar o schema.
--    Libera apenas o USO do schema; nenhuma tabela fica acessível ao papel anônimo.
grant usage on schema precos to anon;

notify pgrst, 'reload schema';
