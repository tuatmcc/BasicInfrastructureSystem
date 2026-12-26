// 参加の証明書（docs/aidlc/components.md 2.4）の決まりを確かめる。
// 発行は community の本物の処理を使い、両サービスの約束が食い違っていないことも一緒に確かめる。
import assert from 'node:assert/strict'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { sign } from 'hono/jwt'
import { issueMembershipCertificate } from '../../../community/src/core/membership-certificate'
import { applyMigrations } from '../../../share/testing/migrations'
import { createRlsDatabase } from './db'
import { redeemMembershipCertificate } from './membership-certificate'

const SECRET = 'jwt-secret-that-is-long-enough-for-the-test'
const alice = { userId: 'alice', displayName: 'ありす' }

const setUp = async () => {
  const client = await PGlite.create()
  await applyMigrations(client)
  const db = createRlsDatabase(drizzle(client) as never)
  db.setIdentity({ userId: alice.userId })
  const redeem = (token: string) => redeemMembershipCertificate({ db, secret: SECRET, token, userId: alice.userId })
  return { client, redeem }
}

test('証明書を使えるのは 1 回だけ', async () => {
  const { client, redeem } = await setUp()
  try {
    const certificate = await issueMembershipCertificate(alice, SECRET)
    assert.equal((await redeem(certificate))?.displayName, 'ありす')
    assert.equal(await redeem(certificate), null)

    // 同時に使われても、通るのは片方だけ
    const another = await issueMembershipCertificate(alice, SECRET)
    const results = await Promise.all([redeem(another), redeem(another)])
    assert.equal(results.filter((result) => result !== null).length, 1)
  } finally {
    await client.close()
  }
})

test('使えない証明書は受け取らない', async () => {
  const { client, redeem } = await setUp()
  try {
    const inOneMinute = Math.floor(Date.now() / 1000) + 60
    const valid = { kind: 'community-membership', sub: 'alice', jti: crypto.randomUUID(), exp: inOneMinute, displayName: 'ありす' }
    const { exp: _exp, ...withoutExpiry } = valid
    const { jti: _jti, ...withoutNumber } = valid
    const { displayName: _name, ...withoutName } = valid

    const refused: Record<string, string> = {
      '期限が切れている': await issueMembershipCertificate(alice, SECRET, new Date(Date.now() - 61_000)),
      '他人のもの': await issueMembershipCertificate({ ...alice, userId: 'bob' }, SECRET),
      '違う鍵で署名した': await issueMembershipCertificate(alice, 'another-secret-that-is-long-enough'),
      'ログイン用トークン': await sign({ id: 'alice', sid: 'session', exp: inOneMinute }, SECRET, 'HS256'),
      '権限の証明書': await sign({ ...valid, kind: 'permission', permissions: ['role.manage'] }, SECRET, 'HS256'),
      '期限がない': await sign(withoutExpiry, SECRET, 'HS256'),
      '番号がない': await sign(withoutNumber, SECRET, 'HS256'),
      '名前がない': await sign(withoutName, SECRET, 'HS256'),
      '証明書の形をしていない': 'not-a-certificate',
    }
    for (const [reason, certificate] of Object.entries(refused)) {
      assert.equal(await redeem(certificate), null, reason)
    }
    // 上の偽物は、1 か所ずつ変えたもの。元の形なら受け取る
    assert.notEqual(await redeem(await sign(valid, SECRET, 'HS256')), null)
  } finally {
    await client.close()
  }
})
