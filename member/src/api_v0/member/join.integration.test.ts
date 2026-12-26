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
  joinMemberService,
  listAdminMembersService,
  rejectMemberService,
  updateAdminMemberService,
  updateMemberService,
} from './service'
import { issueMembershipCertificate } from '../../../../community/src/core/membership-certificate'
import { CHECKED_PERMISSIONS } from '../../../../share/permissions'
import { applyAsNewUser, applyMigrations, approveMember, promoteToAdmin } from '../../../../share/testing/migrations'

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

const adminMemberId = '00000000-0000-4000-8000-00000000000a'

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
  memberId: adminMemberId,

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
        await tx.execute(sql.raw('set local role member_app'))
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

// 本物の migration を流し、在籍中の管理者と、ログインしただけの申請者を用意する
const setupWorkflowDatabase = async () => {
  const client = await PGlite.create()
  await applyMigrations(client)
  await applyAsNewUser(client, { userId: admin.id, memberId: adminMemberId })
  await promoteToAdmin(client, admin.id)
  await approveMember(client, admin.id, adminMemberId)
  await client.exec(`
    insert into app_auth."user" (id, name, email, email_verified, created_at, updated_at)
    values ('${applicant.id}', 'Applicant', 'applicant@example.test', true, now(), now());
    insert into member.app_accounts (user_id) values ('${applicant.id}');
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
    const linked = await client.query<{ member_id: string }>(`select member_id from member.app_accounts where user_id = 'test-applicant'`)
    assert.equal(linked.rows[0].member_id, memberId)
    const initialProfileCount = await client.query<{ count: number }>('select count(*)::int as count from member.member_directory_profiles')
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
      `select count(*)::int as count from member.members
       where member_status = '${status}' and member_id <> '${adminMemberId}'`,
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
      set local role member_app;
      select set_config('app.current_user_id', '', true);
      select set_config('app.current_member_id', '', true);
      select set_config('app.current_user_role', '', true);
    `)
    const authUsers = await client.query<{ count: number }>(
      'select count(*)::int as count from app_auth."user"',
    )
    const gradeRows = await client.query<{ count: number }>(
      'select count(*)::int as count from member.grades',
    )
    const memberRows = await client.query<{ count: number }>(
      'select count(*)::int as count from member.members',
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
    await applyMigrations(client)
    await applyAsNewUser(client, { userId: 'user-1', memberId })
    await client.exec(`
      insert into app_auth.session (id, user_id, token, expires_at, created_at, updated_at)
      values ('session-1', 'user-1', 'session-token', now() + interval '1 hour', now(), now());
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
