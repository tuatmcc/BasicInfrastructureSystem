import assert from 'node:assert/strict'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { sql } from 'drizzle-orm'
import { sign } from 'hono/jwt'
import { authMiddleware, type appUser } from '../../core/auth'
import { createRlsDatabase } from '../../core/db'
import { errorHandler } from '../../core/error'
import { AdminUpdateMemberSchema, JoinMemberSchema, RejectApplicationSchema, UpdateMemberSchema } from './schema'
import {
  approveMemberService,
  getDirectoryService,
  getMemberService,
  joinMemberService,
  listAdminMembersService,
  rejectMemberService,
  updateAdminMemberService,
  updateMemberService,
} from './service'
import { issueMembershipCertificate } from '../../../../community/src/core/membership-certificate'
import { CHECKED_PERMISSIONS } from '../../../../share/permissions'

type JsonResponse = { body: unknown; status: number }

const JWT_SECRET = 'jwt-secret-that-is-long-enough-for-the-test'

// 参加の証明書。community の本物の処理で発行する
const certify = (userId: string) =>
  issueMembershipCertificate({ userId, displayName: 'Guild Nickname' }, JWT_SECRET)

const applicationInput = {
  name: '申請者 本人',
  grade: 1,
  emergencyContact: '090-0000-0000',
  studentId: 'applicant001',
  studentEmail: 'Applicant@Student.Example',
  insurance: true,
  someAllergy: false,
  allergyDetails: null,
}

const applicant: appUser = {
  id: 'test-applicant',
  name: 'Applicant',
  memberId: null,

  // Not a member yet, so no role grants it anything.
  permissions: [],
}

const admin: appUser = {
  id: 'test-admin',
  name: 'Admin',
  memberId: null,

  permissions: [...CHECKED_PERMISSIONS],
}

const createContext = (
  db: ReturnType<typeof drizzle>,
  currentUser: appUser,
  options: {
    body?: unknown
    params?: Record<string, string>
    query?: Record<string, unknown>
  } = {},
) => {
  const responseHeaders = new Map<string, string>()
  const rlsDatabase = {
    setIdentity: () => {},
    transaction: async <T>(operation: (tx: unknown) => Promise<T>): Promise<T> => {
      return db.transaction(async (tx) => {
        await tx.execute(sql.raw('set local role app_rls'))
        await tx.execute(sql`
          select
            set_config('app.current_user_id', ${currentUser.id}, true),
            set_config('statement_timeout', '15000', true)
        `)
        return operation(tx)
      })
    },
  }
  return {
    context: {
      env: {
        JWT_SECRET,
      },
      req: {
        valid: (target: string) => {
          if (target === 'json') return options.body
          if (target === 'param') return options.params ?? {}
          if (target === 'query') return options.query ?? {}
          throw new Error(`Unexpected validation target: ${target}`)
        },
      },
      get: (key: string) => {
        if (key === 'appUser') return currentUser
        if (key === 'db') return rlsDatabase
        throw new Error(`Unexpected context key: ${key}`)
      },
      header: (name: string, value: string) => responseHeaders.set(name, value),
      json: (body: unknown, status: number): JsonResponse => ({ body, status }),
    },
    responseHeaders,
  }
}

const asResponse = (response: unknown) => response as JsonResponse
const callHandler = (handler: Function, context: unknown) => handler(context, async () => {})

