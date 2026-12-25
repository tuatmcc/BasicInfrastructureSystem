-- 9. 部員名簿のビュー
--
-- 一般の部員が名簿を見る、ただ 1 つの入口。見せてよい列だけを選んでいるので、
-- API で何かを間違えても、氏名や学籍番号などの個人情報は取り出せない（docs/aidlc/requirements.md C-3）。
-- 出るのは、在籍中で、プロフィールを公開している人だけ。見るには member.read_public が要る。
--
-- 部員の表とコミュニティの表を結合している。分けるのは U-10（docs/aidlc/components.md 2.2 の 6）。
begin;

create view app_api.member_directory_entries
with (security_barrier = true)
as
select
  profile.member_id,
  profile.display_name,
  grade.code as grade_code,
  grade.display_grade,
  profile.skills,
  profile.interests,
  profile.current_activities,
  profile.bio,
  coalesce(
    jsonb_agg(
      jsonb_build_object(
        'provider', identity.provider,
        'communityId', membership.community_id,
        'nickname', membership.nickname,
        'roles', membership.role_names
      )
      order by identity.provider, membership.community_id
    ) filter (where membership.membership_status = 'member'),
    '[]'::jsonb
  ) as communities
from public.member_directory_profiles profile
join public.members member on member.member_id = profile.member_id
join public.grades grade on grade.id = member.grade_id
left join public.app_accounts account on account.member_id = member.member_id
left join public.community_identities identity on identity.user_id = account.user_id
left join public.community_memberships membership on membership.identity_id = identity.identity_id
where profile.directory_visible
  and member.member_status = 'active'
  and app_private.has_permission(current_setting('app.current_user_id', true), 'member.read_public')
group by
  profile.member_id,
  profile.display_name,
  grade.code,
  grade.display_grade,
  profile.skills,
  profile.interests,
  profile.current_activities,
  profile.bio;

comment on view app_api.member_directory_entries is '部員名簿。見せてよい列だけを選んでいて、個人情報を含まない。';

grant select on app_api.member_directory_entries to app_rls;

commit;
