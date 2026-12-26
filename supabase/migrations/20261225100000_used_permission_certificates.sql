-- 使い終わった権限の証明書の番号（docs/aidlc/components.md 2.4）
--
-- 権限の証明書は、1 回使ったら無効にする。community が、使われた番号をここに記録する。
-- 期限が切れた証明書はどのみち使えないので、その番号は消してよい。
begin;

create table public.used_permission_certificates (
  certificate_id uuid primary key,
  expires_at timestamptz not null
);

create index used_permission_certificates_expires_at_idx
  on public.used_permission_certificates (expires_at);

-- 個人情報も権限も持たないので、RLS では絞らない
grant select, insert, delete on public.used_permission_certificates to app_rls;
alter table public.used_permission_certificates enable row level security;
alter table public.used_permission_certificates force row level security;
create policy used_permission_certificates_app on public.used_permission_certificates
  for all to app_rls using (true) with check (true);

commit;
