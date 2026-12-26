-- 9. 部員名簿のビュー
--
-- 一般の部員が名簿を見る、ただ 1 つの入口。見せてよい列だけを選んでいるので、
-- API で何かを間違えても、氏名や学籍番号などの個人情報は取り出せない（docs/aidlc/requirements.md C-3）。
-- 出るのは、在籍中で、プロフィールを公開している人だけ。見るには member.read_public が要る。
--
-- サーバーでのニックネームとロールは、community が持つので含まない（docs/aidlc/components.md 2.3）。
-- 画面が community に聞いて合わせられるよう、ログインの ID（user_id）を出す。個人を特定する情報ではない。
begin;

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
from member.member_directory_profiles profile
join member.members member on member.member_id = profile.member_id
join member.grades grade on grade.id = member.grade_id
left join member.app_accounts account on account.member_id = member.member_id
where profile.directory_visible
  and member.member_status = 'active'
  and app_private.has_permission(current_setting('app.current_user_id', true), 'member.read_public');

comment on view app_api.member_directory_entries is '部員名簿。見せてよい列だけを選んでいて、個人情報を含まない。';

grant select on app_api.member_directory_entries to member_app;

commit;
