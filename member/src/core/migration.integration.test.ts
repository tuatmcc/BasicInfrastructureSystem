// 本物の migration を PGlite（テスト用の PostgreSQL）に流し、データベースの決まりを確かめる。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import { CHECKED_PERMISSIONS } from '../../../share/permissions'
import {
  applyAsNewUser,
  applyMigrations,
  approveMember,
  promoteToAdmin,
} from '../../../share/testing/migrations'
import { conflictFromDatabase } from './database-errors'
import { findPermissions } from './permissions'

const provisionRuntimeLoginRunbookPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../supabase/runbooks/provision_app_runtime_login.sql',
)

// Supabase は anon などの API 用ロールを用意し、public に作った表を自動で見せる設定にしている。
// このファイルの他のテストは、これらのロールがない PostgreSQL で migration が流れることの確認も兼ねる。
test('Supabase の API 用ロールには、業務の表を見せない', async () => {
  const client = await PGlite.create()
  try {
    await client.exec(`
      create role anon; create role authenticated; create role service_role;
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
      alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    `)
    await applyMigrations(client)
    // この先の migration で作る表にも、権限が付かないこと
    await client.exec('create table public.future_table (id integer primary key)')

    const grants = await client.query(`
      select grantee, table_schema, table_name from information_schema.role_table_grants
      where grantee in ('anon', 'authenticated', 'service_role')
        and table_schema in ('public', 'member', 'community', 'app_auth', 'app_private', 'app_api')
    `)
    assert.deepEqual(grants.rows, [])
  } finally {
    await client.close()
  }
})

// 運用手順（runbook）どおりに、サービスの接続用のログインを作る
const provisionRuntimeLogin = async (client: PGlite, service: 'member' | 'community') => {
  const runbook = (await readFile(provisionRuntimeLoginRunbookPath, 'utf8'))
    .replaceAll('REPLACE_WITH_SERVICE', service)
    .replaceAll('REPLACE_WITH_STRONG_RANDOM_PASSWORD', 'pglite-test-password-32-characters-minimum')
  await client.exec(runbook)
}

test('運用手順で作る接続用のログインは、サービスのロールを通してだけデータを扱える', async () => {
  const client = await PGlite.create()
  try {
    await applyMigrations(client)
    await applyAsNewUser(client, { userId: 'runtime-user', memberId: '00000000-0000-4000-8000-000000000101' })
    await client.exec(`select set_config('app.current_user_id', '', false)`)
    await provisionRuntimeLogin(client, 'member')
    await provisionRuntimeLogin(client, 'community')

    const roles = await client.query(`
      select rolname, rolcanlogin as can_login, rolsuper as is_superuser, rolbypassrls as bypasses_rls,
             pg_has_role(rolname, 'member_app', 'MEMBER') as member_app,
             pg_has_role(rolname, 'community_app', 'MEMBER') as community_app
      from pg_roles where rolname like '%_runtime' order by rolname
    `)
    const limited = { can_login: true, is_superuser: false, bypasses_rls: false }
    assert.deepEqual(roles.rows, [
      { rolname: 'community_runtime', ...limited, member_app: false, community_app: true },
      { rolname: 'member_runtime', ...limited, member_app: true, community_app: false },
    ])
    const directGrants = await client.query(`
      select table_name from information_schema.role_table_grants where grantee like '%_runtime'
    `)
    assert.deepEqual(directGrants.rows, [], '表の権限を直接は持たない')

    // 誰が呼んでいるかを伝えないと、部員の行は 1 つも見えない
    await client.exec('set role member_runtime')
    const members = await client.query('select count(*)::int as n from member.members')
    assert.deepEqual(members.rows, [{ n: 0 }])
    // Better Auth は、ロールを切り替えずにログインの表を読み書きする
    await client.exec('reset role; set role community_runtime')
    const users = await client.query('select count(*)::int as n from app_auth."user"')
    assert.deepEqual(users.rows, [{ n: 1 }])
  } finally {
    await client.close()
  }
})

