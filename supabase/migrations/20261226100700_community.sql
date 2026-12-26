-- 8. コミュニティ（Discord）の表
begin;

-- ログインした人と、コミュニティ側のアカウントの対応
create table community.community_identities (
  identity_id uuid primary key default gen_random_uuid(),
  user_id text not null,
  auth_account_id text not null unique,
  provider text not null,
  provider_account_id text not null,
  username text not null,
  provider_display_name text,
  avatar_url text,
  oauth_verified_at timestamptz not null,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint community_identities_provider_not_blank check (btrim(provider) <> ''),
  constraint community_identities_account_not_blank check (btrim(provider_account_id) <> ''),
  constraint community_identities_username_not_blank check (btrim(username) <> ''),
  constraint community_identities_user_provider_unique unique (user_id, provider),
  constraint community_identities_provider_account_unique unique (provider, provider_account_id)
);

comment on column community.community_identities.user_id is
  'ログインの仕組みが発行した ID の控え。別のデータベースへ移せるよう、外部キーにしない。';
comment on column community.community_identities.auth_account_id is
  'ログインの仕組みが持つアカウントの ID の控え。同じ理由で、外部キーにしない。';

create index community_identities_user_id_idx on community.community_identities (user_id);

-- サーバーに参加しているかを、最後に確かめた結果
create table community.community_memberships (
  identity_id uuid not null references community.community_identities(identity_id) on delete cascade,
  community_id text not null,
  membership_status text not null default 'unknown',
  nickname text,
  role_ids text[] not null default array[]::text[],
  role_names text[] not null default array[]::text[],
  verified_at timestamptz,
  last_checked_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (identity_id, community_id),
  constraint community_memberships_community_not_blank check (btrim(community_id) <> ''),
  constraint community_memberships_status_valid check (
    membership_status in ('member', 'not_member', 'unknown')
  ),
  constraint community_memberships_member_verified check (
    membership_status <> 'member' or verified_at is not null
  )
);

create index community_memberships_community_status_idx
  on community.community_memberships (community_id, membership_status);

-- Discord に送ったイベントの通知。リアクションを集めるときに使う
create table community.event_messages (
  id uuid primary key default gen_random_uuid(),
  channel_id text not null,
  message_id text not null unique,
  content text not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 使い終わった、権限の証明書の番号（docs/aidlc/components.md 2.4）。
-- 権限の証明書は、1 回使ったら無効にする。community が、使われた番号をここに記録する。
-- 期限が切れた証明書はどのみち使えないので、その番号は消してよい。
create table community.used_permission_certificates (
  certificate_id uuid primary key,
  expires_at timestamptz not null
);

create index used_permission_certificates_expires_at_idx
  on community.used_permission_certificates (expires_at);

create trigger community_identities_set_updated_at
  before update on community.community_identities
  for each row execute function app_private.set_updated_at();
create trigger community_memberships_set_updated_at
  before update on community.community_memberships
  for each row execute function app_private.set_updated_at();

-- 部員の個人情報も権限も持たない表なので、RLS では絞らない。判定は API が行う（docs/aidlc/components.md 3.6）。
grant select, insert, update on community.community_identities, community.community_memberships to community_app;
grant select, insert, update, delete on community.event_messages to community_app;
grant select, insert, delete on community.used_permission_certificates to community_app;

alter table community.community_identities enable row level security;
alter table community.community_identities force row level security;
alter table community.community_memberships enable row level security;
alter table community.community_memberships force row level security;
alter table community.event_messages enable row level security;
alter table community.event_messages force row level security;
alter table community.used_permission_certificates enable row level security;
alter table community.used_permission_certificates force row level security;

create policy community_identities_app on community.community_identities for all to community_app using (true) with check (true);
create policy community_memberships_app on community.community_memberships for all to community_app using (true) with check (true);
create policy event_messages_app on community.event_messages for all to community_app using (true) with check (true);
create policy used_permission_certificates_app on community.used_permission_certificates
  for all to community_app using (true) with check (true);

commit;
