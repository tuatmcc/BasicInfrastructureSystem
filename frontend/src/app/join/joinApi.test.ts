import assert from 'node:assert/strict'
import test from 'node:test'
import { createCommunitySelfClient, createMemberClient } from '@/lib/client'
import { submitApplication } from './joinApi'
import type { JoinSubmission } from './joinFormUtils'

const application = {
  name: '山田 太郎',
  grade: 1,
  emergencyContact: '090-0000-0000',
  studentId: 'S001',
  studentEmail: 's001@student.example',
  insurance: true,
  someAllergy: false,
  allergyDetails: null,
}

// API の応答だけを置き換えて、submitApplication を動かす
const submit = async (submission: JoinSubmission, respond: { verify: () => Response; member: () => Response }) => {
  const original = globalThis.fetch
  const calls: { path: string; body: unknown }[] = []
  globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname
    calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null })
    return path.endsWith('/verify') ? respond.verify() : respond.member()
  }
  try {
    const result = await submitApplication(
      { memberClient: createMemberClient(), communitySelfClient: createCommunitySelfClient() },
      submission,
    ).catch((error: Error) => error.message)
    return { result, calls }
  } finally {
    globalThis.fetch = original
  }
}

test('申請するときは、先に Discord の参加を確かめ、証明書を付けて送る', async () => {
  const { result, calls } = await submit({ kind: 'create', payload: application }, {
    verify: () => Response.json({ certificate: 'certificate-1' }),
    member: () => Response.json({ memberStatus: 'pending' }, { status: 201 }),
  })
  assert.deepEqual(result, { memberStatus: 'pending' })
  assert.deepEqual(calls, [
    { path: '/api/v0/user/me/identities/discord/verify', body: null },
    { path: '/api/v0/member/join', body: { ...application, membershipCertificate: 'certificate-1' } },
  ])
})

test('サーバーに参加していなければ、申請を送らずに理由を伝える', async () => {
  const { result, calls } = await submit({ kind: 'create', payload: application }, {
    verify: () => Response.json({ code: 'DISCORD_GUILD_MEMBERSHIP_REQUIRED', message: '' }, { status: 412 }),
    member: () => Response.json({}),
  })
  assert.match(String(result), /サーバーに参加していません/)
  assert.equal(calls.length, 1)
})

test('審査待ちの内容を直すだけなら、参加を確かめ直さない', async () => {
  const { calls } = await submit({ kind: 'update-pending', payload: { ...application, expectedVersion: 1 } }, {
    verify: () => Response.json({}, { status: 500 }),
    member: () => Response.json({ memberStatus: 'pending' }),
  })
  assert.deepEqual(calls.map((call) => call.path), ['/api/v0/member/me'])
})
