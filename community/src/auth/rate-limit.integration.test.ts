// ログインの回数の制限を、本物の Better Auth で確かめる。
// 新歓などで一斉にログインしたときに、関係のない人まで弾かれないこと。
import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { applyMigrations } from '../../../share/testing/migrations';

// 制限が働くのは本番だけ。Better Auth は読み込まれたときに NODE_ENV を見るので、その前に決めておく
process.env.NODE_ENV = 'production';
const { getAuth } = await import('./better-auth');

const env = {
  BETTER_AUTH_SECRET: 'better-auth-secret-that-is-long-enough',
  COMMUNITY_URL: 'https://community.example',
  FRONTEND_URL: 'https://app.example',
  DISCORD_CLIENT_ID: 'client-id',
  DISCORD_CLIENT_SECRET: 'client-secret',
};

// headersOf(n) を付けて n 番目のログインを始める。times 回の応答の status を返す
const logInRepeatedly = async (times: number, headersOf: (n: number) => Record<string, string>) => {
  const client = await PGlite.create();
  try {
    await applyMigrations(client);
    const auth = getAuth({ env } as never, drizzle(client) as never);
    const statuses: number[] = [];
    for (let n = 0; n < times; n += 1) {
      const response = await auth.handler(new Request(`${env.COMMUNITY_URL}/api/auth/sign-in/social`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: env.FRONTEND_URL, ...headersOf(n) },
        body: JSON.stringify({ provider: 'discord', callbackURL: '/api/auth/jwt' }),
      }));
      statuses.push(response.status);
    }
    return statuses;
  } finally {
    await client.close();
  }
};

test('別々の場所からなら、何人が同時にログインしても弾かれない', async () => {
  const statuses = await logInRepeatedly(110, (n) => ({ 'CF-Connecting-IP': `203.0.113.${n + 1}` }));
  assert.deepEqual([...new Set(statuses)], [200]);
});

test('同じ Wi-Fi から 100 人まで同時にログインでき、それを超えると断る', async () => {
  const statuses = await logInRepeatedly(101, (n) => ({
    'CF-Connecting-IP': '198.51.100.1',
    // 利用者が自由に書けるヘッダー。変えても、制限を逃れられない
    'X-Forwarded-For': `192.0.2.${n + 1}`,
  }));
  assert.deepEqual([...new Set(statuses.slice(0, 100))], [200]);
  assert.equal(statuses[100], 429);
});
