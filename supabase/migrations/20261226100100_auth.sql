-- 2. ログイン（Better Auth）の表
--
-- 列は Better Auth が決めたもの。業務の列は足さない（docs/aidlc/requirements.md C-2）。
-- 業務の表とは外部キーでつながない。ログインの仕組みを別のデータベースへ移せるようにするため。
begin;

create table app_auth."user" (
  id text primary key,
  name text not null,
  email text not null unique,
  email_verified boolean not null,
  image text,
  created_at timestamp not null,
  updated_at timestamp not null
);

comment on table app_auth."user" is 'ログインする人。部員かどうかや権限は、ここには持たない。';

create table app_auth.session (
  id text primary key,
  expires_at timestamp not null,
  token text not null unique,
  created_at timestamp not null,
  updated_at timestamp not null,
  ip_address text,
  user_agent text,
  user_id text not null references app_auth."user"(id) on delete cascade
);

create index session_user_id_expires_at_idx on app_auth.session (user_id, expires_at desc);
create index session_expires_at_idx on app_auth.session (expires_at);

create table app_auth.account (
  id text primary key,
  account_id text not null,
  provider_id text not null,
  user_id text not null references app_auth."user"(id) on delete cascade,
  access_token text,
  refresh_token text,
  id_token text,
  access_token_expires_at timestamp,
  refresh_token_expires_at timestamp,
  scope text,
  password text,
  created_at timestamp not null,
  updated_at timestamp not null,
  constraint account_provider_account_unique unique (provider_id, account_id)
);

create index account_user_id_idx on app_auth.account (user_id);

create table app_auth.verification (
  id text primary key,
  identifier text not null,
  value text not null,
  expires_at timestamp not null,
  created_at timestamp,
  updated_at timestamp
);

create index verification_identifier_expires_at_idx on app_auth.verification (identifier, expires_at);

-- 書き込むのは、Better Auth が動く community だけ。
grant select, insert, update, delete
  on app_auth."user", app_auth.session, app_auth.account, app_auth.verification
  to community_app;

-- member は、ログインが有効かを確かめるために必要な列だけを読める。
-- メールアドレスや、Discord のトークン（account）は読めない。U-11 で、この読み取りもなくす。
grant select (id, name) on app_auth."user" to member_app;
grant select (id, user_id, expires_at) on app_auth.session to member_app;

alter table app_auth."user" enable row level security;
alter table app_auth."user" force row level security;
alter table app_auth.session enable row level security;
alter table app_auth.session force row level security;
alter table app_auth.account enable row level security;
alter table app_auth.account force row level security;
alter table app_auth.verification enable row level security;
alter table app_auth.verification force row level security;

-- 誰がログインしたかを調べる前に読む表なので、RLS では絞らない。
create policy user_app_backend on app_auth."user" for all to community_app using (true) with check (true);
create policy session_app_backend on app_auth.session for all to community_app using (true) with check (true);
create policy account_app_backend on app_auth.account for all to community_app using (true) with check (true);
create policy verification_app_backend on app_auth.verification for all to community_app using (true) with check (true);

create policy user_member_read on app_auth."user" for select to member_app using (true);
create policy session_member_read on app_auth.session for select to member_app using (true);

commit;
