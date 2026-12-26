-- 1. 土台：スキーマと、アプリが使うロール
--
-- この migration 群は、運用を始める前に「今の形」へまとめ直したもの（2026-12-25 と 26）。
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

-- 表は、持ち主ごとにスキーマを分ける（docs/aidlc/components.md 1章）。public には何も置かない。
--   member    部員・ロール・権限。member が持つ
--   community コミュニティ（Discord）。community が持つ
--   app_auth  ログインの情報。community の中で動く Better Auth が持つ
-- 次の 2 つは、member のための部品を置く。
--   app_private データベースの内部で使う関数。API からは直接見せない
--   app_api     一般の部員に見せてよい列だけを集めたビュー
create schema member;
create schema community;
create schema app_auth;
create schema app_private;
create schema app_api;

comment on schema member is '部員・ロール・権限。member だけが読み書きする。';
comment on schema community is 'コミュニティ（Discord）の情報。community だけが読み書きする。';
comment on schema app_auth is 'ログインの情報。Better Auth が持つ。ここから業務の表を参照しない。';

-- アプリ（Worker）は、サービスごとに別のロールの権限でデータベースを使う。
--   member_app    member が使う
--   community_app community が使う
-- 相手のスキーマの権限は与えない。相手の表を触るコードを間違えて書いても、データベースが断る。
-- どちらも表の所有者ではないので、RLS（行ごとのアクセス制限）が必ず効く。
do $$
declare
  service_role_name text;
begin
  foreach service_role_name in array array['member_app', 'community_app']
  loop
    -- ロールはデータベースをまたいで共有されるので、既にあることがある
    if not exists (select 1 from pg_roles where rolname = service_role_name) then
      execute format('create role %I nologin noinherit', service_role_name);
    end if;
    execute format('grant %I to %I', service_role_name, current_user);
  end loop;
end
$$;

-- member が app_auth を使えるのは、誰がログインしているかを自分で確かめるため（2. auth。U-11 でなくす）
grant usage on schema member, app_private, app_api, app_auth to member_app;
grant usage on schema community, app_auth to community_app;

-- Supabase が用意する API 用のロールには、何も見せない。このアプリは Supabase の API を使わない。
-- Supabase は public に作った表を自動で見せる設定にしている。public には何も置かないが、
-- 間違えて置いたときに漏れないよう、既定の権限を外しておく。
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
