// リアクション一覧の API を、本物の migration を流したデータベースで確かめる。
import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { Hono } from 'hono';
import { applyMigrations } from '../../../../../share/testing/migrations';
import { createRlsDatabase } from '../../../core/db';
import type { AppContext } from '../../../core/types';
import { messageRouter } from '../router';

const GUILD_ID = '999999999999999999';
const loggedIn = '100000000000000001';      // ログインしたことがある人
const neverLoggedIn = '100000000000000002'; // このシステムを使ったことがない人

test('リアクションした人は全員並び、ログインしたことのある人にはサーバーでの名前と userId が付く', async () => {
    const client = await PGlite.create();
    try {
        await applyMigrations(client);
        await client.exec(`
            insert into community.event_messages (channel_id, message_id, content, created_by)
            values ('channel-1', 'message-1', '合宿の参加確認', 'admin');
            with identity as (
                insert into community.community_identities
                    (user_id, auth_account_id, provider, provider_account_id, username, oauth_verified_at)
                values ('user-1', 'account-1', 'discord', '${loggedIn}', 'taro', now())
                returning identity_id
            )
            insert into community.community_memberships
                (identity_id, community_id, membership_status, nickname, role_names, verified_at)
            select identity_id, '${GUILD_ID}', 'member', 'たろう', array['部員'], now() from identity
            union all
            -- 別のサーバーでの名前は使わない
            select identity_id, 'another-server', 'member', '別の名前', array['別のロール'], now() from identity;
        `);
        const eventId = (await client.query<{ id: string }>('select id from community.event_messages')).rows[0].id;
        // 本物のルーターを通して、/message/{id}/reactions を呼ぶ
        const app = new Hono<AppContext>();
        app.use(async (c, next) => {
            c.set('appUser', { id: 'viewer', name: 'Viewer', permissions: ['reaction.read'] });
            c.set('db', createRlsDatabase(drizzle(client) as never));
            c.set('community', {
                getMessage: async () => ({ reactions: [{ emoji: '✅', count: 2 }] }),
                listMessageReactionUsers: async () => [
                    { id: loggedIn, username: 'taro', displayName: 'Taro', bot: false },
                    { id: neverLoggedIn, username: 'hanako', displayName: null, bot: false },
                ],
            } as never);
            await next();
        });
        app.route('/message', messageRouter);
        const response = await app.request(`/message/${eventId}/reactions`, {}, { DISCORD_GUILD_ID: GUILD_ID });
        const body = await response.json() as any;

        assert.equal(response.status, 200);
        assert.deepEqual(body.reactions, [{ emoji: '✅', count: 2 }]);
        assert.deepEqual(body.people, [
            {
                discordUserId: loggedIn, discordUsername: 'taro', discordGlobalName: 'Taro',
                discordNickname: 'たろう', discordRoles: ['部員'], reactions: ['✅'], userId: 'user-1',
            },
            {
                discordUserId: neverLoggedIn, discordUsername: 'hanako', discordGlobalName: null,
                discordNickname: null, discordRoles: [], reactions: ['✅'], userId: null,
            },
        ]);
    } finally {
        await client.close();
    }
});