const setupWorkflowDatabase = async () => {
  const client = await PGlite.create()
  await client.exec(`
    create role app_rls;
    grant app_rls to current_user;

    create table grades (
      id integer primary key,
      code text not null unique,
      display_grade text not null unique,
      sort_order smallint not null unique,
      is_active boolean not null default true,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );

    create table members (
      member_id uuid primary key default gen_random_uuid(),
      registered_name text not null,
      grade_id integer not null references grades(id),
      emergency_contact text not null,
      student_id text not null,
      student_email text not null,
      insurance boolean not null default false,
      some_allergy boolean not null default false,
      allergy_details text,
      member_status text not null default 'pending'
        check (member_status in ('pending', 'active', 'rejected', 'withdrawn')),
      application_version integer not null default 1 check (application_version > 0),
      submitted_at timestamptz not null default now(),
      reviewed_at timestamptz,
      reviewed_by_user_id text,
      review_reason text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint members_rejection_reason_required check (
        member_status <> 'rejected' or btrim(coalesce(review_reason, '')) <> ''
      )
    );
    create unique index members_student_id_unique on members(student_id);
    create unique index members_student_email_unique on members(student_email);

    create schema app_auth;
    create table app_auth."user" (
      id text primary key,
      name text not null,
      email text not null unique,
      email_verified boolean not null,
      image text,
      created_at timestamp not null,
      updated_at timestamp not null
    );

    -- Domain-side account record; user_id is a value, not a foreign key.
    create table app_accounts (
      user_id text primary key,
      member_id uuid unique references members(member_id),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );

    create table member_directory_profiles (
      member_id uuid primary key references members(member_id),
      display_name text not null,
      skills text[] not null default array[]::text[],
      interests text[] not null default array[]::text[],
      current_activities text not null default '',
      bio text not null default '',
      directory_visible boolean not null default false,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );

    create table used_membership_certificates (
      certificate_id uuid primary key,
      expires_at timestamptz not null
    );

    create table member_status_history (
      history_id bigint generated always as identity primary key,
      member_id uuid not null references members(member_id),
      from_status text,
      to_status text not null,
      changed_by_user_id text,
      reason text,
      created_at timestamptz not null default now()
    );

    insert into grades(id, code, display_grade, sort_order) values
      (1, 'B1', 'B1', 10),
      (2, 'B2', 'B2', 20);
    insert into app_auth."user"(id, name, email, email_verified, created_at, updated_at) values
      ('test-admin', 'Admin', 'admin@example.test', true, now(), now()),
      ('test-applicant', 'Applicant', 'applicant@example.test', true, now(), now());
    insert into app_accounts(user_id) values ('test-admin'), ('test-applicant');
    create schema app_private;
    create table test_permissions(user_id text, permission_key text);
    insert into test_permissions select 'test-admin', unnest(array['member.read_private','member.review','member.edit','role.manage','event.manage']);
    grant usage on schema app_private to app_rls;
    grant select on test_permissions to app_rls;
    create function app_private.permissions_for(subject_id text) returns text[] language sql as $fn$
      select coalesce(array_agg(permission_key), array[]::text[]) from test_permissions where user_id = subject_id
    $fn$;
    create function app_private.current_member_id() returns uuid language sql as $fn$
      select member_id from app_accounts where user_id = current_setting('app.current_user_id', true)
    $fn$;
    create schema app_api;
    create view app_api.member_directory_entries as
      select
        profile.member_id,
        account.user_id,
        profile.display_name,
        grade.code as grade_code,
        grade.display_grade,
        profile.skills,
        profile.interests,
        profile.current_activities,
        profile.bio
      from member_directory_profiles profile
      join members member on member.member_id = profile.member_id
      join grades grade on grade.id = member.grade_id
      join app_accounts account on account.member_id = member.member_id
      where profile.directory_visible and member.member_status = 'active';

    grant usage on schema public, app_api, app_auth to app_rls;
    grant select on grades to app_rls;
    grant select, insert, update on members, member_directory_profiles to app_rls;
    grant select on app_auth."user" to app_rls;
    grant select, insert, update on app_accounts to app_rls;
    grant select on member_status_history to app_rls;
    grant select, insert, delete on used_membership_certificates to app_rls;
    grant select on app_api.member_directory_entries to app_rls;

    alter table grades enable row level security;
    alter table members enable row level security;
    alter table member_directory_profiles enable row level security;
    alter table app_auth."user" enable row level security;
    alter table app_accounts enable row level security;
    alter table member_status_history enable row level security;

    create policy grades_read on grades for select to app_rls using (
      current_setting('app.current_user_id', true) <> ''
    );
    create policy users_all on app_auth."user" for all to app_rls using (true) with check (true);
    create policy accounts_all on app_accounts for all to app_rls using (true) with check (true);
    create policy members_read on members for select to app_rls using (
      'member.edit' = any(app_private.permissions_for(current_setting('app.current_user_id', true)))
      or member_id = app_private.current_member_id()
    );
    create policy members_insert on members for insert to app_rls with check (
      'member.edit' = any(app_private.permissions_for(current_setting('app.current_user_id', true)))
      or exists (select 1 from app_accounts where user_id = current_setting('app.current_user_id', true) and member_id is null)
    );
    create policy members_update on members for update to app_rls using (
      'member.edit' = any(app_private.permissions_for(current_setting('app.current_user_id', true)))
      or member_id = app_private.current_member_id()
    ) with check (
      'member.edit' = any(app_private.permissions_for(current_setting('app.current_user_id', true)))
      or member_id = app_private.current_member_id()
    );
    create policy profiles_read on member_directory_profiles for select to app_rls using (
      'member.edit' = any(app_private.permissions_for(current_setting('app.current_user_id', true)))
      or member_id = app_private.current_member_id()
    );
    create policy profiles_insert on member_directory_profiles for insert to app_rls with check (
      'member.edit' = any(app_private.permissions_for(current_setting('app.current_user_id', true)))
    );
    create policy profiles_update on member_directory_profiles for update to app_rls using (
      'member.edit' = any(app_private.permissions_for(current_setting('app.current_user_id', true)))
      or member_id = app_private.current_member_id()
    ) with check (
      'member.edit' = any(app_private.permissions_for(current_setting('app.current_user_id', true)))
      or member_id = app_private.current_member_id()
    );
    create policy history_read on member_status_history for select to app_rls using (
      'member.edit' = any(app_private.permissions_for(current_setting('app.current_user_id', true)))
      or member_id = app_private.current_member_id()
    );
  `)
  return { client, db: drizzle(client) }
}

