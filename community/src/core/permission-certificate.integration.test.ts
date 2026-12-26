// 権限の証明書（docs/aidlc/components.md 2.4）の決まりを確かめる。
// 発行は member の本物の処理を使い、両サービスの約束が食い違っていないことも一緒に確かめる。
import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { Hono } from 'hono';
import { sign } from 'hono/jwt';
import { issuePermissionCertificate } from '../../../member/src/core/permission-certificate';
import { PERMISSION_CERTIFICATE_HEADER } from '../../../share/permission-certificate';
import { applyMigrations } from '../../../share/testing/migrations';
import { createRlsDatabase } from './db';
import { permissionCertificateMiddleware } from './permission-certificate';
import type { AppContext } from './types';

const SECRET = 'jwt-secret-that-is-long-enough-for-the-test';
const alice = { id: 'alice', permissions: ['event.manage'] };

// alice としてログインを確かめた後の状態から始まる、小さなアプリ
const setUp = async () => {
    const client = await PGlite.create();
    await applyMigrations(client);
    const db = createRlsDatabase(drizzle(client) as never);

    const app = new Hono<AppContext>();
    app.use(async (c, next) => {
        c.set('db', db);
        c.set('appUser', { id: alice.id, name: 'Alice', permissions: [] });
        await next();
    });
    app.use(permissionCertificateMiddleware);
    app.get('/', (c) => c.json({ permissions: c.get('appUser').permissions }));

    const call = async (certificate?: string) => {
        const headers: Record<string, string> = certificate ? { [PERMISSION_CERTIFICATE_HEADER]: certificate } : {};
        const response = await app.request('/', { headers }, { JWT_SECRET: SECRET });
        return { status: response.status, body: await response.json() as Record<string, unknown> };
    };
    return { client, call };
};

test('証明書の権限が使えるのは 1 回だけ', async () => {
    const { client, call } = await setUp();
    try {
        const certificate = await issuePermissionCertificate(alice, SECRET);
        assert.deepEqual(await call(certificate), { status: 200, body: { permissions: ['event.manage'] } });

        const reused = await call(certificate);
        assert.equal(reused.status, 428);
        assert.equal(reused.body.code, 'certificate_invalid');

        // 同時に使われても、通るのは片方だけ
        const another = await issuePermissionCertificate(alice, SECRET);
        const statuses = (await Promise.all([call(another), call(another)])).map((result) => result.status);
        assert.deepEqual(statuses.sort(), [200, 428]);
    } finally {
        await client.close();
    }
});

test('使えない証明書は、権限がない（403）のとは別のエラーで断る', async () => {
    const { client, call } = await setUp();
    try {
        const inOneMinute = Math.floor(Date.now() / 1000) + 60;
        const valid = { kind: 'permission', sub: alice.id, jti: crypto.randomUUID(), exp: inOneMinute, permissions: ['event.manage'] };
        const { exp: _exp, ...withoutExpiry } = valid;
        const { jti: _jti, ...withoutNumber } = valid;

        const refused: Record<string, string> = {
            '期限が切れている': await issuePermissionCertificate(alice, SECRET, new Date(Date.now() - 61_000)),
            '他人のもの': await issuePermissionCertificate({ id: 'bob', permissions: ['event.manage'] }, SECRET),
            '違う鍵で署名した': await issuePermissionCertificate(alice, 'another-secret-that-is-long-enough'),
            'ログイン用トークン': await sign({ id: alice.id, sid: 'session', exp: inOneMinute }, SECRET, 'HS256'),
            '種類が違う': await sign({ ...valid, kind: 'something-else' }, SECRET, 'HS256'),
            '期限がない': await sign(withoutExpiry, SECRET, 'HS256'),
            '番号がない': await sign(withoutNumber, SECRET, 'HS256'),
            '証明書の形をしていない': 'not-a-certificate',
        };
        for (const [reason, certificate] of Object.entries(refused)) {
            const result = await call(certificate);
            assert.deepEqual([result.status, result.body.code], [428, 'certificate_invalid'], reason);
        }

        const missing = await call();
        assert.deepEqual([missing.status, missing.body.code], [428, 'certificate_required']);
    } finally {
        await client.close();
    }
});

test('期限の切れた番号は、次に証明書が使われたときに消える', async () => {
    const { client, call } = await setUp();
    try {
        await client.exec(`
            insert into community.used_permission_certificates (certificate_id, expires_at)
            values (gen_random_uuid(), now() - interval '1 second'), (gen_random_uuid(), now() + interval '1 minute')
        `);
        await call(await issuePermissionCertificate(alice, SECRET));

        const remaining = await client.query<{ expired: boolean }>(
            'select expires_at < now() as expired from community.used_permission_certificates',
        );
        // 残るのは、まだ期限内の番号と、今使った番号
        assert.deepEqual(remaining.rows, [{ expired: false }, { expired: false }]);
    } finally {
        await client.close();
    }
});