// U-10：member と community は、互いの表に触れない（docs/aidlc/components.md 2.1）。
// 新しい表を足したときも漏れないよう、表の名前は書かずに、スキーマにあるすべてを調べる。
test('それぞれのサービスは、相手の表を読み書きできない', async () => {
  const client = await PGlite.create()
  try {
    await applyMigrations(client)
    await provisionRuntimeLogin(client, 'member')
    await provisionRuntimeLogin(client, 'community')

    // ロールが、表のどれか 1 列にでも、何かの操作をできるなら、その表と操作を返す
    const allowed = async (role: string, schemas: string[]) => (await client.query<{ grant: string }>(`
      select distinct n.nspname || '.' || c.relname || ' ' || privilege as grant
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as privilege
      where n.nspname = any($2) and c.relkind in ('r', 'v', 'm', 'p')
        and case when privilege in ('DELETE', 'TRUNCATE') then has_table_privilege($1, c.oid, privilege)
                 else has_any_column_privilege($1, c.oid, privilege) end
      order by 1
    `, [role, schemas])).rows.map((row) => row.grant)

    assert.deepEqual(await allowed('community_runtime', ['member', 'app_api', 'app_private']), [])
    assert.deepEqual(await allowed('member_runtime', ['community']), [])
    // U-11 まで残す例外。ログインが有効かを確かめるために読むだけ
    assert.deepEqual(await allowed('member_runtime', ['app_auth']), ['app_auth.session SELECT', 'app_auth.user SELECT'])
    // 上の調べ方が正しく働いていること（自分の表は使える）も確かめる
    assert.ok((await allowed('member_runtime', ['member'])).includes('member.members UPDATE'))
    assert.ok((await allowed('community_runtime', ['community'])).includes('community.event_messages DELETE'))

    // 実際に触ろうとすると、データベースが断る
    const refused: Record<string, string[]> = {
      community_runtime: [
        'select count(*) from member.members',
        `insert into member.member_roles values (gen_random_uuid(), 'admin', 'forged', now())`,
        `select app_private.permissions_for('someone')`,
        'set role member_app',
      ],
      member_runtime: [
        'select count(*) from community.community_identities',
        'delete from community.used_permission_certificates',
        'select email from app_auth."user"',
        'select token from app_auth.session',
        'select access_token from app_auth.account',
        'delete from app_auth.session',
        'set role community_app',
      ],
    }
    for (const [role, statements] of Object.entries(refused)) {
      await client.exec(`reset role; set session authorization ${role}`)
      for (const statement of statements) {
        await assert.rejects(client.exec(statement), /permission denied/, `${role}: ${statement}`)
      }
      await client.exec('reset session authorization')
    }
  } finally {
    await client.close()
  }
})

test('部員の状態は決まった手順でしか変えられず、変えた人の記録が残る', async () => {
  const client = await PGlite.create()
  const admin = '00000000-0000-4000-8000-000000000201'
  const applicant = '00000000-0000-4000-8000-000000000202'
  try {
    await applyMigrations(client)
    await applyAsNewUser(client, { userId: 'workflow-admin', memberId: admin })
    await promoteToAdmin(client, 'workflow-admin')
    await approveMember(client, 'workflow-admin', admin)
    await applyAsNewUser(client, { userId: 'workflow-user', memberId: applicant })

    // 申請した本人として
    await client.exec(`set role member_app; select set_config('app.current_user_id', 'workflow-user', false)`)
    await assert.rejects(
      client.exec(`update member.members set application_version = application_version + 2 where member_id = '${applicant}'`),
      /member application version must increase by exactly one/,
    )
    await assert.rejects(
      approveMember(client, 'workflow-user', applicant),
      /member.review is required to approve or reject/,
      '自分の申請を自分で承認できない',
    )
    await assert.rejects(
      client.exec(`
        insert into member.member_status_history (member_id, from_status, to_status, changed_by_user_id)
        values ('${applicant}', 'pending', 'active', 'forged')
      `),
      /permission denied/,
      '履歴を直接は書けない',
    )

    await approveMember(client, 'workflow-admin', applicant)
    // アカウントを消しても、誰が変えたかの記録は残る
    await client.exec(`reset role; delete from app_auth."user" where id in ('workflow-user', 'workflow-admin')`)
    const history = await client.query(`
      select to_status, changed_by_user_id from member.member_status_history
      where member_id = '${applicant}' order by history_id
    `)
    assert.deepEqual(history.rows, [
      { to_status: 'pending', changed_by_user_id: 'workflow-user' },
      { to_status: 'active', changed_by_user_id: 'workflow-admin' },
    ])
  } finally {
    await client.close()
  }
})

