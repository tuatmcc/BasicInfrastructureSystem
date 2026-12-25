-- 6. 部員とロールの決まり（トリガー）
--
-- どの API から書き込んでも必ず守られるよう、データベースで確かめる（docs/aidlc/components.md 3.4）。
begin;

-- ---- 部員の状態 ----

-- 状態の変え方を確かめる。許すのは次の 4 つだけ。
--   申請する（新しい行は必ず pending）
--   pending → active / rejected   member.review が要る
--   rejected → pending            再申請
--   active → withdrawn            member.edit が要る。理由も要る
create function app_private.enforce_member_workflow()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  actor_id text := nullif(current_setting('app.current_user_id', true), '');
begin
  if actor_id is null then
    raise exception using
      errcode = '23514',
      message = 'member workflow requires an authenticated actor';
  end if;

  if not exists (
    select 1
    from public.app_accounts actor
    where actor.user_id = actor_id
  ) then
    raise exception using
      errcode = '23514',
      message = 'member workflow requires an application account';
  end if;

  if tg_op = 'INSERT' then
    if new.member_status <> 'pending'
       or new.application_version <> 1
       or new.reviewed_at is not null
       or new.reviewed_by_user_id is not null
       or new.review_reason is not null
    then
      raise exception using
        errcode = '23514',
        message = 'new membership applications must start pending at version 1 without review metadata';
    end if;

    return new;
  end if;

  if new.member_id is distinct from old.member_id
     or new.created_at is distinct from old.created_at
  then
    raise exception using
      errcode = '23514',
      message = 'member identity and creation timestamp are immutable';
  end if;

  if new.application_version <> old.application_version + 1 then
    raise exception using
      errcode = '23514',
      message = 'member application version must increase by exactly one';
  end if;

  -- 審査の権限だけを持つ人は、状態を変えられるが、個人情報は書き換えられない。
  if old.member_id is distinct from app_private.current_member_id()
     and not app_private.has_permission(actor_id, 'member.edit')
     and (to_jsonb(new) - array['member_status','application_version','updated_at','reviewed_at','reviewed_by_user_id','review_reason'])
         is distinct from
         (to_jsonb(old) - array['member_status','application_version','updated_at','reviewed_at','reviewed_by_user_id','review_reason']) then
    raise exception using errcode = '42501', message = 'member.edit is required to edit another member';
  end if;

  if new.member_status is not distinct from old.member_status then
    if new.submitted_at is distinct from old.submitted_at
       or new.reviewed_at is distinct from old.reviewed_at
       or new.reviewed_by_user_id is distinct from old.reviewed_by_user_id
       or new.review_reason is distinct from old.review_reason
    then
      raise exception using
        errcode = '23514',
        message = 'submission and review metadata can only change during a status transition';
    end if;
  elsif old.member_status = 'pending'
        and new.member_status in ('active', 'rejected') then
    if not app_private.has_permission(actor_id, 'member.review')
       or new.reviewed_at is null
       or new.reviewed_by_user_id is distinct from actor_id
       or new.submitted_at is distinct from old.submitted_at
       or (
         new.member_status = 'active'
         and new.review_reason is not null
       )
       or (
         new.member_status = 'rejected'
         and btrim(coalesce(new.review_reason, '')) = ''
       )
    then
      raise exception using
        errcode = '23514',
        message = 'member.review is required to approve or reject a pending application with consistent review metadata';
    end if;
  elsif old.member_status = 'rejected'
        and new.member_status = 'pending' then
    if new.reviewed_at is not null
       or new.reviewed_by_user_id is not null
       or new.review_reason is not null
    then
      raise exception using
        errcode = '23514',
        message = 'resubmission must clear all review metadata';
    end if;
  elsif old.member_status = 'active'
        and new.member_status = 'withdrawn' then
    if not app_private.has_permission(actor_id, 'member.edit')
       or new.reviewed_at is null
       or new.reviewed_by_user_id is distinct from actor_id
       or btrim(coalesce(new.review_reason, '')) = ''
       or new.submitted_at is distinct from old.submitted_at
    then
      raise exception using
        errcode = '23514',
        message = 'member.edit is required to withdraw an active member with a reason';
    end if;
  else
    raise exception using
      errcode = '23514',
      message = format(
        'invalid member status transition: %s -> %s',
        old.member_status,
        new.member_status
      );
  end if;

  return new;
end
$$;

revoke all on function app_private.enforce_member_workflow() from public;

create trigger members_workflow_guard
  before insert or update on public.members
  for each row execute function app_private.enforce_member_workflow();

-- 状態の変更を記録する。アプリには履歴を書く権限がないので、データベースの権限で書く（security definer）。
create function app_private.record_member_status_change()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  actor_id text;
  transition_reason text;
begin
  if tg_op = 'INSERT' or new.member_status is distinct from old.member_status then
    actor_id := nullif(current_setting('app.current_user_id', true), '');
    transition_reason := coalesce(
      nullif(current_setting('app.member_status_reason', true), ''),
      nullif(new.review_reason, '')
    );

    insert into public.member_status_history (
      member_id,
      from_status,
      to_status,
      changed_by_user_id,
      reason
    ) values (
      new.member_id,
      case when tg_op = 'INSERT' then null else old.member_status end,
      new.member_status,
      actor_id,
      transition_reason
    );
  end if;

  return new;
end
$$;

revoke all on function app_private.record_member_status_change() from public;

create trigger member_status_history_append
  after insert or update of member_status on public.members
  for each row execute function app_private.record_member_status_change();

-- ---- 名簿 ----

