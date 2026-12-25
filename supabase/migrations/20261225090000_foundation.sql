-- 1. 土台：スキーマと、アプリが使うロール
--
-- この migration 群は、2026-12-25 に、それまでの 17 個を「今の形」にまとめ直したもの。
-- 古い履歴は git にある（docs/database-migrations.md）。番号順に読むと、今の設計がわかる。
--   1. foundation         土台（このファイル）
--   2. auth               ログイン（Better Auth）の表
--   3. member_tables      部員の表
--   4. role_tables        ロールと権限の表
--   5. permissions        権限を調べる関数
--   6. member_rules       部員とロールの決まり（トリガー）
--   7. member_access      部員とロールの表を、誰が読み書きできるか（RLS）
--   8. community          コミュニティ（Discord）の表
--   9. directory          部員名簿のビュー
begin;

-- app_auth    ログインの情報。Better Auth が持つ
-- app_private データベースの内部で使う関数。API からは直接見せない
-- app_api     一般の部員に見せてよい列だけを集めたビュー
create schema app_auth;
create schema app_private;
create schema app_api;

comment on schema app_auth is 'ログインの情報。Better Auth が持つ。ここから業務の表を参照しない。';

-- アプリ（Worker）は、この app_rls の権限でデータベースを使う。
-- 表の所有者ではないので、RLS（行ごとのアクセス制限）が必ず効く。
do $$
begin
  -- ロールはデータベースをまたいで共有されるので、既にあることがある
  if not exists (select 1 from pg_roles where rolname = 'app_rls') then
    create role app_rls nologin noinherit;
  end if;
  execute format('grant app_rls to %I', current_user);
end
$$;

grant usage on schema public, app_auth, app_private, app_api to app_rls;

-- Supabase が用意する API 用のロールには、何も見せない。このアプリは Supabase の API を使わない。
-- 表を作る前に既定の権限を外しておくと、この後に作る表にも権限が付かない。
do $$
declare
  api_role text;
begin
  foreach api_role in array array['anon', 'authenticated', 'service_role']
  loop
    -- Supabase 以外の PostgreSQL には、これらのロールがない
    if exists (select 1 from pg_roles where rolname = api_role) then
      execute format('alter default privileges in schema public revoke all on tables from %I', api_role);
      execute format('alter default privileges in schema public revoke all on sequences from %I', api_role);
      execute format('alter default privileges in schema public revoke execute on functions from %I', api_role);
    end if;
  end loop;

  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke all on schema public from service_role;
  end if;
end
$$;

-- 行を更新したとき、updated_at を今の時刻にする。多くの表で使う。
create function app_private.set_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

revoke all on function app_private.set_updated_at() from public;

commit;
