// ログインの証明書の発行を、本物の認証ミドルウェアとデータベースを通して確かめる。
import assert from 'node:assert/strict'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { Hono } from 'hono'
import { sign } from 'hono/jwt'
import { isValidLoginCertificate } from '../../../../../../member/src/core/login-certificate'
import { applyMigrations } from '../../../../../../share/testing/migrations'
import { authMiddleware } from '../../../../core/auth'
import { createRlsDatabase } from '../../../../core/db'
import type { AppContext } from '../../../../core/types'
import { userLoginRouter } from './router'

const SECRET = 'jwt-secret-that-is-long-enough-for-the-test'

test('ログイン中の本人に証明書を出し、ログアウトした後は出さない', async () => {
    const client = await PGlite.create()
    try {
        await applyMigrations(client)
        await client.exec(`
            insert into app_auth."user" (id, name, email, email_verified, created_at, updated_at)
            values ('alice', 'Alice', 'alice@example.test', true, now(), now());
            insert into app_auth.session (id, expires_at, token, created_at, updated_at, user_id)
            values ('session-1', now() + interval '1 day', 'token', now(), now(), 'alice');
        `)
        const app = new Hono<AppContext>()
        app.use(async (c, next) => {
            c.set('db', createRlsDatabase(drizzle(client) as never))
            await next()
        })
        app.use(authMiddleware)
        app.route('/', userLoginRouter)
        // ログアウトしても、このトークンの署名と期限は正しいまま
        const token = await sign({ id: 'alice', sid: 'session-1' }, SECRET, 'HS256')
        const issue = () => app.request('/certificate', {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
        }, { JWT_SECRET: SECRET })

        const response = await issue()
        assert.equal(response.status, 200)
        assert.match(response.headers.get('Cache-Control') ?? '', /no-store/, 'どこにも保存させない')
        const { certificate } = await response.json() as { certificate: string }
        assert.equal(await isValidLoginCertificate(certificate, SECRET, 'alice'), true, 'member が受け取れる')

        // ログアウトすると、Better Auth がこの行を消す
        await client.exec(`delete from app_auth.session where id = 'session-1'`)
        assert.equal((await issue()).status, 401)
    } finally {
        await client.close()
    }
})
