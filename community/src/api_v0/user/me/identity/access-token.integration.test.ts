// 「サーバー参加を確認」が、本物の Better Auth から Discord のトークンを受け取れることを確かめる。
// 他のテストは Better Auth を模擬しているので、更新で使い方が変わっても気づけない。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHmac } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../../../../../../share/drizzle/schema';
import { applyMigrations } from '../../../../../../share/testing/migrations';
import { getAuth } from '../../../../auth/better-auth';
import { createRlsDatabase } from '../../../../core/db';
import { createVerifyDiscordIdentityService } from './service';

const env = {
  BETTER_AUTH_SECRET: 'better-auth-secret-that-is-long-enough',
  COMMUNITY_URL: 'http://localhost:8787',
  FRONTEND_URL: 'http://localhost:3000',
  DISCORD_CLIENT_ID: 'client-id',
  DISCORD_CLIENT_SECRET: 'client-secret',
  DISCORD_GUILD_ID: '223456789012345678',
  JWT_SECRET: 'jwt-secret-that-is-long-enough-for-the-test',
};
const discordUserId = '123456789012345678';

// 本物の migration と Better Auth で、ログイン済みの user-1 が「参加を確かめる」API を使う
const setUp = async () => {
  const client = await PGlite.create();
  await applyMigrations(client);
  await client.exec(`
    insert into app_auth."user" (id, name, email, email_verified, created_at, updated_at)
    values ('user-1', 'Taro', 'taro@example.test', true, now(), now());
    insert into app_auth.session (id, expires_at, token, created_at, updated_at, user_id)
    values ('session-1', now() + interval '1 day', 'session-token', now(), now(), 'user-1');
    insert into app_auth.account
      (id, account_id, provider_id, user_id, access_token, access_token_expires_at, created_at, updated_at)
    values ('account-row-1', '${discordUserId}', 'discord', 'user-1', 'discord-token', now() + interval '1 day', now(), now());
  `);
  const database = drizzle(client, { schema });

  // Better Auth がログイン時に付ける Cookie（署名つきのセッション）
  const signature = createHmac('sha256', env.BETTER_AUTH_SECRET).update('session-token').digest('base64');
  const headers = new Headers({
    Cookie: `app-auth.session_token=${encodeURIComponent(`session-token.${signature}`)}`,
  });
  const variables: Record<string, unknown> = {
    appUser: { id: 'user-1', name: 'Taro' },
    db: createRlsDatabase(database as never),
    community: {
      getGuildMembership: async () => ({ userId: discordUserId, nickname: 'たろう', roles: [] }),
    },
  };
  const context = {
    env,
    req: { raw: new Request('http://localhost:8787/', { headers }) },
    get: (key: string) => variables[key],
    json: (body: unknown, status: number) => ({ body, status }),
  };

  const receivedTokens: string[] = [];
  const service = createVerifyDiscordIdentityService({
    getAuthApi: (c) => getAuth(c, database as never).api,
    // Discord への通信だけを置き換える
    getCurrentDiscordUser: async (token) => {
      receivedTokens.push(token);
      return { id: discordUserId, username: 'taro', displayName: 'Taro', avatarUrl: null };
    },
  });
  const verify = async () =>
    await service(context as never, async () => {}) as unknown as { status: number; body: { code?: string } };
  return { client, verify, receivedTokens };
};

test('ログインした人の Discord のトークンを、本物の Better Auth から受け取れる', async () => {
  const { client, verify, receivedTokens } = await setUp();
  try {
    const response = await verify();
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.deepEqual(receivedTokens, ['discord-token']);
  } finally {
    await client.close();
  }
});

// データベースのエラーは Drizzle が包んで投げるので、模擬ではなく本物のデータベースで確かめる
test('同じ Discord アカウントが別の人の記録にあれば、500 ではなく 409 で断る', async () => {
  const { client, verify } = await setUp();
  try {
    await client.exec(`
      insert into public.community_identities
        (user_id, auth_account_id, provider, provider_account_id, username, oauth_verified_at)
      values ('user-2', 'account-row-2', 'discord', '${discordUserId}', 'taro', now())
    `);
    const response = await verify();
    assert.deepEqual([response.status, response.body.code], [409, 'DISCORD_IDENTITY_CONFLICT']);
  } finally {
    await client.close();
  }
});
