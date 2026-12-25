// U-7（FR-3.1〜3.4）：リアクション一覧は、在籍者の情報だけを返す。
// 本物の migration を流したデータベースに、在籍状態の違う人を並べて確かめる。
import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import {
    applyAsNewUser,
    approveMember,
    promoteToAdmin,
    replayThroughLatest,
    replayThroughSplit,
} from '../../../../share/testing/migrations';
import { createRlsDatabase } from '../../core/db';
import { getMessageReactionsService } from './service';

const GUILD_ID = '999999999999999999';
const memberIdOf = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const discordIdOf = (n: number) => `10000000000000000${n}`;

// n は、部員 ID と Discord ID を作るための番号
const people = [
    { n: 1, userId: 'person-active', status: 'active' },
    { n: 2, userId: 'person-pending', status: 'pending' },
    { n: 3, userId: 'person-rejected', status: 'rejected' },
    { n: 4, userId: 'person-withdrawn', status: 'withdrawn' },
] as const;
const noMember = { n: 5, userId: 'person-nomember' };   // ログインしたことはあるが、入部申請をしていない
const neverLoggedIn = { n: 6 };                         // このシステムを使ったことがない
const viewer = { n: 7, userId: 'person-viewer' };       // reaction.read だけを持つ部員

const setUp = async () => {
    const client = await PGlite.create();
    await replayThroughSplit(client);
    await applyAsNewUser(client, { userId: 'person-admin', memberId: memberIdOf(9) });
    await promoteToAdmin(client, 'person-admin');
    await approveMember(client, 'person-admin', memberIdOf(9));

    const review = (n: number, status: 'rejected' | 'withdrawn') => client.exec(`
        update public.members
        set member_status = '${status}', reviewed_at = now(), reviewed_by_user_id = 'person-admin',
            review_reason = 'test', application_version = application_version + 1
        where member_id = '${memberIdOf(n)}';
    `);
    for (const { n, userId } of [...people, viewer]) {
        await applyAsNewUser(client, { userId, memberId: memberIdOf(n) });
    }
    for (const n of [1, 4, viewer.n]) await approveMember(client, 'person-admin', memberIdOf(n));
    await review(3, 'rejected');
    await review(4, 'withdrawn');
    await replayThroughLatest(client);

    await client.exec(`
        insert into app_auth."user" (id, name, email, email_verified, created_at, updated_at)
        values ('${noMember.userId}', '${noMember.userId}', '${noMember.userId}@example.test', true, now(), now());
        insert into public.app_accounts (user_id) values ('${noMember.userId}');

        insert into public.app_roles (role_key, display_name) values ('events', 'イベント係');
        insert into public.role_permissions (role_key, permission_key) values ('events', 'reaction.read');
        insert into public.member_roles (member_id, role_key, granted_by_user_id)
        values ('${memberIdOf(viewer.n)}', 'events', 'person-admin');

        insert into public.event_messages (channel_id, message_id, content, created_by)
        values ('channel-1', 'message-1', '合宿の参加確認', 'person-admin');
    `);
    // 公開プロフィールは、退部した人のものも残っている
    for (const { n } of people.filter(({ status }) => status === 'active' || status === 'withdrawn')) {
        await client.exec(`
            insert into public.member_directory_profiles (member_id, display_name, bio)
            values ('${memberIdOf(n)}', 'profile-${n}', 'bio-${n}')
            on conflict (member_id) do update set display_name = excluded.display_name, bio = excluded.bio;
        `);
    }
    for (const { n, userId } of [...people, noMember]) {
        await client.exec(`
            with identity as (
                insert into public.community_identities
                    (user_id, auth_account_id, provider, provider_account_id, username, oauth_verified_at)
                values ('${userId}', 'account-${n}', 'discord', '${discordIdOf(n)}', 'discord-${n}', now())
                returning identity_id
            )
            insert into public.community_memberships
                (identity_id, community_id, membership_status, nickname, role_names, verified_at)
            select identity_id, '${GUILD_ID}', 'member', 'nick-${n}', array['Discordロール'], now() from identity;
        `);
    }
    return client;
};

// reaction.read だけを持つ人として、リアクション一覧の API を呼ぶ
const callAsViewer = async (client: PGlite) => {
    const db = createRlsDatabase(drizzle(client) as never);
    db.setIdentity({ userId: viewer.userId });
    const eventId = (await client.query<{ id: string }>('select id from public.event_messages')).rows[0].id;
    const users = [...people, noMember, neverLoggedIn].map(({ n }) => ({
        id: discordIdOf(n), username: `discord-${n}`, displayName: null, bot: false,
    }));
    const variables: Record<string, unknown> = {
        appUser: { id: viewer.userId, name: 'Viewer', memberId: memberIdOf(viewer.n), permissions: ['reaction.read'] },
        db,
        community: {
            getMessage: async () => ({ reactions: [{ emoji: '✅', count: users.length }] }),
            listMessageReactionUsers: async () => users,
        },
    };
    const context = {
        req: { param: () => eventId },
        env: { DISCORD_GUILD_ID: GUILD_ID },
        get: (key: string) => variables[key],
        header: () => {},
        json: (body: unknown, status: number) => ({ body, status }),
    };
    return await (getMessageReactionsService as any)(context) as { body: any; status: number };
};

test('在籍者だけ部員の情報が返り、それ以外の人は「未登録」（member: null）として並ぶ', async () => {
    const client = await setUp();
    try {
        const { body, status } = await callAsViewer(client);
        assert.equal(status, 200);

        // 在籍していない人の情報は、応答のどこにも（部分的にも）含まれない
        const response = JSON.stringify(body);
        for (const { n, userId } of [...people.filter(({ status }) => status !== 'active'), noMember]) {
            for (const secret of [userId, userId.toUpperCase(), memberIdOf(n), `profile-${n}`, `bio-${n}`]) {
                assert.equal(response.includes(secret), false, `${secret} が応答に含まれている`);
            }
        }

        // リアクションした人は、全員が並ぶ（FR-3.1）
        const byDiscordId = new Map(body.people.map((person: any) => [person.discordUserId, person]));
        assert.equal(byDiscordId.size, 6);

        const active: any = byDiscordId.get(discordIdOf(1));
        assert.equal(active.member.memberId, memberIdOf(1));
        assert.equal(active.member.name, 'person-active');
        assert.equal(active.member.studentId, 'PERSON-ACTIVE');
        assert.equal(active.member.emergencyContact, 'contact');
        assert.equal(active.member.displayName, 'profile-1');
        assert.equal(active.member.accountEmail, 'person-active@example.test');

        // 在籍していない人に残るのは、Discord の情報とリアクションだけ
        for (const n of [2, 3, 4, noMember.n]) {
            assert.deepEqual(byDiscordId.get(discordIdOf(n)), {
                discordUserId: discordIdOf(n),
                discordUsername: `discord-${n}`,
                discordGlobalName: null,
                discordNickname: `nick-${n}`,
                discordRoles: ['Discordロール'],
                reactions: ['✅'],
                member: null,
            });
        }
        assert.deepEqual(byDiscordId.get(discordIdOf(neverLoggedIn.n)), {
            discordUserId: discordIdOf(neverLoggedIn.n),
            discordUsername: `discord-${neverLoggedIn.n}`,
            discordGlobalName: null,
            discordNickname: null,
            discordRoles: [],
            reactions: ['✅'],
            member: null,
        });
    } finally {
        await client.close();
    }
});
