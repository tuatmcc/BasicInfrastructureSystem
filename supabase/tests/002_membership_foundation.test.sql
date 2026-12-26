begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;

select plan(24);

select has_table('member', 'grades', 'fixed grade master exists');
select has_table('member', 'members', 'private member/application table exists');
select has_table('member', 'member_directory_profiles', 'safe directory profile exists');
select has_table('community', 'community_identities', 'generic community identity exists');
select has_table('community', 'community_memberships', 'community membership evidence exists');
select has_table('member', 'member_status_history', 'append-only status history exists');
select has_view('app_api', 'member_directory_entries', 'allowlisted directory view exists');
select has_column('member', 'grades', 'code', 'grade has a stable code');
select hasnt_column('member', 'grades', 'year', 'grade is not year-specific');
select col_is_pk('member', 'member_directory_profiles', 'member_id', 'directory profile is one-to-one');
select has_index('member', 'members', 'members_student_id_unique', 'student ID is individually unique');
select has_index('member', 'members', 'members_student_email_unique', 'student email is individually unique');
select has_index('app_auth', 'account', 'account_provider_account_unique', 'provider account is unique');

-- The reviewer is stored as a snapshot, like member_status_history's actor. A
-- foreign key here would tie the domain to the authentication store and block
-- moving it to its own database.
select is(
  (
    select count(*)::integer
    from pg_constraint constraint_record
    join pg_attribute column_record
      on column_record.attrelid = constraint_record.conrelid
     and column_record.attnum = any (constraint_record.conkey)
    where constraint_record.conrelid = 'member.members'::regclass
      and constraint_record.contype = 'f'
      and column_record.attname = 'reviewed_by_user_id'
  ),
  0,
  'reviewer IDs are snapshots without a foreign key into the auth store'
);

select is(
  (
    select confdeltype::text
    from pg_constraint
    where conrelid = 'member.member_status_history'::regclass
      and conname = 'member_status_history_member_id_fkey'
  ),
  'r'::text,
  'members with status history cannot be deleted implicitly'
);

select is(
  (
    select count(*)::integer
    from pg_constraint constraint_record
    join pg_attribute column_record
      on column_record.attrelid = constraint_record.conrelid
     and column_record.attnum = any (constraint_record.conkey)
    where constraint_record.conrelid = 'member.member_status_history'::regclass
      and constraint_record.contype = 'f'
      and column_record.attname = 'changed_by_user_id'
  ),
  0,
  'status-history actor IDs are snapshots without a user foreign key'
);

select is(
  (
    -- is_nullable is information_schema.yes_or_no, which pgTAP's polymorphic
    -- is() cannot match against a text expectation.
    select is_nullable::text
    from information_schema.columns
    where table_schema = 'member'
      and table_name = 'member_status_history'
      and column_name = 'changed_by_user_id'
  ),
  'NO'::text,
  'every status-history row retains an actor ID snapshot'
);

select results_eq(
  $$select code from member.grades order by sort_order$$,
  $$values
    ('B1'::text), ('B2'::text), ('B3'::text), ('B4'::text),
    ('M1'::text), ('M2'::text),
    ('D1'::text), ('D2'::text), ('D3'::text),
    ('OB_OG'::text), ('OTHER'::text)$$,
  'grade master has exactly the approved classifications'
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
      'member.member_directory_profiles'::regclass,
      'community.community_identities'::regclass,
      'community.community_memberships'::regclass,
      'member.member_status_history'::regclass,
      'community.event_messages'::regclass
    ) and relrowsecurity
  ),
  11,
  'every application table has RLS enabled'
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
      'member.member_directory_profiles'::regclass,
      'community.community_identities'::regclass,
      'community.community_memberships'::regclass,
      'member.member_status_history'::regclass,
      'community.event_messages'::regclass
    ) and relforcerowsecurity
  ),
  11,
  'every application table forces RLS'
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
    from information_schema.columns
    where table_schema = 'app_api'
      and table_name = 'member_directory_entries'
      and column_name in (
        'registered_name',
        'student_id',
        'student_email',
        'emergency_contact',
        'insurance',
        'some_allergy',
        'allergy_details',
        'provider_account_id'
      )
  ),
  0,
  'general directory view contains no private fields'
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
