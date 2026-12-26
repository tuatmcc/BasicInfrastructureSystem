// ほかの人のコミュニティの情報を扱う API を、本物の migration を流したデータベースで確かめる。
import assert from 'node:assert/strict'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { Hono } from 'hono'
import { decode } from 'hono/jwt'
import { applyMigrations } from '../../../../share/testing/migrations'
import { createRlsDatabase } from '../../core/db'
import type { AppContext } from '../../core/types'
import { CommunityProviderError } from '../../lib/community/error'
import type { CommunityMembership } from '../../lib/community/type'
import { identityRouter } from './router'

const env = { DISCORD_GUILD_ID: 'guild-1', JWT_SECRET: 'jwt-secret-that-is-long-enough-for-the-test' }

type AskDiscord = (providerAccountId: string) => Promise<CommunityMembership>

// inside は参加している人、left は抜けた人、elsewhere は別のサーバーにだけいる人、unlinked は Discord を確かめていない人
const setUp = async () => {
    const client = await PGlite.create()
    await applyMigrations(client)
    for (const userId of ['inside', 'left', 'elsewhere', 'unlinked']) {
        await client.exec(`
            insert into app_auth."user" (id, name, email, email_verified, created_at, updated_at)
            values ('${userId}', '${userId}', '${userId}@example.test', true, now(), now())
        `)
    }
    for (const [userId, communityId, status] of [
        ['inside', 'guild-1', 'member'], ['left', 'guild-1', 'not_member'], ['elsewhere', 'guild-2', 'member'],
    ]) {
        await client.exec(`
            with identity as (
                insert into community.community_identities
                    (user_id, auth_account_id, provider, provider_account_id, username, provider_display_name, oauth_verified_at)
                values ('${userId}', 'account-${userId}', 'discord', 'discord-${userId}', '${userId}-name', '表示名', now())
                returning identity_id
            )
            insert into community.community_memberships
                (identity_id, community_id, membership_status, nickname, role_names, verified_at)
            select identity_id, '${communityId}', '${status}', 'ニックネーム', array['部員'],
                case when '${status}' = 'member' then now() end
            from identity
        `)
    }

    const requestAs = async (
        permissions: string[],
        method: string,
        path: string,
        { body, askDiscord }: { body?: unknown; askDiscord?: AskDiscord } = {},
    ) => {
        const app = new Hono<AppContext>()
        app.use(async (c, next) => {
            c.set('db', createRlsDatabase(drizzle(client) as never))
            c.set('appUser', { id: 'viewer', name: 'Viewer', permissions })
            c.set('community', { getGuildMembership: askDiscord } as never)
            await next()
        })
        app.route('/', identityRouter)
        const response = await app.request(path, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
        }, env)
        return { status: response.status, headers: response.headers, body: await response.json() as any }
    }
    const membershipOf = async (userId: string) => (await client.query(`
        select membership_status, nickname, role_names, verified_at is not null as verified
        from community.community_memberships join community.community_identities using (identity_id)
        where user_id = '${userId}' and community_id = 'guild-1'
    `)).rows
    return { client, requestAs, membershipOf }
}

test('名簿用の検索は、対象のサーバーに参加している人の、見せてよい列だけを返す', async () => {
    const { client, requestAs } = await setUp()
    try {
        const { status, headers, body } = await requestAs(['member.read_public'], 'POST', '/search', {
            body: { userIds: ['inside', 'left', 'elsewhere', 'unlinked', 'unknown'] },
        })
        assert.equal(status, 200)
        assert.match(headers.get('Cache-Control') ?? '', /no-store/)
        assert.deepEqual(body, [
            { userId: 'inside', provider: 'discord', communityId: 'guild-1', nickname: 'ニックネーム', roles: ['部員'] },
        ])
    } finally {
        await client.close()
    }
})

test('詳細は、参加を確認できていない人でもログイン用メールを返す', async () => {
    const { client, requestAs } = await setUp()
    try {
        const inside = await requestAs(['member.read_private'], 'GET', '/inside')
        assert.equal(inside.body.accountEmail, 'inside@example.test')
        assert.equal(inside.body.membership.username, 'inside-name')
        assert.ok(inside.body.membership.verifiedAt)

        for (const userId of ['left', 'elsewhere', 'unlinked']) {
            const { body } = await requestAs(['member.read_private'], 'GET', `/${userId}`)
            assert.deepEqual(body, { userId, accountEmail: `${userId}@example.test`, membership: null })
        }
    } finally {
        await client.close()
    }
})

test('参加を確かめ直し、結果を記録して、本人の証明書を出す', async () => {
    const { client, requestAs, membershipOf } = await setUp()
    try {
        // 一度抜けて、入り直した人
        const { status, body } = await requestAs(['member.review'], 'POST', '/left/verify', {
            askDiscord: async (userId) => ({ userId, nickname: '新しい名前', roles: [{ id: 'r1', name: '新入生' }] }),
        })
        assert.equal(status, 200)
        const { payload } = decode(body.certificate)
        assert.deepEqual([payload.sub, payload.displayName], ['left', '新しい名前'])
        assert.deepEqual(await membershipOf('left'), [
            { membership_status: 'member', nickname: '新しい名前', role_names: ['新入生'], verified: true },
        ])
    } finally {
        await client.close()
    }
})

test('参加していないときだけ「参加していない」と記録し、確かめられないときは記録を変えない', async () => {
    const { client, requestAs, membershipOf } = await setUp()
    const failWith = (status: number, code?: number): AskDiscord => async () => {
        throw new CommunityProviderError('failed', status, 'discord', { code })
    }
    try {
        const before = await membershipOf('inside')
        // 10004 はサーバー自体が見つからないとき。参加していない証拠にはならない
        for (const askDiscord of [failWith(404, 10004), failWith(429), failWith(500)]) {
            const { status, body } = await requestAs(['member.review'], 'POST', '/inside/verify', { askDiscord })
            assert.deepEqual([status, body.code], [502, 'DISCORD_SERVICE_UNAVAILABLE'])
        }
        assert.deepEqual(await membershipOf('inside'), before)

        const gone = await requestAs(['member.review'], 'POST', '/inside/verify', { askDiscord: failWith(404, 10007) })
        assert.deepEqual([gone.status, gone.body.code], [412, 'DISCORD_GUILD_MEMBERSHIP_REQUIRED'])
        assert.deepEqual(await membershipOf('inside'), [
            { membership_status: 'not_member', nickname: null, role_names: [], verified: false },
        ])

        const unlinked = await requestAs(['member.review'], 'POST', '/unlinked/verify')
        assert.deepEqual([unlinked.status, unlinked.body.code], [409, 'DISCORD_ACCOUNT_NOT_LINKED'])
    } finally {
        await client.close()
    }
})

test('それぞれの API は、決めた権限を持つ人だけが使える', async () => {
    const { client, requestAs } = await setUp()
    try {
        const all = ['member.read_public', 'member.read_private', 'member.review', 'member.edit', 'event.manage', 'reaction.read', 'role.manage']
        for (const [method, path, required, body] of [
            ['POST', '/search', 'member.read_public', { userIds: ['inside'] }],
            ['GET', '/inside', 'member.read_private', undefined],
            ['POST', '/inside/verify', 'member.review', undefined],
        ] as const) {
            const others = all.filter((permission) => permission !== required)
            const result = await requestAs(others, method, path, { body })
            assert.equal(result.status, 403, `${method} ${path}`)
        }
    } finally {
        await client.close()
    }
})