test('ログイン・member・community の表は、互いに外部キーでつながっていない', async () => {
  const client = await PGlite.create()

  try {
    await applyMigrations(client)

    const layout = await client.query<{
      auth_tables: number
      public_tables: number
      accounts_exists: boolean
      user_has_domain_columns: number
    }>(`
      select
        (select count(*)::int from pg_tables
          where schemaname = 'app_auth'
            and tablename in ('user', 'session', 'account', 'verification')) as auth_tables,
        (select count(*)::int from pg_tables
          where schemaname = 'public') as public_tables,
        to_regclass('member.app_accounts') is not null as accounts_exists,
        (select count(*)::int from information_schema.columns
          where table_schema = 'app_auth'
            and table_name = 'user'
            and column_name in ('member_id', 'role')) as user_has_domain_columns
    `)
    assert.deepEqual(layout.rows[0], {
      auth_tables: 4,
      public_tables: 0,
      accounts_exists: true,
      user_has_domain_columns: 0,
    })

    // 外部キーは、データベースをまたげない。1 つでもあると、別のデータベースへ移せなくなる。
    const crossings = await client.query<{ constraint_name: string }>(`
      select con.conname as constraint_name
      from pg_constraint con
      join pg_class child on child.oid = con.conrelid
      join pg_namespace child_ns on child_ns.oid = child.relnamespace
      join pg_class parent on parent.oid = con.confrelid
      join pg_namespace parent_ns on parent_ns.oid = parent.relnamespace
      where con.contype = 'f'
        and child_ns.nspname <> parent_ns.nspname
    `)
    assert.deepEqual(crossings.rows, [])
  } finally {
    await client.close()
  }
})

test('部員でない人には、ロールを付けられない', async () => {
  const client = await PGlite.create()

  try {
    await applyMigrations(client)

    // FR-4.6。アプリが確かめ忘れても、外部キーが断る
    await assert.rejects(
      client.exec(`
        insert into member.member_roles (member_id, role_key, granted_by_user_id)
        values ('00000000-0000-4000-8000-000000000999', 'admin', 'someone')
      `),
      /foreign key/i,
    )
  } finally {
    await client.close()
  }
})

// 権限の名前を書き間違えると、誰も持っていない権限を求めることになり、エラーも出ずに全員が断られる。
test('コードが確かめる権限は、すべてデータベースにある', async () => {
  const client = await PGlite.create()

  try {
    await applyMigrations(client)

    const stored = await client.query<{ permission_key: string }>(
      'select permission_key from member.permissions',
    )
    const storedKeys = new Set(stored.rows.map((row) => row.permission_key))

    const missing = CHECKED_PERMISSIONS.filter((key) => !storedKeys.has(key))
    assert.deepEqual(
      missing,
      [],
      'コードにあるのに、データベースにない権限がある',
    )
  } finally {
    await client.close()
  }
})

