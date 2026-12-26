import assert from 'node:assert/strict'
import test from 'node:test'
import { createCommunityClient, createMemberClient } from '@/lib/client'
import { loadDirectory } from './directoryApi'

const memberOf = (n: number) => ({
  memberId: `member-${n}`,
  userId: `user-${n}`,
  displayName: `部員${n}`,
  gradeCode: 'B1',
  displayGrade: 'B1',
  skills: [],
  interests: [],
  currentActivities: '',
  bio: '',
})

// API の応答だけを置き換えて、loadDirectory を動かす
const load = async (searchIdentities: () => Response) => {
  const original = { fetch: globalThis.fetch, error: console.error }
  let searchedIds: unknown
  console.error = () => {}
  globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path.endsWith('/permission/certificate')) return Response.json({ certificate: 'certificate' })
    if (path.endsWith('/directory')) return Response.json([memberOf(1), memberOf(2)])
    searchedIds = JSON.parse(String(init?.body)).userIds
    return searchIdentities()
  }
  try {
    const memberClient = createMemberClient()
    const directory = await loadDirectory({ memberClient, communityClient: createCommunityClient(memberClient) })
    return { directory, searchedIds }
  } finally {
    globalThis.fetch = original.fetch
    console.error = original.error
  }
}

test('名簿の人の Discord の情報を、同じ人に合わせる', async () => {
  const identity = { userId: 'user-2', provider: 'discord', communityId: 'guild', nickname: 'に', roles: ['部員'] }
  const { directory, searchedIds } = await load(() => Response.json([identity]))

  assert.deepEqual(searchedIds, ['user-1', 'user-2'])
  assert.equal(directory.communityAvailable, true)
  assert.deepEqual(directory.entries.map((entry) => [entry.displayName, entry.community?.nickname ?? null]), [
    ['部員1', null],
    ['部員2', 'に'],
  ])
})

test('community から取得できなくても名簿は出し、取得できなかったことがわかる', async () => {
  const { directory } = await load(() => Response.json({}, { status: 500 }))
  assert.equal(directory.communityAvailable, false)
  assert.equal(directory.entries.length, 2)
})
