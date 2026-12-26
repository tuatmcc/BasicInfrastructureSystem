-- 部員名簿のビューから、コミュニティの表をなくす（docs/aidlc/components.md 2.2 の 6）
--
-- 名簿に出すニックネームとロールは community が持つ情報なので、画面が community に聞いて組み合わせる。
-- 組み合わせるために、ログインの ID（user_id）を加える。個人を特定する情報ではない。
-- 列を減らすので、作り直す。それ以外の決まり（見せてよい列だけを選ぶ、在籍中で公開している人だけ、
-- 見るには member.read_public が要る）は変えていない。
begin;

drop view app_api.member_directory_entries;

create view app_api.member_directory_entries
with (security_barrier = true)
as
select
  profile.member_id,
  account.user_id,
  profile.display_name,
  grade.code as grade_code,
  grade.display_grade,
  profile.skills,
  profile.interests,
  profile.current_activities,
  profile.bio
from public.member_directory_profiles profile
join public.members member on member.member_id = profile.member_id
join public.grades grade on grade.id = member.grade_id
left join public.app_accounts account on account.member_id = member.member_id
where profile.directory_visible
  and member.member_status = 'active'
  and app_private.has_permission(current_setting('app.current_user_id', true), 'member.read_public');

comment on view app_api.member_directory_entries is '部員名簿。見せてよい列だけを選んでいて、個人情報を含まない。';

grant select on app_api.member_directory_entries to app_rls;

commit;
