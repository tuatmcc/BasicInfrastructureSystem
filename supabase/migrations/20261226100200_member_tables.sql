-- 3. 部員の表
begin;

-- 学年。選択肢は固定で、変えるときは migration で変える。
create table member.grades (
  id integer primary key,
  code text not null unique,
  display_grade text not null unique,
  sort_order smallint not null unique,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grades_code_not_blank check (btrim(code) <> ''),
  constraint grades_display_not_blank check (btrim(display_grade) <> '')
);

insert into member.grades (id, code, display_grade, sort_order) values
  (1, 'B1', 'B1', 10),
  (2, 'B2', 'B2', 20),
  (3, 'B3', 'B3', 30),
  (4, 'B4', 'B4', 40),
  (5, 'M1', 'M1', 50),
  (6, 'M2', 'M2', 60),
  (7, 'D1', 'D1', 70),
  (8, 'D2', 'D2', 80),
  (9, 'D3', 'D3', 90),
  (10, 'OB_OG', 'OB/OG', 100),
  (11, 'OTHER', 'その他', 110);

-- 部員。入部の申請もこの表の 1 行で、状態（member_status）が
-- pending（申請中）→ active（在籍）/ rejected（却下）→ withdrawn（退部）と変わる。
-- 状態をどう変えてよいかは 6. member_rules が決める。
create table member.members (
  member_id uuid primary key default gen_random_uuid(),
  registered_name text not null,
  grade_id integer not null references member.grades(id) on delete restrict,
  emergency_contact text not null,
  student_id text not null,
  student_email text not null,
  insurance boolean not null default false,
  some_allergy boolean not null default false,
  allergy_details text,
  member_status text not null default 'pending',
  -- 更新のたびに 1 増える。同時に編集されたことに気づくために使う
  application_version integer not null default 1,
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by_user_id text,
  review_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint members_registered_name_format check (
    registered_name = btrim(registered_name)
    and char_length(registered_name) between 1 and 200
  ),
  constraint members_emergency_contact_format check (
    emergency_contact = btrim(emergency_contact)
    and char_length(emergency_contact) between 1 and 500
  ),
  constraint members_student_id_normalized check (
    student_id = upper(btrim(student_id))
    and char_length(student_id) between 1 and 64
  ),
  constraint members_student_email_normalized check (
    student_email = lower(btrim(student_email))
    and char_length(student_email) <= 320
    and student_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  ),
  constraint members_allergy_details_length check (
    allergy_details is null or char_length(allergy_details) <= 2000
  ),
  constraint members_status_valid check (
    member_status in ('pending', 'active', 'rejected', 'withdrawn')
  ),
  constraint members_application_version_positive check (application_version > 0),
  constraint members_rejection_reason_required check (
    member_status <> 'rejected' or btrim(coalesce(review_reason, '')) <> ''
  ),
  constraint members_review_timestamp_required check (
    member_status not in ('active', 'rejected') or reviewed_at is not null
  )
);

comment on table member.members is '部員の個人情報と、入部申請の状態。';
comment on column member.members.reviewed_by_user_id is
  '審査した人の ID の控え。ログインの表は別のデータベースへ移すことがあるので、外部キーにしない。';

-- 却下・退部した人の行も残るので、同じ学籍番号でもう 1 行は作れない（同じ行を直して再申請する）。
create unique index members_student_id_unique on member.members (student_id);
create unique index members_student_email_unique on member.members (student_email);
create index members_grade_id_idx on member.members (grade_id);
create index members_status_submitted_idx on member.members (member_status, submitted_at desc, member_id);
create index members_reviewed_by_user_id_idx on member.members (reviewed_by_user_id);

-- ログインした人と、部員の対応。申請するまでは member_id が空。
create table member.app_accounts (
  user_id text primary key,
  member_id uuid unique references member.members(member_id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint app_accounts_user_id_not_blank check (btrim(user_id) <> '')
);

comment on table member.app_accounts is 'ログインした人（user_id）と部員（member_id）の対応。';
comment on column member.app_accounts.user_id is
  'ログインの仕組みが発行した ID。別のデータベースへ移せるよう、外部キーにしない。';

create index app_accounts_member_id_idx on member.app_accounts (member_id);

-- 名簿に出すプロフィール。ほかの部員に見せてよい情報だけを持つ。
create table member.member_directory_profiles (
  member_id uuid primary key references member.members(member_id) on delete cascade,
  display_name text not null,
  skills text[] not null default array[]::text[],
  interests text[] not null default array[]::text[],
  current_activities text not null default '',
  bio text not null default '',
  directory_visible boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint member_directory_display_name_format check (
    display_name = btrim(display_name)
    and char_length(display_name) between 1 and 100
  ),
  constraint member_directory_skills_limit check (cardinality(skills) <= 30),
  constraint member_directory_interests_limit check (cardinality(interests) <= 30),
  constraint member_directory_activities_length check (char_length(current_activities) <= 2000),
  constraint member_directory_bio_length check (char_length(bio) <= 2000)
);

comment on table member.member_directory_profiles is '名簿に出すプロフィール。ほかの部員に見せてよい情報だけを持つ。';

-- 状態がいつ、誰によって変わったかの記録。トリガーだけが書く（6. member_rules）。
create table member.member_status_history (
  history_id bigint generated always as identity primary key,
  -- 記録がある部員は消せない
  member_id uuid not null references member.members(member_id) on delete restrict,
  from_status text,
  to_status text not null,
  changed_by_user_id text not null,
  reason text,
  created_at timestamptz not null default now(),
  constraint member_status_history_from_valid check (
    from_status is null or from_status in ('pending', 'active', 'rejected', 'withdrawn')
  ),
  constraint member_status_history_to_valid check (
    to_status in ('pending', 'active', 'rejected', 'withdrawn')
  ),
  constraint member_status_history_reason_length check (
    reason is null or char_length(reason) <= 2000
  )
);

comment on column member.member_status_history.changed_by_user_id is
  '変更した人の ID の控え。アカウントを消しても記録が残るよう、外部キーにしない。';

create index member_status_history_member_created_idx on member.member_status_history (member_id, created_at desc);
create index member_status_history_to_status_created_idx on member.member_status_history (to_status, created_at desc);
create index member_status_history_changed_by_idx on member.member_status_history (changed_by_user_id);

-- 使い終わった、参加の証明書の番号（docs/aidlc/components.md 2.4）。
-- 参加の証明書は、1 回使ったら無効にする。member が、使われた番号をここに記録する。
-- 期限が切れた証明書はどのみち使えないので、その番号は消してよい。
create table member.used_membership_certificates (
  certificate_id uuid primary key,
  expires_at timestamptz not null
);

create index used_membership_certificates_expires_at_idx
  on member.used_membership_certificates (expires_at);

create trigger grades_set_updated_at
  before update on member.grades
  for each row execute function app_private.set_updated_at();
create trigger members_set_updated_at
  before update on member.members
  for each row execute function app_private.set_updated_at();
create trigger member_directory_profiles_set_updated_at
  before update on member.member_directory_profiles
  for each row execute function app_private.set_updated_at();

commit;