test('データベースは、アプリの申告ではなくロールから権限を決める', async () => {
  const client = await PGlite.create()
  const adminId = '00000000-0000-4000-8000-000000000401'
  const memberId = '00000000-0000-4000-8000-000000000402'
  try {
    await applyMigrations(client)
    await applyAsNewUser(client, { userId: 'permission-admin', memberId: adminId })
    await promoteToAdmin(client, 'permission-admin')
    await approveMember(client, 'permission-admin', adminId)
    await applyAsNewUser(client, { userId: 'permission-member', memberId })
    const policies = await client.query<{ qual: string; with_check: string }>(`select qual, with_check from pg_policies where schemaname in ('member', 'community', 'app_auth')`)
    assert.doesNotMatch(JSON.stringify(policies.rows), /current_user_role|current_member_id',/)
    await client.exec(`
      insert into member.app_roles(role_key, display_name) values ('reviewer', 'Reviewer'), ('events', 'Events');
      insert into member.role_permissions values ('reviewer', 'member.review', now()), ('reviewer', 'member.read_private', now()), ('events', 'event.manage', now());
      set role member_app;
      select set_config('app.current_user_id', 'permission-member', false),
             set_config('app.current_user_role', 'admin', false),
             set_config('app.current_member_id', '${adminId}', false);
    `)
    const own = await client.query<{ member_id: string }>('select member_id from member.members')
    assert.deepEqual(own.rows, [{ member_id: memberId }])
    await assert.rejects(client.exec(`insert into member.member_roles values ('${memberId}', 'admin', 'permission-member', now())`), /row-level security/)
    await assert.rejects(client.exec(`insert into member.grades(code, display_grade, sort_order) values ('FAKE', 'Fake', 999)`), /permission denied/)
    await client.exec(`delete from member.member_roles where member_id = '${adminId}'`)
    await client.exec(`reset role;`)
    const survived = await client.query<{ n: number }>(`select count(*)::int as n from member.member_roles where member_id = '${adminId}' and role_key = 'admin'`)
    assert.equal(survived.rows[0].n, 1)
    await client.exec(`insert into member.member_roles values ('${memberId}', 'events', 'test', now()); set role member_app;`)
    const limited = await client.query<{ permissions: string[] }>(`select app_private.permissions_for('permission-member') as permissions`)
    assert.deepEqual(limited.rows[0].permissions, ['event.manage'])
    assert.equal((await client.query(`select * from member.members`)).rows.length, 1)
    await client.exec(`reset role; insert into member.member_roles values ('${memberId}', 'reviewer', 'test', now()); set role member_app;`)
    await assert.rejects(client.exec(`update member.members set registered_name = 'forged', application_version = application_version + 1 where member_id = '${adminId}'`), /member.edit is required/)
    await client.exec(`select set_config('app.current_user_id', 'permission-admin', false), set_config('app.current_user_role', '', false)`)
    await client.exec(`update member.members set member_status = 'active', reviewed_at = now(), reviewed_by_user_id = 'permission-admin', application_version = application_version + 1 where member_id = '${memberId}'`)
    const approved = await client.query<{ allowed: boolean }>(`select app_private.has_permission('permission-member', 'member.read_public') as allowed`)
    assert.equal(approved.rows[0].allowed, true)
    await client.exec(`delete from member.member_roles where member_id = '${memberId}' and role_key = 'events'`)
    const revoked = await client.query<{ allowed: boolean }>(`select app_private.has_permission('permission-member', 'event.manage') as allowed`)
    assert.equal(revoked.rows[0].allowed, false)
  } finally { await client.close() }
})

// API（findPermissions）と RLS（app_private.permissions_for）は、同じたどり方で権限を求める。
// 片方だけ変えると答えが食い違うので、立場の違う 3 人について一致を確かめる。
// 認証処理は呼び出し元が決まる前に権限を読むので、app.current_user_id が空の状態で読む。
test('API と RLS は同じ権限を求める', async () => {
  const client = await PGlite.create()
  const adminId = '00000000-0000-4000-8000-000000000501'
  const memberId = '00000000-0000-4000-8000-000000000502'
  try {
    await applyMigrations(client)
    await applyAsNewUser(client, { userId: 'same-admin', memberId: adminId })
    await promoteToAdmin(client, 'same-admin')
    await approveMember(client, 'same-admin', adminId)
    await applyAsNewUser(client, { userId: 'same-member', memberId })

    // same-member には、同じ権限（member.review）を含む 2 つのロールを付ける。
    // same-outsider はログインしただけで、部員の行がない。
    await client.exec(`
      insert into app_auth."user" (id, name, email, email_verified, created_at, updated_at)
      values ('same-outsider', 'same-outsider', 'same-outsider@example.test', true, now(), now());
      insert into member.app_accounts (user_id) values ('same-outsider');
      insert into member.app_roles (role_key, display_name) values ('reviewer', 'Reviewer'), ('lead', 'Lead');
      insert into member.role_permissions values
        ('reviewer', 'member.review', now()), ('reviewer', 'member.read_private', now()),
        ('lead', 'member.review', now()), ('lead', 'event.manage', now());
      insert into member.member_roles values
        ('${memberId}', 'reviewer', 'test', now()), ('${memberId}', 'lead', 'test', now());
      select set_config('app.current_user_id', '', false);
      set role member_app;
    `)

    const db = drizzle(client)
    const expected: Record<string, string[]> = {
      'same-admin': [...CHECKED_PERMISSIONS].sort(),
      'same-member': ['event.manage', 'member.read_private', 'member.review'],
      'same-outsider': [],
    }
    for (const [userId, permissions] of Object.entries(expected)) {
      const fromApi = (await findPermissions(db as never, userId)).sort()
      const fromRls = await client.query<{ permissions: string[] }>(
        'select app_private.permissions_for($1) as permissions',
        [userId],
      )
      assert.deepEqual(fromApi, [...fromRls.rows[0].permissions].sort(), `${userId}: API と RLS で答えが違う`)
      assert.deepEqual(fromApi, permissions, `${userId}: 権限が想定と違う`)
    }
  } finally {
    await client.close()
  }
})

// RLS の 2 つの原則（docs/aidlc/components.md 3.6）を確かめる。
//   原則 1：RLS は API より緩い。部員を管理する権限のどれか 1 つだけでも、部員の行がすべて読める。
//   原則 2：RLS が止めるのは、他人の個人情報の流出と、権限の拡大だけ。
test('RLS は API より緩く、個人情報の流出と権限の拡大だけを止める', async () => {
  const client = await PGlite.create()
  const id = (n: number) => `00000000-0000-4000-8000-000000000${n}`
  try {
    await applyMigrations(client)
    await applyAsNewUser(client, { userId: 'rls-admin', memberId: id(601) })
    await promoteToAdmin(client, 'rls-admin')
    await approveMember(client, 'rls-admin', id(601))
    await applyAsNewUser(client, { userId: 'rls-reader', memberId: id(602) })
    await applyAsNewUser(client, { userId: 'rls-reviewer', memberId: id(603) })
    await applyAsNewUser(client, { userId: 'rls-editor', memberId: id(604) })
    await applyAsNewUser(client, { userId: 'rls-plain', memberId: id(605) })

    // 部員を管理する権限を 1 つずつ持つロールを作る。
    // 606 はロールを持つが誰とも結び付いていない部員、607 はロールのない部員。
    await client.exec(`
      insert into member.app_roles (role_key, display_name) values
        ('reader', 'Reader'), ('reviewer', 'Reviewer'), ('editor', 'Editor'), ('events', 'Events');
      insert into member.role_permissions values
        ('reader', 'member.read_private', now()), ('reviewer', 'member.review', now()),
        ('editor', 'member.edit', now()), ('events', 'event.manage', now());
      insert into member.member_roles values
        ('${id(602)}', 'reader', 'test', now()), ('${id(603)}', 'reviewer', 'test', now()),
        ('${id(604)}', 'editor', 'test', now());
      insert into app_auth."user" (id, name, email, email_verified, created_at, updated_at)
      values ('rls-outsider', 'rls-outsider', 'rls-outsider@example.test', true, now(), now());
      insert into member.app_accounts (user_id) values ('rls-outsider');
      select set_config('app.current_user_id', 'rls-admin', false);
      insert into member.members (member_id, registered_name, grade_id, emergency_contact, student_id, student_email)
      values ('${id(606)}', 'with role', 1, 'contact', 'WITHROLE', 'with-role@student.example'),
             ('${id(607)}', 'fresh', 1, 'contact', 'FRESH', 'fresh@student.example');
      insert into member.member_roles values ('${id(606)}', 'events', 'test', now());
    `)
    const total = (await client.query<{ n: number }>('select count(*)::int as n from member.members')).rows[0].n

    await client.exec('set role member_app')
    const visibleTo = async (userId: string) => {
      await client.query(`select set_config('app.current_user_id', $1, false)`, [userId])
      return (await client.query<{ n: number }>('select count(*)::int as n from member.members')).rows[0].n
    }

    // 原則 1：管理する権限のどれか 1 つで、すべての部員が見える（黙って 0 件にならない）
    assert.equal(await visibleTo('rls-reader'), total, 'member.read_private だけで全員が見える')
    assert.equal(await visibleTo('rls-reviewer'), total, 'member.review だけで全員が見える')
    assert.equal(await visibleTo('rls-editor'), total, 'member.edit だけで全員が見える')

    // 原則 1：守らない表は、アプリの接続ユーザーにすべて許している
    const openPolicies = await client.query<{ tablename: string; qual: string; with_check: string }>(`
      select tablename, qual, with_check from pg_policies
      where tablename in ('event_messages', 'community_identities', 'community_memberships')
      order by tablename
    `)
    assert.deepEqual(
      openPolicies.rows.map((row) => [row.tablename, row.qual, row.with_check]),
      [
        ['community_identities', 'true', 'true'],
        ['community_memberships', 'true', 'true'],
        ['event_messages', 'true', 'true'],
      ],
    )

    // 原則 2：管理する権限のない部員には、他人の個人情報が見えない
    assert.equal(await visibleTo('rls-plain'), 1, '自分の行だけが見える')

    // 原則 2：アカウントの結び付けで権限を広げられない
    await assert.rejects(
      client.exec(`update member.app_accounts set member_id = '${id(607)}' where user_id = 'rls-plain'`),
      /only the account owner or a member manager/,
      '結び付け済みのアカウントを、本人が別の部員に付け替えられない',
    )
    await client.query(`select set_config('app.current_user_id', 'rls-outsider', false)`)
    await assert.rejects(
      client.exec(`update member.app_accounts set member_id = '${id(606)}' where user_id = 'rls-outsider'`),
      /only the account owner or a member manager/,
      'ロールを持つ部員に、自分を結び付けられない',
    )
    await client.query(`select set_config('app.current_user_id', 'rls-newcomer', false)`)
    await assert.rejects(
      client.exec(`insert into member.app_accounts (user_id, member_id) values ('rls-newcomer', '${id(606)}')`),
      /only the account owner or a member manager/,
      'ロールを持つ部員に結び付いたアカウントを、新しく追加できない',
    )
    await client.query(`select set_config('app.current_user_id', 'rls-outsider', false)`)
    await client.exec(`update member.app_accounts set member_id = '${id(607)}' where user_id = 'rls-outsider'`)
    const linked = await client.query<{ member_id: string }>(`select member_id from member.app_accounts where user_id = 'rls-outsider'`)
    assert.equal(linked.rows[0].member_id, id(607), 'ロールのない部員には、本人が結び付けられる（入部申請）')
  } finally {
    await client.close()
  }
})

// リアクション一覧の API は reaction.read だけを求め、部員の情報を出す。RLS がそれを拒むと、
// エラーにならずに部員の情報だけが消える（原則 1 の違反）。読み取りだけを許し、書き込みは許さない。
test('reaction.read だけを持つ人は、部員の情報を読めるが変えられない', async () => {
  const client = await PGlite.create()
  const admin = '00000000-0000-4000-8000-000000000611'
  const reactionReader = '00000000-0000-4000-8000-000000000612'
  const other = '00000000-0000-4000-8000-000000000613'
  try {
    await applyMigrations(client)
    await applyAsNewUser(client, { userId: 'reaction-admin', memberId: admin })
    await promoteToAdmin(client, 'reaction-admin')
    await approveMember(client, 'reaction-admin', admin)
    await applyAsNewUser(client, { userId: 'reaction-reader', memberId: reactionReader })
    await approveMember(client, 'reaction-admin', reactionReader)
    await applyAsNewUser(client, { userId: 'reaction-other', memberId: other })
    await approveMember(client, 'reaction-admin', other)
    await client.exec(`
      insert into member.member_directory_profiles (member_id, display_name) values ('${other}', 'Other')
      on conflict do nothing;
      insert into member.app_roles (role_key, display_name) values ('events', 'Events');
      insert into member.role_permissions (role_key, permission_key) values ('events', 'reaction.read');
      insert into app_auth."user" (id, name, email, email_verified, created_at, updated_at)
      values ('reaction-unlinked', 'x', 'reaction-unlinked@example.test', true, now(), now());
      insert into member.app_accounts (user_id) values ('reaction-unlinked');
    `)

    const visibleRows = async (table: string) =>
      (await client.query(`select 1 from member.${table} where member_id = '${other}'`)).rows.length
    await client.exec(`set role member_app; select set_config('app.current_user_id', 'reaction-reader', false);`)
    assert.equal(await visibleRows('members'), 0, 'reaction.read がなければ、他人の行は見えない')

    await client.exec(`
      reset role;
      insert into member.member_roles (member_id, role_key, granted_by_user_id)
      values ('${reactionReader}', 'events', 'reaction-admin');
      set role member_app;
      select set_config('app.current_user_id', 'reaction-reader', false);
    `)
    assert.equal(await visibleRows('members'), 1, '部員の行が読める')
    assert.equal(await visibleRows('member_directory_profiles'), 1, '公開プロフィールも読める')

    for (const write of [
      `update member.members set student_id = 'CHANGED' where member_id = '${other}'`,
      `update member.member_directory_profiles set display_name = 'Changed' where member_id = '${other}'`,
    ]) {
      assert.equal((await client.query(write)).affectedRows, 0, `他人の情報は変えられない: ${write}`)
    }
    await assert.rejects(
      client.exec(`update member.app_accounts set member_id = '${other}' where user_id = 'reaction-unlinked'`),
      /only the account owner or a member manager/,
      'アカウントを部員に結び付けられない',
    )
  } finally {
    await client.close()
  }
})

// U-5（FR-5.2・FR-5.3）：ロールの変更は履歴に残り、最後の管理者は外せない。
test('ロールの変更は履歴に残り、最後の管理者は外せない', async () => {
  const client = await PGlite.create()
  const firstAdmin = '00000000-0000-4000-8000-000000000701'
  const secondAdmin = '00000000-0000-4000-8000-000000000702'
  try {
    await applyMigrations(client)
    await applyAsNewUser(client, { userId: 'history-first', memberId: firstAdmin })
    await promoteToAdmin(client, 'history-first')
    await approveMember(client, 'history-first', firstAdmin)
    await applyAsNewUser(client, { userId: 'history-second', memberId: secondAdmin })
    await approveMember(client, 'history-first', secondAdmin)

    const historyOf = async (memberId: string) =>
      (await client.query<{ role_key: string; action: string; actor_user_id: string }>(
        `select role_key, action, actor_user_id from member.member_role_history
         where member_id = $1 order by history_id`,
        [memberId],
      )).rows

    // 1 人目の管理者が、2 人目に admin を付ける
    await client.exec(`
      set role member_app;
      select set_config('app.current_user_id', 'history-first', false);
      insert into member.member_roles (member_id, role_key, granted_by_user_id)
      values ('${secondAdmin}', 'admin', 'history-first');
    `)
    assert.deepEqual(await historyOf(secondAdmin), [
      { role_key: 'member', action: 'grant', actor_user_id: 'history-first' }, // 承認したときに付いた基本ロール
      { role_key: 'admin', action: 'grant', actor_user_id: 'history-first' },
    ], '付与が、付けた人と一緒に履歴に残る')

    // アプリからは履歴を書き換えられない
    await assert.rejects(
      client.exec(`insert into member.member_role_history (member_id, role_key, action, actor_user_id)
                   values ('${secondAdmin}', 'admin', 'revoke', 'forged')`),
      /permission denied/,
      '履歴を追加できない',
    )
    await assert.rejects(client.exec('delete from member.member_role_history'), /permission denied/, '履歴を消せない')
    await assert.rejects(
      client.exec(`update member.member_role_history set actor_user_id = 'forged'`),
      /permission denied/,
      '履歴を書き換えられない',
    )

    // 2 人目が、1 人目の admin を外す（管理者がまだ 1 人残るので許される）
    await client.exec(`
      select set_config('app.current_user_id', 'history-second', false);
      delete from member.member_roles where member_id = '${firstAdmin}' and role_key = 'admin';
    `)
    assert.deepEqual(
      (await historyOf(firstAdmin)).filter((row) => row.action === 'revoke'),
      [{ role_key: 'admin', action: 'revoke', actor_user_id: 'history-second' }],
      '剥奪が、外した人と一緒に履歴に残る',
    )

    // 最後の管理者は、自分の admin を外せない
    await assert.rejects(
      client.exec(`delete from member.member_roles where member_id = '${secondAdmin}' and role_key = 'admin'`),
      /at least one member must keep role.manage/,
      '最後の管理者は外せない',
    )
    const remaining = await client.query<{ n: number }>(
      `select count(*)::int as n from member.member_roles where member_id = '${secondAdmin}' and role_key = 'admin'`,
    )
    assert.equal(remaining.rows[0].n, 1, '取り消され、admin が残っている')

    // role.manage を含まないロールは、最後の管理者からでも外せる
    await client.exec(`delete from member.member_roles where member_id = '${secondAdmin}' and role_key = 'member'`)

    // アプリ以外（運用手順など）からの変更は 'operator' として残る
    await client.exec(`
      reset role;
      select set_config('app.current_user_id', '', false);
      insert into member.member_roles (member_id, role_key, granted_by_user_id)
      values ('${firstAdmin}', 'admin', 'operator:test');
    `)
    assert.equal((await historyOf(firstAdmin)).at(-1)?.actor_user_id, 'operator')
  } finally {
    await client.close()
  }
})

// U-6（FR-4.7）：退部するとロールが外れる。最後の管理者は退部させられない。
test('退部するとロールが外れ、最後の管理者は退部させられない', async () => {
  const client = await PGlite.create()
  const admin = '00000000-0000-4000-8000-000000000801'
  const leaver = '00000000-0000-4000-8000-000000000802'
  try {
    await applyMigrations(client)
    await applyAsNewUser(client, { userId: 'withdraw-admin', memberId: admin })
    await promoteToAdmin(client, 'withdraw-admin')
    await approveMember(client, 'withdraw-admin', admin)
    await applyAsNewUser(client, { userId: 'withdraw-leaver', memberId: leaver })
    await approveMember(client, 'withdraw-admin', leaver)

    const rolesOf = async (memberId: string) =>
      (await client.query<{ role_key: string }>(
        'select role_key from member.member_roles where member_id = $1 order by role_key',
        [memberId],
      )).rows.map((row) => row.role_key)
    const withdrawal = (memberId: string) => `
      update member.members
      set member_status = 'withdrawn', reviewed_at = now(), reviewed_by_user_id = 'withdraw-admin',
          review_reason = 'test', application_version = application_version + 1
      where member_id = '${memberId}';
    `

    // leaver に役職のロールも付けておく
    await client.exec(`
      set role member_app;
      select set_config('app.current_user_id', 'withdraw-admin', false);
      insert into member.member_roles (member_id, role_key, granted_by_user_id)
      values ('${leaver}', 'admin', 'withdraw-admin');
    `)
    assert.deepEqual(await rolesOf(leaver), ['admin', 'member'])

    // 退部の処理だけで、すべてのロールが外れる
    await client.exec(withdrawal(leaver))
    assert.deepEqual(await rolesOf(leaver), [], '退部でロールがすべて外れる')
    const revoked = await client.query<{ role_key: string; actor_user_id: string }>(`
      select role_key, actor_user_id from member.member_role_history
      where member_id = '${leaver}' and action = 'revoke' order by role_key
    `)
    assert.deepEqual(revoked.rows, [
      { role_key: 'admin', actor_user_id: 'withdraw-admin' },
      { role_key: 'member', actor_user_id: 'withdraw-admin' },
    ], '外れた記録が、退部させた人の名前で履歴に残る')

    // 最後の管理者は退部させられない。退部の操作ごと取り消される
    await assert.rejects(drizzle(client).execute(sql.raw(withdrawal(admin))), (error) => {
      assert.equal(conflictFromDatabase(error)?.code, 'last_role_manager', '制約の名前から、API の応答に変わる')
      return true
    }, '最後の管理者は退部させられない')
    const status = await client.query<{ member_status: string }>(`select member_status from member.members where member_id = '${admin}'`)
    assert.equal(status.rows[0].member_status, 'active', '退部が取り消され、在籍のまま')
    assert.deepEqual(await rolesOf(admin), ['admin', 'member'], 'ロールも残っている')
  } finally {
    await client.close()
  }
})

// API の応答は制約の名前で決まる。名前は migration 側にあるので、本物のエラーで対応を確かめる。
test('学籍番号・学生メールの重複は、制約の名前から API の応答に変わる', async () => {
  const client = await PGlite.create()
  try {
    await applyMigrations(client)
    await applyAsNewUser(client, { userId: 'dup-first', memberId: '00000000-0000-4000-8000-000000000811' })
    const insertMember = (studentId: string, studentEmail: string) => drizzle(client).execute(sql`
      insert into member.members (member_id, registered_name, grade_id, emergency_contact, student_id, student_email)
      values ('00000000-0000-4000-8000-000000000812', 'dup', 1, 'contact', ${studentId}, ${studentEmail})
    `)
    const codeOf = (expected: string) => (error: unknown) => {
      assert.equal(conflictFromDatabase(error)?.code, expected)
      return true
    }
    await assert.rejects(insertMember('DUP-FIRST', 'other@student.example'), codeOf('student_id_conflict'))
    await assert.rejects(insertMember('OTHER', 'dup-first@student.example'), codeOf('student_email_conflict'))
  } finally {
    await client.close()
  }
})
