-- U-6（FR-4.7）：退部するとロールが外れる
--
-- 退部の処理（部員の状態を withdrawn にする）だけでロールが外れるよう、トリガーで行う。
-- アプリの手順に頼らないので、どの API から退部させても外れる。
-- 申請と部員を分けないと決めた（components.md Q-4）ため、これが無いと再入部で権限が戻ってしまう。
begin;

-- 退部の操作は member.edit を持つ人ができるが、ロールを外すには role.manage が要る。
-- 承認時に基本ロールを付けるトリガー（grant_base_member_role）と同じく、データベースの権限で行う。
-- 外した記録は member_role_history に「退部させた人」の名前で残る（record_member_role_change）。
-- 最後の管理者を退部させようとすると、keep_a_role_manager が拒み、退部の操作ごと取り消される。
create function app_private.remove_roles_on_withdrawal()
returns trigger
language plpgsql
security definer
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

-- 最後の管理者を守る確認（20261109180000 で追加）のエラーに、制約の名前を付ける。
-- API はこの名前で、どの決まりに反したかを見分ける（member/src/core/database-errors.ts）。
-- 適用済みの migration は書き換えず、ここで関数を定義し直す。確認の中身は変えていない。
create or replace function app_private.keep_a_role_manager()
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

commit;
