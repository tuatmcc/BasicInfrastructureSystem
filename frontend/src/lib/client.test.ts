import assert from 'node:assert/strict'
import test from 'node:test'
import { createCommunityClient, createCommunitySelfClient, createMemberClient } from './client'

type Call = { url: string; method: string; certificate: string | null }

// 本物の通信の代わりに、呼ばれた API を記録する
const withRecordedFetch = async (
  issueCertificate: (count: number) => Response,
  run: (calls: Call[]) => Promise<void>,
) => {
  const original = globalThis.fetch
  const calls: Call[] = []
  let issued = 0
  globalThis.fetch = async (input, init) => {
    const url = String(input)
    calls.push({
      url: new URL(url).pathname,
      method: init?.method ?? 'GET',
      certificate: new Headers(init?.headers).get('X-Permission-Certificate'),
    })
    return url.endsWith('/permission/certificate') ? issueCertificate(issued += 1) : Response.json([])
  }
  try {
    await run(calls)
  } finally {
    globalThis.fetch = original
  }
}

test('権限の要る API を呼ぶたびに、新しい証明書をもらって付ける', async () => {
  await withRecordedFetch((count) => Response.json({ certificate: `certificate-${count}` }), async (calls) => {
    const communityClient = createCommunityClient(createMemberClient())
    await communityClient.api.v0.message.$get()
    await communityClient.api.v0.message.$get()

    assert.deepEqual(calls, [
      { url: '/api/v0/member/me/permission/certificate', method: 'POST', certificate: null },
      { url: '/api/v0/message', method: 'GET', certificate: 'certificate-1' },
      { url: '/api/v0/member/me/permission/certificate', method: 'POST', certificate: null },
      { url: '/api/v0/message', method: 'GET', certificate: 'certificate-2' },
    ])
  })
})

test('証明書をもらえなければ、community を呼ばずに理由を伝える', async () => {
  await withRecordedFetch(() => Response.json({}, { status: 401 }), async (calls) => {
    const communityClient = createCommunityClient(createMemberClient())
    await assert.rejects(communityClient.api.v0.message.$get(), /再ログインしてください/)
    assert.equal(calls.length, 1)
  })
  await withRecordedFetch(() => Response.json({}, { status: 500 }), async () => {
    const communityClient = createCommunityClient(createMemberClient())
    await assert.rejects(communityClient.api.v0.message.$get(), /権限を確認できませんでした/)
  })
})

test('本人のことだけを扱う API には、証明書を付けない', async () => {
  await withRecordedFetch(() => Response.json({}, { status: 500 }), async (calls) => {
    await createCommunitySelfClient().api.v0.user.me.identities.discord.verify.$post()
    assert.deepEqual(calls.map((call) => call.certificate), [null])
  })
})
