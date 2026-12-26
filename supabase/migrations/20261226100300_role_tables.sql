-- 4. ロールと権限の表（docs/aidlc/components.md 3章）
--
-- 部員 → ロール → 権限、とたどる。
--   * ロールはログインのアカウントではなく部員に付く。部員でない人は持てない
--   * 1 人が複数のロールを持てる
--   * 権限を部員に直接付ける方法はない。「なぜできるのか」は、いつもロールを見ればわかる
begin;

-- コードが確かめる権限の一覧。名前は「データの種類.操作」。
create table member.permissions (
  permission_key text primary key,
  description text not null,
  created_at timestamptz not null default now(),
  constraint permissions_key_shape check (permission_key ~ '^[a-z][a-z_]*\.[a-z][a-z_]*$')
);

comment on table member.permissions is 'アプリが確かめる権限の一覧。';

create table member.app_roles (
  role_key text primary key,
  display_name text not null,
  description text not null default '',
  -- アプリが前提にしているロール（部員・管理者）
  is_system boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint app_roles_key_shape check (role_key ~ '^[a-z][a-z_]*$'),
  constraint app_roles_display_name_length check (char_length(display_name) between 1 and 100)
);

comment on table member.app_roles is '権限のまとまりに名前を付けたもの。管理者も、特別扱いではなくここの 1 行。';

create table member.role_permissions (
  role_key text not null references member.app_roles(role_key) on update cascade on delete cascade,
  permission_key text not null references member.permissions(permission_key) on update cascade on delete restrict,
  created_at timestamptz not null default now(),
  primary key (role_key, permission_key)
);

comment on table member.role_permissions is 'ロールが持つ権限。部員が権限を得る唯一の道。';

create table member.member_roles (
  -- 外部キーがあるので、部員でない人にはロールを付けられない（FR-4.6）
  member_id uuid not null references member.members(member_id) on delete cascade,
  role_key text not null references member.app_roles(role_key) on update cascade on delete restrict,
  granted_by_user_id text not null,
  granted_at timestamptz not null default now(),
  primary key (member_id, role_key)
);

comment on table member.member_roles is '部員が持つロール。';

create index member_roles_role_key_idx on member.member_roles (role_key);

-- ロールの変更の記録（FR-5.3）。トリガーだけが書く（6. member_rules）。
create table member.member_role_history (
  history_id bigint generated always as identity primary key,
  member_id uuid not null references member.members(member_id) on delete restrict,
  role_key text not null,
  action text not null,
  actor_user_id text not null,
  occurred_at timestamptz not null default now(),
  constraint member_role_history_action_valid check (action in ('grant', 'revoke'))
);

comment on table member.member_role_history is 'ロールの付与と剥奪の記録。追記だけで、トリガーが書く。';

create index member_role_history_member_idx on member.member_role_history (member_id, occurred_at desc);

insert into member.permissions (permission_key, description) values
  ('member.read_public',  'Read other members'' public directory entries'),
  ('member.read_private', 'Read members'' private details, including what the university asks for'),
  ('member.review',       'Approve or reject membership applications'),
  ('member.edit',         'Edit another member''s record'),
  ('role.manage',         'Grant and revoke roles'),
  ('event.manage',        'Create and read event announcements'),
  ('reaction.read',       'Read who reacted to an event announcement');

insert into member.app_roles (role_key, display_name, description, is_system) values
  ('member', '部員',   'Held by every active member. Carries directory access and nothing else.', true),
  ('admin',  '管理者', 'Runs the club''s side of the system.', true);

-- 部員は名簿を見られるだけ。管理者はすべての権限を持つ。
insert into member.role_permissions (role_key, permission_key) values ('member', 'member.read_public');
insert into member.role_permissions (role_key, permission_key)
select 'admin', permission_key from member.permissions;

commit;