test('membership application uses one versioned row through reject, resubmit, approval, self edit, and ledgers', async () => {
  const { client, db } = await setupWorkflowDatabase()
  try {
    const joinContext = createContext(db, applicant, {
      body: { ...applicationInput, membershipCertificate: await certify(applicant.id) },
    })
    const created = asResponse(await callHandler(joinMemberService, joinContext.context as never))
    assert.equal(created.status, 201)
    assert.equal(joinContext.responseHeaders.get('Cache-Control'), 'private, no-store, max-age=0')
    const pending = created.body as { memberId: string; memberStatus: string; applicationVersion: number; studentId: string; studentEmail: string }
    assert.equal(pending.memberStatus, 'pending')
    assert.equal(pending.applicationVersion, 1)
    assert.equal(pending.studentId, 'APPLICANT001')
    assert.equal(pending.studentEmail, 'applicant@student.example')
    const memberId = pending.memberId

    await client.exec('reset role')
    const linked = await client.query<{ member_id: string }>(`select member_id from app_accounts where user_id = 'test-applicant'`)
    assert.equal(linked.rows[0].member_id, memberId)
    const initialProfileCount = await client.query<{ count: number }>('select count(*)::int as count from member_directory_profiles')
    assert.equal(initialProfileCount.rows[0].count, 0)

    const linkedApplicant = { ...applicant, memberId }
    const editedPending = asResponse(await callHandler(updateMemberService, createContext(db, linkedApplicant, {
      body: {
        expectedVersion: 1,
        name: '申請者 更新',
        studentId: 'applicant002',
        studentEmail: 'updated@student.example',
      },
    }).context as never))
    assert.equal(editedPending.status, 200)
    assert.equal((editedPending.body as { applicationVersion: number }).applicationVersion, 2)

    const forbiddenLedger = asResponse(await callHandler(listAdminMembersService, createContext(db, linkedApplicant, {
      query: { limit: 50 },
    }).context as never))
    assert.equal(forbiddenLedger.status, 403)

    const staleReject = asResponse(await callHandler(rejectMemberService, createContext(db, admin, {
      params: { id: memberId },
      body: { expectedVersion: 1, reason: '不足' },
    }).context as never))
    assert.equal(staleReject.status, 409)

    const rejected = asResponse(await callHandler(rejectMemberService, createContext(db, admin, {
      params: { id: memberId },
      body: { expectedVersion: 2, reason: '活動内容を追記してください' },
    }).context as never))
    assert.equal(rejected.status, 200)
    assert.deepEqual(
      (({ memberStatus, applicationVersion, reviewReason }) => ({ memberStatus, applicationVersion, reviewReason }))(
        rejected.body as { memberStatus: string; applicationVersion: number; reviewReason: string },
      ),
      { memberStatus: 'rejected', applicationVersion: 3, reviewReason: '活動内容を追記してください' },
    )

    const staleResubmit = asResponse(await callHandler(joinMemberService, createContext(db, linkedApplicant, {
      body: { ...applicationInput, expectedVersion: 2, membershipCertificate: await certify(applicant.id) },
    }).context as never))
    assert.equal(staleResubmit.status, 409)
    const resubmitted = asResponse(await callHandler(joinMemberService, createContext(db, linkedApplicant, {
      body: {
        ...applicationInput,
        name: '再申請 本人',
        expectedVersion: 3,
        membershipCertificate: await certify(applicant.id),
      },
    }).context as never))
    assert.equal(resubmitted.status, 200)
    assert.equal((resubmitted.body as { memberId: string }).memberId, memberId)
    assert.equal((resubmitted.body as { memberStatus: string }).memberStatus, 'pending')
    assert.equal((resubmitted.body as { applicationVersion: number }).applicationVersion, 4)

    const membershipCertificate = await certify(applicant.id)
    const staleApprove = asResponse(await callHandler(approveMemberService, createContext(db, admin, {
      params: { id: memberId },
      body: { expectedVersion: 3, membershipCertificate },
    }).context as never))
    assert.equal(staleApprove.status, 409)

    // 版が古くて断られたときは、証明書を使っていない。同じ証明書でそのまま承認できる
    const approved = asResponse(await callHandler(approveMemberService, createContext(db, admin, {
      params: { id: memberId },
      body: { expectedVersion: 4, membershipCertificate },
    }).context as never))
    assert.equal(approved.status, 200)
    const active = approved.body as {
      memberStatus: string
      applicationVersion: number
      directoryProfile: { displayName: string }
    }
    assert.equal(active.memberStatus, 'active')
    assert.equal(active.applicationVersion, 5)
    assert.equal(active.directoryProfile.displayName, 'Guild Nickname')

    const duplicateApproval = asResponse(await callHandler(approveMemberService, createContext(db, admin, {
      params: { id: memberId },
      body: { expectedVersion: 4, membershipCertificate: await certify(applicant.id) },
    }).context as never))
    assert.equal(duplicateApproval.status, 409)

    const forbiddenIdentityEdit = asResponse(await callHandler(updateMemberService, createContext(db, linkedApplicant, {
      body: { expectedVersion: 5, name: '承認後の改名' },
    }).context as never))
    assert.equal(forbiddenIdentityEdit.status, 400)

    const selfUpdated = asResponse(await callHandler(updateMemberService, createContext(db, linkedApplicant, {
      body: {
        expectedVersion: 5,
        grade: 2,
        emergencyContact: '080-1111-2222',
        insurance: false,
        someAllergy: true,
        allergyDetails: 'そば',
        displayName: '公開名',
        skills: ['TypeScript'],
        interests: ['Robotics'],
        currentActivities: 'ロボット製作',
        bio: '自己紹介',
      },
    }).context as never))
    assert.equal(selfUpdated.status, 200)
    assert.equal((selfUpdated.body as { applicationVersion: number }).applicationVersion, 6)
    assert.equal((selfUpdated.body as { name: string }).name, '再申請 本人')
    assert.equal((selfUpdated.body as { directoryProfile: { displayName: string } }).directoryProfile.displayName, '公開名')

    const directoryContext = createContext(db, { ...linkedApplicant, permissions: ['member.read_public'] })
    const directory = asResponse(await callHandler(getDirectoryService, directoryContext.context as never))
    assert.equal(directory.status, 200)
    const directoryRow = (directory.body as Array<Record<string, unknown>>)[0]
    assert.deepEqual(Object.keys(directoryRow).sort(), [
      'bio', 'currentActivities', 'displayGrade', 'displayName',
      'gradeCode', 'interests', 'memberId', 'skills', 'userId',
    ])
    assert.equal(directoryRow.studentId, undefined)
    assert.equal(directoryRow.studentEmail, undefined)

    const adminUpdated = asResponse(await callHandler(updateAdminMemberService, createContext(db, admin, {
      params: { id: memberId },
      body: {
        expectedVersion: 6,
        name: '管理者修正氏名',
        studentId: 'adminfixed001',
        studentEmail: 'AdminFixed@Student.Example',
      },
    }).context as never))
    assert.equal(adminUpdated.status, 200)
    assert.equal((adminUpdated.body as { applicationVersion: number }).applicationVersion, 7)

    const ledgerContext = createContext(db, admin, { query: { limit: 50 } })
    const ledger = asResponse(await callHandler(listAdminMembersService, ledgerContext.context as never))
    assert.equal(ledger.status, 200)
    assert.equal(ledgerContext.responseHeaders.get('Cache-Control'), 'private, no-store, max-age=0')
    const ledgerRow = (ledger.body as { items: Array<{ studentId: string; studentEmail: string }> }).items[0]
    assert.equal(ledgerRow.studentId, 'ADMINFIXED001')
    assert.equal(ledgerRow.studentEmail, 'adminfixed@student.example')

    const withdrawn = asResponse(await callHandler(updateAdminMemberService, createContext(db, admin, {
      params: { id: memberId },
      body: {
        expectedVersion: 7,
        memberStatus: 'withdrawn',
        reason: '退部処理',
      },
    }).context as never))
    assert.equal(withdrawn.status, 200)
    assert.equal((withdrawn.body as { memberStatus: string }).memberStatus, 'withdrawn')
    assert.equal((withdrawn.body as { applicationVersion: number }).applicationVersion, 8)
  } finally {
    await client.close()
  }
})

