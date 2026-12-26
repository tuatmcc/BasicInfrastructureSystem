-- Worker（Hyperdrive）がデータベースにつなぐための、専用のログインを作る。migration ではない。
--
-- member 用と community 用で、別のログインを作る。手元に写して値を埋め、2 回実行する。
--   1 回目 service = 'member'     → ログイン member_runtime    を作り、member_app    に入れる
--   2 回目 service = 'community'  → ログイン community_runtime を作り、community_app に入れる
-- パスワードは、サービスごとに違うものを使う。
--
-- 運用者の接続で実行する。埋めたファイルはコミットしない。
-- できたログインの接続先（postgres ではない）を、それぞれの Hyperdrive に設定する。

begin;

do $$
declare
  service constant text := 'REPLACE_WITH_SERVICE';
  runtime_password constant text := 'REPLACE_WITH_STRONG_RANDOM_PASSWORD';
  runtime_role constant text := service || '_runtime';
  app_role constant text := service || '_app';
  runtime_oid oid;
  role_record record;
  schema_name text;
begin
  if service not in ('member', 'community') then
    raise exception 'service must be member or community, not %', service;
  end if;

  if runtime_password like 'REPLACE_%' or char_length(runtime_password) < 32 then
    raise exception 'replace the runtime password placeholder with at least 32 random characters';
  end if;

  if not exists (select 1 from pg_roles where rolname = app_role) then
    raise exception '% must be created by the migrations first', app_role;
  end if;

  select * into role_record
  from pg_roles
  where rolname = runtime_role;

  if not found then
    execute format(
      'create role %I login inherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls password %L',
      runtime_role,
      runtime_password
    );
  else
    if not role_record.rolcanlogin
       or role_record.rolsuper
       or role_record.rolcreatedb
       or role_record.rolcreaterole
       or role_record.rolreplication
       or role_record.rolbypassrls
    then
      raise exception 'existing role % is not a least-privilege application login', runtime_role;
    end if;
  end if;

  select oid into strict runtime_oid
  from pg_roles
  where rolname = runtime_role;

  -- 相手のサービスのロールに入っていると、相手の表まで触れてしまう
  if exists (
    select 1
    from pg_auth_members membership
    join pg_roles granted_role on granted_role.oid = membership.roleid
    where membership.member = runtime_oid
      and granted_role.rolname <> app_role
  ) then
    raise exception 'runtime role % already belongs to an unexpected database role', runtime_role;
  end if;

  if exists (select 1 from pg_database where datdba = runtime_oid)
     or exists (select 1 from pg_class where relowner = runtime_oid)
     or exists (select 1 from pg_namespace where nspowner = runtime_oid)
     or exists (select 1 from pg_proc where proowner = runtime_oid)
  then
    raise exception 'runtime role % owns a database or database objects and cannot be safely constrained', runtime_role;
  end if;

  -- ここで変えるのはパスワードだけ。ほかの属性を書き直すには SUPERUSER が要るが、
  -- Supabase のような環境の運用者は持っていない。書き直す必要もない。
  -- 新しく作ったときは上の create が設定し、既にあったときは上で確かめている。
  execute format(
    'alter role %I password %L',
    runtime_role,
    runtime_password
  );

  -- 権限は app_role からだけ受け取る。ログインに直接付いた権限があれば外す
  foreach schema_name in array array['public', 'member', 'community', 'app_auth', 'app_private', 'app_api']
  loop
    execute format('revoke all on schema %I from %I', schema_name, runtime_role);
    execute format('revoke all on all tables in schema %I from %I', schema_name, runtime_role);
    execute format('revoke all on all sequences in schema %I from %I', schema_name, runtime_role);
    execute format('revoke execute on all functions in schema %I from %I', schema_name, runtime_role);
  end loop;

  execute format('grant %I to %I', app_role, runtime_role);

  if not pg_has_role(runtime_role, app_role, 'MEMBER') then
    raise exception 'runtime role % was not granted % membership', runtime_role, app_role;
  end if;

  -- Better Auth はトランザクションの外でも読み書きするので、ロールを切り替えずに権限を使える必要がある
  if not (select rolinherit from pg_roles where rolname = runtime_role) then
    raise exception 'runtime role % must INHERIT % for Better Auth autocommit queries', runtime_role, app_role;
  end if;

  if not pg_has_role(runtime_role, app_role, 'USAGE') then
    raise exception 'runtime role % cannot use inherited % privileges', runtime_role, app_role;
  end if;
end
$$;

commit;

-- 作ったログインでつなぎ直して確かめる。
--
-- member_runtime
--   select session_user, current_user, pg_has_role(current_user, 'member_app', 'USAGE');  -- 両方 member_runtime、true
--   select count(*) from member.members;                 -- 誰が呼んでいるかを伝えていないので 0
--   select count(*) from community.community_identities;  -- permission denied
--
-- community_runtime
--   select session_user, current_user, pg_has_role(current_user, 'community_app', 'USAGE');  -- 両方 community_runtime、true
--   select count(*) from app_auth."user";                -- ログインの表は読める
--   select count(*) from member.members;                 -- permission denied
