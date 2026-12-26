import assert from 'node:assert/strict'
import test from 'node:test'
import { createCommunityClient, createMemberClient } from '@/lib/client'
import { MemberApiError } from './adminMemberUtils'
import { approveMember } from './approveMember'

// API の応答だけを置き換えて、approveMember を動かす
const approve = async (respond: { verify: () => Response; approve: () => Response }) => {
  const original = globalThis.fetch
  const calls: { path: string; body: unknown }[] = []
  globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path.endsWith('/permission/certificate')) return Response.json({ certificate: 'permission' })
    calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null })
    return path.endsWith('/verify') ? respond.verify() : respond.approve()
  }
  try {
    const memberClient = createMemberClient()
    const error = await approveMember(
      { memberClient, communityClient: createCommunityClient(memberClient) },
      { memberId: 'member-1', userId: 'user-1', expectedVersion: 3 },
    ).then(() => null, (cause: Error) => cause)
    return { error, calls }
  } finally {
    globalThis.fetch = original
  }
}

test('申請者の参加を確かめてもらい、受け取った証明書を付けて承認する', async () => {
  const { error, calls } = await approve({
    verify: () => Response.json({ certificate: 'membership' }),
    approve: () => Response.json({}),
  })
  assert.equal(error, null)
  assert.deepEqual(calls, [
    { path: '/api/v0/identity/user-1/verify', body: null },
    { path: '/api/v0/member/member-1/approve', body: { expectedVersion: 3, membershipCertificate: 'membership' } },
  ])
})

test('参加を確かめられなければ承認せず、申請の更新の競合（409）とは区別する', async () => {
  const { error, calls } = await approve({
    verify: () => Response.json({ code: 'DISCORD_ACCOUNT_NOT_LINKED', message: '' }, { status: 409 }),
    approve: () => Response.json({}),
  })
  assert.match(error?.message ?? '', /Discordアカウントを確認できていない/)
  assert.equal(error instanceof MemberApiError, false)
  assert.equal(calls.length, 1)
})

test('申請が別の操作で更新されていたら、そのことがわかるエラーにする', async () => {
  const { error } = await approve({
    verify: () => Response.json({ certificate: 'membership' }),
    approve: () => Response.json({ error: 'conflict', code: 'version_conflict' }, { status: 409 }),
  })
  assert.equal((error as MemberApiError).status, 409)
})
