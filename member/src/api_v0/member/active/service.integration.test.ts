// U-7（FR-3.2・3.4）：在籍中の人の情報だけを返す。
// 本物の migration を流したデータベースに、在籍状態の違う人を並べて確かめる。
import assert from 'node:assert/strict'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { Hono } from 'hono'
import { applyAsNewUser, applyMigrations, approveMember, promoteToAdmin } from '../../../../../share/testing/migrations'
import { createRlsDatabase } from '../../../core/db'
import type { AppContext } from '../../../core/types'
import { activeMemberRouter } from './router'

const memberIdOf = (n: number) => `00000000-0000-4000-8000-00000000000${n}`

// person-nomember はログインしただけで申請していない人、person-unknown はこのシステムにいない人
const everyone = [
  'person-active', 'person-pending', 'person-rejected', 'person-withdrawn', 'person-nomember', 'person-unknown',
]

const setUp = async () => {
  const client = await PGlite.create()
  await applyMigrations(client)
  await applyAsNewUser(client, { userId: 'admin', memberId: memberIdOf(9) })
  await promoteToAdmin(client, 'admin')
  await approveMember(client, 'admin', memberIdOf(9))

  await applyAsNewUser(client, { userId: 'person-active', memberId: memberIdOf(1) })
  await applyAsNewUser(client, { userId: 'person-pending', memberId: memberIdOf(2) })
  await applyAsNewUser(client, { userId: 'person-rejected', memberId: memberIdOf(3) })
  await applyAsNewUser(client, { userId: 'person-withdrawn', memberId: memberIdOf(4) })
  await applyAsNewUser(client, { userId: 'viewer', memberId: memberIdOf(7) })
  for (const n of [1, 4, 7]) await approveMember(client, 'admin', memberIdOf(n))
  for (const [n, status] of [[3, 'rejected'], [4, 'withdrawn']]) {
    await client.exec(`
      update public.members
      set member_status = '${status}', reviewed_at = now(), reviewed_by_user_id = 'admin',
          review_reason = 'test', application_version = application_version + 1
      where member_id = '${memberIdOf(Number(n))}'
    `)
  }
  // viewer は、リアクションを見る権限だけを持つ（イベント係のような人）
  await client.exec(`
    insert into public.app_accounts (user_id) values ('person-nomember');
    insert into public.member_directory_profiles (member_id, display_name, bio)
    values ('${memberIdOf(1)}', 'アクティブ', '自己紹介'), ('${memberIdOf(4)}', '退部した人', '残っている自己紹介');
    insert into public.app_roles (role_key, display_name) values ('events', 'イベント係');
    insert into public.role_permissions (role_key, permission_key) values ('events', 'reaction.read');
    insert into public.member_roles (member_id, role_key, granted_by_user_id) values ('${memberIdOf(7)}', 'events', 'admin');
  `)

  const searchAs = async (permissions: string[], userIds: string[]) => {
    const app = new Hono<AppContext>()
    app.use(async (c, next) => {
      const db = createRlsDatabase(drizzle(client) as never)
      db.setIdentity({ userId: 'viewer' })
      c.set('db', db)
      c.set('appUser', { id: 'viewer', name: 'Viewer', memberId: memberIdOf(7), permissions })
      await next()
    })
    app.route('/', activeMemberRouter)
    const response = await app.request('/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userIds }),
    })
    return { response, body: await response.json() as any }
  }
  return { client, searchAs }
}

test('指定した人のうち、在籍中の人の情報だけが返る', async () => {
  const { client, searchAs } = await setUp()
  try {
    const { response, body } = await searchAs(['reaction.read'], everyone)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('Cache-Control') ?? '', /no-store/, 'どこにも保存させない')
    assert.deepEqual(body, [{
      userId: 'person-active',
      memberId: memberIdOf(1),
      name: 'person-active',
      displayName: 'アクティブ',
      displayGrade: 'B1',
      studentId: 'PERSON-ACTIVE',
      studentEmail: 'person-active@student.example',
      emergencyContact: 'contact',
      insurance: false,
      someAllergy: false,
      allergyDetails: null,
      skills: [],
      interests: [],
      currentActivities: '',
      bio: '自己紹介',
    }])

    assert.deepEqual((await searchAs(['reaction.read'], [])).body, [], '誰も指定しなければ空')
    assert.deepEqual(
      (await searchAs(['reaction.read'], ['person-active'])).body.length, 1,
      '指定していない在籍者（admin など）は含まれない',
    )
  } finally {
    await client.close()
  }
})

test('reaction.read を持たない人は使えない', async () => {
  const { client, searchAs } = await setUp()
  try {
    const { response, body } = await searchAs(['event.manage', 'member.read_public'], everyone)
    assert.equal(response.status, 403)
    assert.equal(body.code, 'forbidden')
  } finally {
    await client.close()
  }
})