test('参加の証明書がなければ、申請も承認もできない', async () => {
  const { client, db } = await setupWorkflowDatabase()
  const countOf = async (status: string) => {
    await client.exec('reset role')
    const result = await client.query<{ count: number }>(
      `select count(*)::int as count from members where member_status = '${status}'`,
    )
    return result.rows[0].count
  }
  const join = async (membershipCertificate: string) => asResponse(await callHandler(joinMemberService, createContext(db, applicant, {
    body: { ...applicationInput, membershipCertificate },
  }).context as never))
  try {
    // 他人（管理者）の証明書では申請できない
    const refusedJoin = await join(await certify(admin.id))
    assert.deepEqual([refusedJoin.status, (refusedJoin.body as { code: string }).code], [428, 'membership_certificate_invalid'])
    assert.equal(await countOf('pending'), 0)

    const used = await certify(applicant.id)
    const { memberId } = (await join(used)).body as { memberId: string }

    // 承認する管理者の証明書や、申請のときに使った証明書では承認できない。要るのは申請した人の新しい証明書
    for (const membershipCertificate of [await certify(admin.id), used]) {
      const refusedApproval = asResponse(await callHandler(approveMemberService, createContext(db, admin, {
        params: { id: memberId },
        body: { expectedVersion: 1, membershipCertificate },
      }).context as never))
      assert.equal(refusedApproval.status, 428)
    }
    assert.equal(await countOf('active'), 0)
  } finally {
    await client.close()
  }
})

