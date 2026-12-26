begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;

select plan(15);

select has_table('app_auth', 'user', 'Better Auth user table exists');
select has_table('app_auth', 'account', 'Better Auth account table exists');
select has_table('app_auth', 'session', 'Better Auth session table exists');
select has_table('app_auth', 'verification', 'Better Auth verification table exists');
select has_table('member', 'grades', 'grade table exists');
select has_table('member', 'members', 'member table exists');
select has_table('community', 'event_messages', 'event message table exists');
select has_index('app_auth', 'account', 'account_provider_account_unique', 'provider account is unique');
select has_index('member', 'app_accounts', 'app_accounts_member_id_key', 'a member links to at most one account');
select has_index('member', 'members', 'members_grade_id_idx', 'member grade foreign key is indexed');

select is(
  (
    select count(*)::integer
    from pg_class
    where oid in (
      'app_auth."user"'::regclass,
      'app_auth.account'::regclass,
      'app_auth.session'::regclass,
      'app_auth.verification'::regclass,
      'member.grades'::regclass,
      'member.members'::regclass,
      'community.event_messages'::regclass
    ) and relrowsecurity
  ),
  7,
  'all application tables have RLS enabled'
);

select is(
  (
    select count(*)::integer
    from pg_class
    where oid in (
      'app_auth."user"'::regclass,
      'app_auth.account'::regclass,
      'app_auth.session'::regclass,
      'app_auth.verification'::regclass,
      'member.grades'::regclass,
      'member.members'::regclass,
      'community.event_messages'::regclass
    ) and relforcerowsecurity
  ),
  7,
  'all application tables force RLS'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where table_schema in ('public', 'member', 'community', 'app_auth', 'app_api')
      and grantee in ('anon', 'authenticated', 'service_role')
  ),
  0,
  'Data API roles have no table privileges'
);

select is(
  (
    select count(*)::integer
    from pg_proc
    where pronamespace in ('public'::regnamespace, 'member'::regnamespace, 'community'::regnamespace)
      and prosecdef
  ),
  0,
  'table schemas have no security-definer functions'
);

select is(
  (
    select count(*)::integer
    from pg_policies
    where (schemaname = 'member' and roles <> array['member_app']::name[])
       or (schemaname = 'community' and roles <> array['community_app']::name[])
       or schemaname = 'public'
  ),
  0,
  'RLS policies are scoped only to the owning service role'
);

select * from finish();
rollback;
