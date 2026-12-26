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
grant select on member.grades, member.permissions, member.app_roles, member.role_permissions to member_app;
grant select on member.member_status_history, member.member_role_history to member_app;
grant select, insert, update on member.members, member.app_accounts, member.member_directory_profiles to member_app;
grant select, insert, delete on member.member_roles, member.used_membership_certificates to member_app;

alter table member.grades enable row level security;
alter table member.grades force row level security;
alter table member.members enable row level security;
alter table member.members force row level security;
alter table member.app_accounts enable row level security;
alter table member.app_accounts force row level security;
alter table member.member_directory_profiles enable row level security;
alter table member.member_directory_profiles force row level security;
alter table member.member_status_history enable row level security;
alter table member.member_status_history force row level security;
alter table member.permissions enable row level security;
alter table member.permissions force row level security;
alter table member.app_roles enable row level security;
alter table member.app_roles force row level security;
alter table member.role_permissions enable row level security;
alter table member.role_permissions force row level security;
alter table member.member_roles enable row level security;
alter table member.member_roles force row level security;
alter table member.member_role_history enable row level security;
alter table member.member_role_history force row level security;
alter table member.used_membership_certificates enable row level security;
alter table member.used_membership_certificates force row level security;

-- ---- 個人情報：本人か、部員を管理する権限を持つ人だけ ----

create policy members_read on member.members
  for select to member_app
  using (member_id = (select app_private.current_member_id()) or (select app_private.can_read_members()));

-- 入部の申請は、まだ部員と結び付いていない人が出す
create policy members_apply on member.members
  for insert to member_app
  with check (
    (select app_private.is_member_manager())
    or exists (
      select 1 from member.app_accounts
      where user_id = current_setting('app.current_user_id', true) and member_id is null
    )
  );

create policy members_write on member.members
  for update to member_app
  using (member_id = (select app_private.current_member_id()) or (select app_private.is_member_manager()))
  with check (member_id = (select app_private.current_member_id()) or (select app_private.is_member_manager()));

create policy members_delete on member.members
  for delete to member_app
  using ((select app_private.is_member_manager()));

create policy profiles_read on member.member_directory_profiles
  for select to member_app
  using (member_id = (select app_private.current_member_id()) or (select app_private.can_read_members()));

create policy profiles_insert on member.member_directory_profiles
  for insert to member_app
  with check ((select app_private.is_member_manager()));

create policy profiles_update on member.member_directory_profiles
  for update to member_app
  using (member_id = (select app_private.current_member_id()) or (select app_private.is_member_manager()))
  with check (member_id = (select app_private.current_member_id()) or (select app_private.is_member_manager()));

create policy history_read on member.member_status_history
  for select to member_app
  using (member_id = (select app_private.current_member_id()) or (select app_private.is_member_manager()));

-- ---- 権限を広げる書き込み：role.manage を持つ人だけ ----

create policy member_roles_grant on member.member_roles
  for insert to member_app
  with check ((select app_private.has_permission(current_setting('app.current_user_id', true), 'role.manage')));

create policy member_roles_revoke on member.member_roles
  for delete to member_app
  using ((select app_private.has_permission(current_setting('app.current_user_id', true), 'role.manage')));

-- ---- RLS では絞らないもの ----

-- 「誰が呼んでいるか」を調べる途中で読むので、絞ると調べられなくなる
create policy app_accounts_app_backend on member.app_accounts for all to member_app using (true) with check (true);
create policy member_roles_select on member.member_roles for select to member_app using (true);
create policy role_permissions_select on member.role_permissions for select to member_app using (true);

-- 個人情報ではない一覧
create policy permissions_select on member.permissions for select to member_app using (true);
create policy roles_select on member.app_roles for select to member_app using (true);
create policy grades_select_app_user on member.grades
  for select to member_app
  using ((select current_setting('app.current_user_id', true)) <> '');

-- 見せる相手は API が role.manage で決める
create policy member_role_history_app on member.member_role_history for select to member_app using (true);

-- 個人情報も権限も持たない
create policy used_membership_certificates_app on member.used_membership_certificates
  for all to member_app using (true) with check (true);

commit;
