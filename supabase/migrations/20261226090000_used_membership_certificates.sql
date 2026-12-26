-- 使い終わった、参加の証明書の番号（docs/aidlc/components.md 2.4）
--
-- 参加の証明書は、1 回使ったら無効にする。member が、使われた番号をここに記録する。
-- 期限が切れた証明書はどのみち使えないので、その番号は消してよい。
begin;

create table public.used_membership_certificates (
  certificate_id uuid primary key,
  expires_at timestamptz not null
);

create index used_membership_certificates_expires_at_idx
  on public.used_membership_certificates (expires_at);

-- 個人情報も権限も持たないので、RLS では絞らない
grant select, insert, delete on public.used_membership_certificates to app_rls;
alter table public.used_membership_certificates enable row level security;
alter table public.used_membership_certificates force row level security;
create policy used_membership_certificates_app on public.used_membership_certificates
  for all to app_rls using (true) with check (true);

commit;
