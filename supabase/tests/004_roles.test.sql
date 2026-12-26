begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;

select plan(16);

select has_table('member', 'permissions', 'permissions exist as data, not as a list in the source');
select has_table('member', 'app_roles', 'roles exist as rows');
select has_table('member', 'role_permissions', 'roles carry permissions');
select has_table('member', 'member_roles', 'members hold roles');

-- FR-4.6. The foreign key is the enforcement: someone who has not joined has no
-- member row to point at, so the grant cannot be written at all.
select is(
  (
    select count(*)::integer
    from pg_constraint constraint_record
    join pg_attribute column_record
      on column_record.attrelid = constraint_record.conrelid
     and column_record.attnum = any (constraint_record.conkey)
    where constraint_record.conrelid = 'member.member_roles'::regclass
      and constraint_record.contype = 'f'
      and column_record.attname = 'member_id'
      and constraint_record.confrelid = 'member.members'::regclass
  ),
  1,
  'a role can only be granted to a row in members'
);

-- The grantor is a snapshot for the same reason member_status_history's actor
-- is: the account may be deleted and the record of who granted this must stay.
select is(
  (
    select count(*)::integer
    from pg_constraint constraint_record
    join pg_attribute column_record
      on column_record.attrelid = constraint_record.conrelid
     and column_record.attnum = any (constraint_record.conkey)
    where constraint_record.conrelid = 'member.member_roles'::regclass
      and constraint_record.contype = 'f'
      and column_record.attname = 'granted_by_user_id'
  ),
  0,
  'the grantor is a snapshot without a foreign key into the auth store'
);

select is(
  (
    select count(*)::integer
    from pg_class
    where oid in (
      'member.permissions'::regclass,
      'member.app_roles'::regclass,
      'member.role_permissions'::regclass,
      'member.member_roles'::regclass
    ) and relrowsecurity and relforcerowsecurity
  ),
  4,
  'every role table enables and forces RLS'
);

select results_eq(
  $$select permission_key from member.permissions order by permission_key$$,
  $$values
    ('event.manage'::text),
    ('member.edit'::text),
    ('member.read_private'::text),
    ('member.read_public'::text),
    ('member.review'::text),
    ('reaction.read'::text),
    ('role.manage'::text)$$,
  'the seven permissions the requirements derive are present'
);

-- The base role opens the directory and nothing else, so withdrawing it closes
-- the directory too. Everything else has to come from a role that grants it.
select results_eq(
  $$select permission_key from member.role_permissions where role_key = 'member'$$,
  $$values ('member.read_public'::text)$$,
  'the base role carries directory access only'
);

select is(
  (select count(*)::integer from member.role_permissions where role_key = 'admin'),
  7,
  'the admin role carries every permission'
);

select is(
  (select count(*)::integer from member.app_roles where is_system and role_key in ('member', 'admin')),
  2,
  'the roles the application depends on are marked as such'
);

grant usage on schema extensions to member_app;
grant execute on all functions in schema extensions to member_app;
insert into app_auth."user" (id, name, email, email_verified, created_at, updated_at)
values ('roles-admin', 'Admin', 'roles-admin@example.test', true, now(), now()),
       ('roles-member', 'Member', 'roles-member@example.test', true, now(), now());
set local role member_app;

insert into member.app_accounts (user_id)
values ('roles-admin'), ('roles-member');

reset role;
select set_config('app.current_user_id', 'roles-admin', true);
insert into member.members(member_id, registered_name, grade_id, emergency_contact, student_id, student_email)
values ('00000000-0000-4000-8000-00000000030b', 'Bootstrap', 1, 'contact', 'BOOTSTRAP', 'bootstrap@student.example');
update member.app_accounts set member_id = '00000000-0000-4000-8000-00000000030b' where user_id = 'roles-admin';
insert into member.member_roles(member_id, role_key, granted_by_user_id)
values ('00000000-0000-4000-8000-00000000030b', 'admin', 'test-bootstrap');
set local role member_app;

select
  set_config('app.current_user_id', 'roles-admin', true);

insert into member.members (
  member_id, registered_name, grade_id, emergency_contact, student_id, student_email
) values (
  '00000000-0000-4000-8000-00000000030a', 'Role Holder', 1,
  'contact', 'ROLEHOLDER1', 'roleholder@student.example'
);
update member.app_accounts set member_id = '00000000-0000-4000-8000-00000000030a'
where user_id = 'roles-member';

select lives_ok(
  $$
    insert into member.member_roles (member_id, role_key, granted_by_user_id)
    values ('00000000-0000-4000-8000-00000000030a', 'member', 'roles-admin')
  $$,
  'an admin can grant a role'
);

select
  set_config('app.current_user_id', 'roles-member', true);

select throws_ok(
  $$
    insert into member.member_roles (member_id, role_key, granted_by_user_id)
    values ('00000000-0000-4000-8000-00000000030a', 'admin', 'roles-member')
  $$,
  '42501',
  null,
  'a member cannot grant themselves a role'
);

-- Grants are readable to the application, like app_accounts: resolving who is
-- calling happens before any request context exists. Scoping what a person is
-- shown is the API's job; RLS here is about who may change a grant.
--
-- So read them the way the auth middleware does, with no context set. Read with
-- the member's context instead and a policy scoped to the member's own rows
-- would pass too, and narrowing it back would leave every caller with no
-- permissions while this suite stayed green.
select
  set_config('app.current_user_id', '', true);

select results_eq(
  $$select role_key from member.member_roles where member_id = '00000000-0000-4000-8000-00000000030a'$$,
  $$values ('member'::text)$$,
  'grants are readable before the caller is resolved'
);

select
  set_config('app.current_user_id', 'roles-member', true);

-- A DELETE that no policy admits is filtered, not rejected: the statement
-- succeeds having removed nothing. Only the surviving row proves the point, so
-- asserting an exception here would have passed for the wrong reason.
select lives_ok(
  $$delete from member.member_roles where role_key = 'member'$$,
  'a revoke by a member raises nothing, because RLS filters rather than refuses'
);

select results_eq(
  $$select count(*)::integer from member.member_roles where member_id = '00000000-0000-4000-8000-00000000030a'$$,
  array[1],
  'a member cannot revoke a role: the grant survives the attempt'
);

select * from finish();
rollback;
