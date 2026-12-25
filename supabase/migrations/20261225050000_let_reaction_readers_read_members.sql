-- U-7 の準備：reaction.read を持つ人が、部員の行を読めるようにする
--
-- リアクション一覧の API は reaction.read だけを求めるが、一覧には部員の情報（学籍番号など）を出す。
-- これまでの RLS は reaction.read だけの人に部員の行を見せないため、API は通るのに、
-- 部員の情報だけがエラーも出さずに消えていた。
-- 「RLS は API より必ず緩くする」（docs/aidlc/components.md 3.6 の原則 1）に合わせる。
begin;

-- 部員の個人情報を読んでよいか。
-- is_member_manager には reaction.read を加えない。書き込み・削除・アカウントの結び付けにも
-- 使われていて、そこまで緩んでしまうため、読み取り専用の関数を分ける。
create function app_private.can_read_members()
returns boolean language sql stable security invoker
set search_path = pg_catalog, public
as $$
  select app_private.is_member_manager()
      or app_private.has_permission(current_setting('app.current_user_id', true), 'reaction.read')
$$;

revoke all on function app_private.can_read_members() from public;
grant execute on function app_private.can_read_members() to app_rls;

alter policy members_read on public.members
  using (member_id = (select app_private.current_member_id()) or (select app_private.can_read_members()));

alter policy profiles_read on public.member_directory_profiles
  using (member_id = (select app_private.current_member_id()) or (select app_private.can_read_members()));

commit;
