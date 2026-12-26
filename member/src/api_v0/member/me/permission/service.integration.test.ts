import assert from 'node:assert/strict'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { Hono } from 'hono'
import { sign, verify } from 'hono/jwt'
import { CHECKED_PERMISSIONS } from '../../../../../../share/permissions'
import { applyAsNewUser, applyMigrations, approveMember, promoteToAdmin } from '../../../../../../share/testing/migrations'
import { authMiddleware } from '../../../../core/auth'
import { createRlsDatabase } from '../../../../core/db'
import type { AppContext } from '../../../../core/types'
import { myPermissionRouter } from './router'

const SECRET = 'jwt-secret-that-is-long-enough-for-the-test'
const adminMemberId = '00000000-0000-4000-8000-000000000011'

// 本物の認証ミドルウェアとデータベースを通して、/member/me/permission を呼ぶ
const setUp = async () => {
  const client = await PGlite.create()
  await applyMigrations(client)

  const callAs = async (userId: string, path = '/', method = 'GET') => {
    const app = new Hono<AppContext>()
    app.use(async (c, next) => {
      c.set('db', createRlsDatabase(drizzle(client) as never))
      await next()
    })
    app.use(authMiddleware)
    app.route('/', myPermissionRouter)
    const token = await sign({ id: userId, sid: `session-${userId}` }, SECRET, 'HS256')
    const response = await app.request(path, { method, headers: { Authorization: `Bearer ${token}` } }, { JWT_SECRET: SECRET })
    return { response, body: await response.json() as any }
  }
  const logIn = (userId: string) => client.exec(`
    insert into app_auth.session (id, expires_at, token, created_at, updated_at, user_id)
    values ('session-${userId}', now() + interval '1 day', 'token-${userId}', now(), now(), '${userId}')
  `)
  return { client, callAs, logIn }
}

test('ログインしたばかりの人は、最初に使ったときに登録され、何の権限も持たない', async () => {
  const { client, callAs, logIn } = await setUp()
  try {
    // community がログインを済ませた直後。member 側にはまだ何もない
    await client.exec(`
      insert into app_auth."user" (id, name, email, email_verified, created_at, updated_at)
      values ('newcomer', 'Newcomer', 'newcomer@example.test', true, now(), now())
    `)
    await logIn('newcomer')

    for (let visit = 0; visit < 2; visit += 1) {
      const { response, body } = await callAs('newcomer')
      assert.equal(response.status, 200)
      assert.deepEqual(body, { memberId: null, memberStatus: null, permissions: [] })
    }
    const accounts = await client.query('select user_id, member_id from member.app_accounts')
    assert.deepEqual(accounts.rows, [{ user_id: 'newcomer', member_id: null }])
  } finally {
    await client.close()
  }
})

test('自分の在籍状態と権限が返り、証明書にも今の権限が入る', async () => {
  const { client, callAs, logIn } = await setUp()
  try {
    await applyAsNewUser(client, { userId: 'admin', memberId: adminMemberId })
    await promoteToAdmin(client, 'admin')
    await approveMember(client, 'admin', adminMemberId)
    await logIn('admin')

    const me = await callAs('admin')
    assert.equal(me.body.memberId, adminMemberId)
    assert.equal(me.body.memberStatus, 'active')
    assert.deepEqual(me.body.permissions.sort(), [...CHECKED_PERMISSIONS].sort())

    const issue = async () => {
      const { response, body } = await callAs('admin', '/certificate', 'POST')
      assert.equal(response.status, 200)
      assert.match(response.headers.get('Cache-Control') ?? '', /no-store/, 'どこにも保存させない')
      return await verify(body.certificate, SECRET, 'HS256') as any
    }
    const first = await issue()
    const second = await issue()
    assert.equal(first.sub, 'admin')
    assert.deepEqual(first.permissions.sort(), [...CHECKED_PERMISSIONS].sort())
    assert.notEqual(first.jti, second.jti, '1 枚ずつ番号が違う')

    // ロールが変わると、次の証明書から反映される
    await client.exec(`
      insert into member.app_roles (role_key, display_name) values ('keeper', 'Keeper');
      insert into member.role_permissions (role_key, permission_key) values ('keeper', 'role.manage');
      insert into member.member_roles (member_id, role_key, granted_by_user_id) values ('${adminMemberId}', 'keeper', 'test');
      delete from member.member_roles where member_id = '${adminMemberId}' and role_key = 'admin';
    `)
    assert.deepEqual((await issue()).permissions.sort(), ['member.read_public', 'role.manage'])
  } finally {
    await client.close()
  }
})