test('empty RLS context can use auth tables but cannot read business data', async () => {
  const { client } = await setupWorkflowDatabase()
  try {
    await client.exec(`
      begin;
      set local role app_rls;
      select set_config('app.current_user_id', '', true);
      select set_config('app.current_member_id', '', true);
      select set_config('app.current_user_role', '', true);
    `)
    const authUsers = await client.query<{ count: number }>(
      'select count(*)::int as count from app_auth."user"',
    )
    const gradeRows = await client.query<{ count: number }>(
      'select count(*)::int as count from grades',
    )
    const memberRows = await client.query<{ count: number }>(
      'select count(*)::int as count from members',
    )
    assert.equal(authUsers.rows[0].count, 2)
    assert.equal(gradeRows.rows[0].count, 0)
    assert.equal(memberRows.rows[0].count, 0)
  } finally {
    await client.exec('rollback')
    await client.close()
  }
})

test('rejection schema requires a non-blank reason', () => {
  assert.equal(RejectApplicationSchema.safeParse({ expectedVersion: 1, reason: '  ' }).success, false)
  assert.equal(RejectApplicationSchema.safeParse({ expectedVersion: 1, reason: '不足項目あり' }).success, true)
})

test('self and admin update schemas reject internal IDs and timestamps, and self cannot manage visibility', () => {
  assert.equal(JoinMemberSchema.safeParse({ ...applicationInput, membershipCertificate: 'certificate', memberStatus: 'active' }).success, false)
  assert.equal(UpdateMemberSchema.safeParse({ expectedVersion: 1, memberId: crypto.randomUUID() }).success, false)
  assert.equal(UpdateMemberSchema.safeParse({ expectedVersion: 1, createdAt: new Date().toISOString() }).success, false)
  assert.equal(UpdateMemberSchema.safeParse({ expectedVersion: 1, directoryVisible: false }).success, false)
  assert.equal(AdminUpdateMemberSchema.safeParse({ expectedVersion: 1, memberId: crypto.randomUUID() }).success, false)
  assert.equal(AdminUpdateMemberSchema.safeParse({ expectedVersion: 1, updatedAt: new Date().toISOString() }).success, false)
})

test('internal errors are logged without exposing details to API clients', async () => {
  const internalError = new Error('sensitive database detail')
  const loggedErrors: unknown[][] = []
  const originalConsoleError = console.error
  console.error = (...values: unknown[]) => loggedErrors.push(values)
  try {
    const response = await errorHandler(internalError, {
      json: (body: unknown, status: number): JsonResponse => ({ body, status }),
    } as never)
    assert.deepEqual(asResponse(response), { body: { error: 'Internal Server Error' }, status: 500 })
    assert.deepEqual(loggedErrors, [['Unhandled Exception:', internalError]])
  } finally {
    console.error = originalConsoleError
  }
})

