// ログインの証明書（docs/aidlc/components.md 2.4）の決まりを、認証ミドルウェアを通して確かめる。
// 発行は community の本物の処理を使い、両サービスの約束が食い違っていないことも一緒に確かめる。
import assert from 'node:assert/strict'
import test from 'node:test'
import { Hono } from 'hono'
import { sign } from 'hono/jwt'
import { issueLoginCertificate } from '../../../community/src/core/login-certificate'
import { LOGIN_CERTIFICATE_HEADER } from '../../../share/login-certificate'
import { authMiddleware } from './auth'
import type { AppContext } from './types'

const SECRET = 'jwt-secret-that-is-long-enough-for-the-test'

// alice のログイン用トークンを付けて呼ぶ。証明書を確かめ終えると、データベースから部員の情報を読もうとする。
const callAsAlice = async (certificate?: string) => {
  const app = new Hono<AppContext>()
  app.use(async (c, next) => {
    c.set('db', {
      setIdentity: () => {},
      transaction: async () => ({ id: 'alice', memberId: null, permissions: [] }),
    } as never)
    await next()
  })
  app.use(authMiddleware)
  app.get('/', (c) => c.json({ userId: c.get('appUser').id }))

  const token = await sign({ id: 'alice', sid: 'session-1' }, SECRET, 'HS256')
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
  if (certificate) headers[LOGIN_CERTIFICATE_HEADER] = certificate
  const response = await app.request('/', { headers }, { JWT_SECRET: SECRET })
  return { status: response.status, body: await response.json() as Record<string, unknown> }
}

test('有効な証明書は、期限まで何度でも使える', async () => {
  const certificate = await issueLoginCertificate('alice', SECRET)
  for (let use = 0; use < 2; use += 1) {
    assert.deepEqual(await callAsAlice(certificate), { status: 200, body: { userId: 'alice' } })
  }
})

test('使えない証明書は、もらい直せるとわかるエラー（428）で断る', async () => {
  const inOneMinute = Math.floor(Date.now() / 1000) + 60
  const refused: Record<string, string> = {
    '期限が切れている': await issueLoginCertificate('alice', SECRET, new Date(Date.now() - 61_000)),
    '他人のもの': await issueLoginCertificate('bob', SECRET),
    '違う鍵で署名した': await issueLoginCertificate('alice', 'another-secret-that-is-long-enough'),
    'ログイン用トークン': await sign({ id: 'alice', sid: 'session-1', sub: 'alice', exp: inOneMinute }, SECRET, 'HS256'),
    '権限の証明書': await sign({ kind: 'permission', sub: 'alice', exp: inOneMinute }, SECRET, 'HS256'),
    '期限がない': await sign({ kind: 'login', sub: 'alice' }, SECRET, 'HS256'),
    '証明書の形をしていない': 'not-a-certificate',
  }
  for (const [reason, certificate] of Object.entries(refused)) {
    const { status, body } = await callAsAlice(certificate)
    assert.deepEqual([status, body.code], [428, 'login_certificate_invalid'], reason)
  }

  const missing = await callAsAlice()
  assert.deepEqual([missing.status, missing.body.code], [428, 'login_certificate_required'])
})
