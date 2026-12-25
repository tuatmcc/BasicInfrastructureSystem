-- 7. 部員とロールの表を、誰が読み書きできるか（RLS）
--
-- 権限を細かく判定するのは API。RLS は、API の判定を書き忘れたときの最後の守り（docs/aidlc/components.md 3.6）。
--   原則 1：RLS は API より必ず緩くする。
--           RLS に拒まれた行は、エラーにならず黙って消える。食い違うと「0 件」に見え、原因がわかりにくい
--   原則 2：RLS が止めるのは次の 2 つだけ。
--           他人の個人情報が、見る権限のない人に渡ること
--           権限が勝手に広がること
begin;

-- アプリに与える操作。ここにない操作は、RLS より前にデータベースが断る。
grant select on public.grades, public.permissions, public.app_roles, public.role_permissions to app_rls;
grant select on public.member_status_history, public.member_role_history to app_rls;
grant select, insert, update on public.members, public.app_accounts, public.member_directory_profiles to app_rls;
grant select, insert, delete on public.member_roles to app_rls;

alter table public.grades enable row level security;
alter table public.grades force row level security;
alter table public.members enable row level security;
alter table public.members force row level security;
alter table public.app_accounts enable row level security;
alter table public.app_accounts force row level security;
alter table public.member_directory_profiles enable row level security;
alter table public.member_directory_profiles force row level security;
alter table public.member_status_history enable row level security;
alter table public.member_status_history force row level security;
alter table public.permissions enable row level security;
alter table public.permissions force row level security;
alter table public.app_roles enable row level security;
alter table public.app_roles force row level security;
alter table public.role_permissions enable row level security;
alter table public.role_permissions force row level security;
alter table public.member_roles enable row level security;
alter table public.member_roles force row level security;
alter table public.member_role_history enable row level security;
alter table public.member_role_history force row level security;

-- ---- 個人情報：本人か、部員を管理する権限を持つ人だけ ----

create policy members_read on public.members
  for select to app_rls
  using (member_id = (select app_private.current_member_id()) or (select app_private.can_read_members()));

-- 入部の申請は、まだ部員と結び付いていない人が出す
create policy members_apply on public.members
  for insert to app_rls
  with check (
    (select app_private.is_member_manager())
    or exists (
      select 1 from public.app_accounts
      where user_id = current_setting('app.current_user_id', true) and member_id is null
    )
  );

create policy members_write on public.members
  for update to app_rls
  using (member_id = (select app_private.current_member_id()) or (select app_private.is_member_manager()))
  with check (member_id = (select app_private.current_member_id()) or (select app_private.is_member_manager()));

create policy members_delete on public.members
  for delete to app_rls
  using ((select app_private.is_member_manager()));

create policy profiles_read on public.member_directory_profiles
  for select to app_rls
  using (member_id = (select app_private.current_member_id()) or (select app_private.can_read_members()));

create policy profiles_insert on public.member_directory_profiles
  for insert to app_rls
  with check ((select app_private.is_member_manager()));

create policy profiles_update on public.member_directory_profiles
  for update to app_rls
  using (member_id = (select app_private.current_member_id()) or (select app_private.is_member_manager()))
  with check (member_id = (select app_private.current_member_id()) or (select app_private.is_member_manager()));

create policy history_read on public.member_status_history
  for select to app_rls
  using (member_id = (select app_private.current_member_id()) or (select app_private.is_member_manager()));

-- ---- 権限を広げる書き込み：role.manage を持つ人だけ ----

create policy member_roles_grant on public.member_roles
  for insert to app_rls
  with check ((select app_private.has_permission(current_setting('app.current_user_id', true), 'role.manage')));

create policy member_roles_revoke on public.member_roles
  for delete to app_rls
  using ((select app_private.has_permission(current_setting('app.current_user_id', true), 'role.manage')));

-- ---- RLS では絞らないもの ----

-- 「誰が呼んでいるか」を調べる途中で読むので、絞ると調べられなくなる
create policy app_accounts_app_backend on public.app_accounts for all to app_rls using (true) with check (true);
create policy member_roles_select on public.member_roles for select to app_rls using (true);
create policy role_permissions_select on public.role_permissions for select to app_rls using (true);

-- 個人情報ではない一覧
create policy permissions_select on public.permissions for select to app_rls using (true);
create policy roles_select on public.app_roles for select to app_rls using (true);
create policy grades_select_app_user on public.grades
  for select to app_rls
  using ((select current_setting('app.current_user_id', true)) <> '');

-- 見せる相手は API が role.manage で決める
create policy member_role_history_app on public.member_role_history for select to app_rls using (true);

commit;
