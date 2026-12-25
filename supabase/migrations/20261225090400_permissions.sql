-- 5. 権限を調べる関数
--
-- アプリがデータベースに伝えるのは「誰か」（app.current_user_id）だけ。
-- 何ができるかは、データベースが自分で調べる（docs/aidlc/requirements.md C-4）。
begin;

-- 今の人の部員 ID。部員でなければ null
create function app_private.current_member_id()
returns uuid
language sql stable
set search_path = pg_catalog, public
as $$
  select member_id from public.app_accounts
  where user_id = nullif(current_setting('app.current_user_id', true), '')
$$;

revoke all on function app_private.current_member_id() from public;

-- その人が持つ権限の一覧。ログインの ID → 部員 → ロール → 権限、とたどる。
-- API 側の findPermissions（member/src/core/permissions.ts）も同じたどり方をする。
-- 片方だけ変えると答えが食い違うので、一致することをテストで確かめている。
create function app_private.permissions_for(subject_id text)
returns text[]
language sql stable
set search_path = pg_catalog, public
as $$
  select coalesce(array_agg(distinct rp.permission_key), array[]::text[])
  from public.app_accounts a
  join public.member_roles mr on mr.member_id = a.member_id
  join public.role_permissions rp on rp.role_key = mr.role_key
  where a.user_id = subject_id
$$;

revoke all on function app_private.permissions_for(text) from public;

create function app_private.has_permission(subject_id text, required_permission text)
returns boolean
language sql stable
set search_path = pg_catalog, public
as $$
  select coalesce(required_permission = any(app_private.permissions_for(subject_id)), false)
$$;

revoke all on function app_private.has_permission(text, text) from public;

-- 部員を管理する権限（3 つのうちどれか）を持つか。個人情報を守る表で共通に使う。
create function app_private.is_member_manager()
returns boolean
language sql stable
set search_path = pg_catalog, public
as $$
  select app_private.has_permission(current_setting('app.current_user_id', true), 'member.read_private')
      or app_private.has_permission(current_setting('app.current_user_id', true), 'member.review')
      or app_private.has_permission(current_setting('app.current_user_id', true), 'member.edit')
$$;

revoke all on function app_private.is_member_manager() from public;

-- 部員の個人情報を読んでよいか。リアクション一覧は部員の情報を出すので、reaction.read の人も読める。
-- is_member_manager は書き込みにも使うので、そちらには加えず、読み取り専用の関数を分けている。
create function app_private.can_read_members()
returns boolean
language sql stable
set search_path = pg_catalog, public
as $$
  select app_private.is_member_manager()
      or app_private.has_permission(current_setting('app.current_user_id', true), 'reaction.read')
$$;

revoke all on function app_private.can_read_members() from public;

grant execute on function
  app_private.current_member_id(),
  app_private.permissions_for(text),
  app_private.has_permission(text, text),
  app_private.is_member_manager(),
  app_private.can_read_members()
  to app_rls;

commit;