-- 在籍中でない人のプロフィールは、公開にできない。
create function app_private.enforce_directory_visibility()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.directory_visible and not exists (
    select 1
    from public.members
    where member_id = new.member_id
      and member_status = 'active'
  ) then
    raise exception 'directory profile can only be visible for an active member';
  end if;

  return new;
end
$$;

revoke all on function app_private.enforce_directory_visibility() from public;

create trigger member_directory_visibility_check
  before insert or update of directory_visible on public.member_directory_profiles
  for each row execute function app_private.enforce_directory_visibility();

-- 在籍中でなくなったら、プロフィールを自動で非公開にする。
create function app_private.hide_inactive_directory_profile()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.member_status <> 'active' and old.member_status is distinct from new.member_status then
    update public.member_directory_profiles
    set directory_visible = false,
        updated_at = now()
    where member_id = new.member_id
      and directory_visible;
  end if;

  return new;
end
$$;

revoke all on function app_private.hide_inactive_directory_profile() from public;

create trigger member_directory_hide_inactive
  after update of member_status on public.members
  for each row execute function app_private.hide_inactive_directory_profile();

-- ---- ロール ----

-- 承認されたら、基本ロール「部員」を付ける。
-- 承認する人は role.manage を持つとは限らないので、データベースの権限で付ける。
create function app_private.grant_base_member_role()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  if new.member_status = 'active' and old.member_status <> 'active' then
    insert into public.member_roles(member_id, role_key, granted_by_user_id)
    values (new.member_id, 'member', current_setting('app.current_user_id', true))
    on conflict do nothing;
  end if;
  return new;
end
$$;

revoke all on function app_private.grant_base_member_role() from public;

create trigger members_grant_base_role
  after update of member_status on public.members
  for each row execute function app_private.grant_base_member_role();

-- 退部したら、ロールをすべて外す（FR-4.7）。
create function app_private.remove_roles_on_withdrawal()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  delete from public.member_roles where member_id = new.member_id;
  return new;
end;
$$;

revoke all on function app_private.remove_roles_on_withdrawal() from public;

create trigger members_remove_roles_on_withdrawal
  after update of member_status on public.members
  for each row
  when (new.member_status = 'withdrawn' and old.member_status is distinct from 'withdrawn')
  execute function app_private.remove_roles_on_withdrawal();

-- 誰も role.manage を持たない状態にはしない（FR-5.2）。
-- API は、制約の名前でこのエラーを見分ける（member/src/core/database-errors.ts）。
create function app_private.keep_a_role_manager()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if not exists (
    select 1 from public.role_permissions
    where role_key = old.role_key and permission_key = 'role.manage'
  ) then
    return old;
  end if;

  if not exists (
    select 1
    from public.member_roles mr
    join public.role_permissions rp on rp.role_key = mr.role_key
    where rp.permission_key = 'role.manage'
  ) then
    raise exception using
      errcode = '23514',
      constraint = 'member_roles_keep_a_role_manager',
      message = 'at least one member must keep role.manage';
  end if;

  return old;
end;
$$;

revoke all on function app_private.keep_a_role_manager() from public;

create trigger member_roles_keep_a_role_manager
  after delete on public.member_roles
  for each row execute function app_private.keep_a_role_manager();

-- ロールの付与と剥奪を記録する（FR-5.3）。アプリを通さない変更は 'operator' と記録する。
create function app_private.record_member_role_change()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  actor text := coalesce(nullif(current_setting('app.current_user_id', true), ''), 'operator');
begin
  if tg_op = 'INSERT' then
    insert into public.member_role_history (member_id, role_key, action, actor_user_id)
    values (new.member_id, new.role_key, 'grant', actor);
    return new;
  end if;

  insert into public.member_role_history (member_id, role_key, action, actor_user_id)
  values (old.member_id, old.role_key, 'revoke', actor);
  return old;
end;
$$;

revoke all on function app_private.record_member_role_change() from public;

create trigger member_roles_record_change
  after insert or delete on public.member_roles
  for each row execute function app_private.record_member_role_change();

-- ---- ログインした人と部員の結び付け ----

-- ロールは部員に付くので、結び付けを自由に変えられると、他人の権限を使えてしまう。許すのは次の 3 つだけ。
--   結び付けを外す
--   本人が、まだロールのない部員に自分を結び付ける（入部の申請）
--   部員を管理する権限を持つ人が結び付ける（承認）
-- RLS のポリシーでは変更前の値を見られないので、トリガーで確かめる。
create function app_private.guard_member_link()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  -- 行を追加するときは「まだ結び付いていない」状態から始まるとみなす。
  was_linked boolean := false;
begin
  if current_user <> 'app_rls' then
    return new;
  end if;

  if new.member_id is null then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    was_linked := old.member_id is not null;
  end if;

  if not was_linked
     and new.user_id = nullif(current_setting('app.current_user_id', true), '')
     and not exists (select 1 from public.member_roles where member_id = new.member_id) then
    return new;
  end if;

  if app_private.is_member_manager() then
    return new;
  end if;

  raise exception using
    errcode = '42501',
    message = 'only the account owner or a member manager may link an account to a member';
end;
$$;

revoke all on function app_private.guard_member_link() from public;

create trigger app_accounts_guard_member_link
  before update of member_id on public.app_accounts
  for each row
  when (old.member_id is distinct from new.member_id)
  execute function app_private.guard_member_link();

create trigger app_accounts_guard_member_link_on_insert
  before insert on public.app_accounts
  for each row
  when (new.member_id is not null)
  execute function app_private.guard_member_link();

commit;