test('development auth reloads memberId and downstream failures remain server errors', async () => {
  const client = await PGlite.create()
  try {
    const memberId = '22222222-2222-4222-8222-222222222222'
    await client.exec(`
      create role app_rls;
      create table members (member_id uuid primary key);
      create schema app_auth;
      create table app_auth."user" (
        id text primary key,
        name text not null
      );
      create table app_accounts (
        user_id text primary key,
        member_id uuid references members(member_id)
      );
      create table app_auth.session (
        id text primary key,
        user_id text not null references app_auth."user"(id),
        expires_at timestamp not null
      );
      create table app_roles (role_key text primary key);
      create table permissions (permission_key text primary key);
      create table role_permissions (
        role_key text not null references app_roles(role_key),
        permission_key text not null references permissions(permission_key),
        primary key (role_key, permission_key)
      );
      create table member_roles (
        member_id uuid not null references members(member_id),
        role_key text not null references app_roles(role_key),
        primary key (member_id, role_key)
      );
      create schema app_private;
      grant usage on schema app_private to app_rls;
      create function app_private.permissions_for(subject_id text) returns text[] language sql as $fn$
        select coalesce(array_agg(distinct rp.permission_key), array[]::text[])
        from app_accounts a join member_roles mr on mr.member_id = a.member_id
        join role_permissions rp on rp.role_key = mr.role_key where a.user_id = subject_id
      $fn$;
      insert into members values ('${memberId}');
      insert into app_auth."user" values ('user-1', 'test-user');
      insert into app_accounts values ('user-1', '${memberId}');
      insert into app_auth.session values ('session-1', 'user-1', now() + interval '1 hour');
      grant app_rls to current_user;
      grant usage on schema app_auth to app_rls;
      grant select on app_auth."user", app_auth.session to app_rls;
      grant select on app_accounts to app_rls;
      grant select on member_roles, role_permissions to app_rls;
      set role app_rls;
    `)
    const db = createRlsDatabase(drizzle(client) as never)
    let captured: appUser | undefined
    const baseContext = {
      env: { NODE_ENV: 'development', DEV_USER_ID: 'user-1' },
      req: { url: 'http://localhost:8788/api/v0/member/me', header: () => undefined },
      get: (key: string) => key === 'db' ? db : undefined,
      set: (_key: string, value: appUser) => { captured = value },
      json: (body: unknown, status: number): JsonResponse => ({ body, status }),
    }
    await authMiddleware(baseContext as never, async () => {})
    assert.equal(captured?.memberId, memberId)

    const secret = 'test-secret-at-least-32-characters-long'
    const token = await sign({ id: 'user-1', sid: 'session-1' }, secret, 'HS256')
    await assert.rejects(
      authMiddleware({
        ...baseContext,
        env: { NODE_ENV: 'production', JWT_SECRET: secret },
        req: { header: (name: string) => name === 'Authorization' ? `Bearer ${token}` : undefined },
      } as never, async () => { throw new Error('downstream database failure') }),
      /downstream database failure/,
    )

    // A deployment that still carries NODE_ENV=development must verify tokens
    // rather than serve every request as DEV_USER_ID.
    const deployed = await authMiddleware({
      ...baseContext,
      req: {
        url: 'https://member.example.com/api/v0/member/me',
        header: () => undefined,
        raw: { headers: new Headers() },
      },
      json: (body: unknown, status: number): JsonResponse => ({ body, status }),
    } as never, async () => {
      throw new Error('the development bypass must not run on a deployed hostname')
    }) as unknown as JsonResponse
    assert.equal(deployed.status, 401)
  } finally {
    await client.close()
  }
})

test('membership mutations cannot return private details without the read permission', async () => {
  for (const handler of [approveMemberService, rejectMemberService, updateAdminMemberService]) {
    const response = asResponse(await callHandler(handler, {
      get: (key: string) => {
        assert.equal(key, 'appUser', 'permission rejection must precede database access')
        return { ...applicant, permissions: ['member.review', 'member.edit'] }
      },
      header: () => {},
      json: (body: unknown, status: number) => ({ body, status }),
    }))
    assert.equal(response.status, 403)
  }
})
