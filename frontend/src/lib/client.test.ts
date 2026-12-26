import assert from 'node:assert/strict'
import test from 'node:test'
import { createClients } from './client'

type Call = { url: string; login: string | null; permission: string | null }
type Respond = { login?: (count: number) => Response; permission?: (count: number) => Response }

const loginUrl = '/api/v0/user/me/login/certificate'
const permissionUrl = '/api/v0/member/me/permission/certificate'

// 本物の通信の代わりに、呼ばれた API と付いていた証明書を記録する
const withRecordedFetch = async (respond: Respond, run: (calls: Call[]) => Promise<void>) => {
  const original = globalThis.fetch
  const calls: Call[] = []
  const countOf = (url: string) => calls.filter((call) => call.url === url).length
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input)).pathname
    const headers = new Headers(init?.headers)
    calls.push({ url, login: headers.get('X-Login-Certificate'), permission: headers.get('X-Permission-Certificate') })
    if (url === loginUrl) {
      return respond.login?.(countOf(url)) ?? Response.json({ certificate: `login-${countOf(url)}` })
    }
    if (url === permissionUrl) {
      return respond.permission?.(countOf(url)) ?? Response.json({ certificate: `permission-${countOf(url)}` })
    }
    return Response.json([])
  }
  try {
    await run(calls)
  } finally {
    globalThis.fetch = original
  }
}

test('権限の証明書は毎回もらい、ログインの証明書は使い回す', async () => {
  await withRecordedFetch({}, async (calls) => {
    const { communityClient } = createClients()
    await communityClient.api.v0.message.$get()
    await communityClient.api.v0.message.$get()

    assert.deepEqual(calls, [
      { url: loginUrl, login: null, permission: null },
      { url: permissionUrl, login: 'login-1', permission: null },
      { url: '/api/v0/message', login: null, permission: 'permission-1' },
      { url: permissionUrl, login: 'login-1', permission: null },
      { url: '/api/v0/message', login: null, permission: 'permission-2' },
    ])
  })
})

test('member を同時に何回呼んでも、ログインの証明書をもらうのは 1 回だけ', async () => {
  await withRecordedFetch({}, async (calls) => {
    const { memberClient } = createClients()
    await Promise.all([memberClient.api.v0.grade.$get(), memberClient.api.v0.member.me.$get()])
    assert.deepEqual(calls.map((call) => call.login), [null, 'login-1', 'login-1'])
  })
})

test('ログインの証明書は、期限の 1 分が来る前に新しいものに替える', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 })
  await withRecordedFetch({}, async (calls) => {
    const { memberClient } = createClients()
    const certificateAt = async (milliseconds: number) => {
      t.mock.timers.setTime(milliseconds)
      await memberClient.api.v0.grade.$get()
      return calls.at(-1)?.login
    }
    assert.equal(await certificateAt(0), 'login-1')
    assert.equal(await certificateAt(49_000), 'login-1')
    assert.equal(await certificateAt(51_000), 'login-2')
  })
})

test('ログインの証明書をもらえなければ、member を呼ばずに理由を伝え、次は頼み直す', async () => {
  const login = (count: number) => count === 1
    ? Response.json({}, { status: 500 })
    : Response.json({ certificate: 'login-ok' })
  await withRecordedFetch({ login }, async (calls) => {
    const { memberClient } = createClients()
    await assert.rejects(memberClient.api.v0.grade.$get(), /ログイン状態を確認できませんでした/)
    assert.equal(calls.length, 1)

    await memberClient.api.v0.grade.$get()
    assert.equal(calls.at(-1)?.login, 'login-ok')
  })
})

test('ログアウトしていれば、権限の要る API でも、再ログインが必要だと伝える', async () => {
  await withRecordedFetch({ login: () => Response.json({}, { status: 401 }) }, async (calls) => {
    await assert.rejects(createClients().communityClient.api.v0.message.$get(), /再ログインしてください/)
    assert.equal(calls.length, 1)
  })
})

test('権限の証明書をもらえなければ、community を呼ばずに理由を伝える', async () => {
  await withRecordedFetch({ permission: () => Response.json({}, { status: 500 }) }, async (calls) => {
    await assert.rejects(createClients().communityClient.api.v0.message.$get(), /権限を確認できませんでした/)
    assert.deepEqual(calls.map((call) => call.url), [loginUrl, permissionUrl])
  })
})

test('本人のことだけを扱う API には、証明書を付けない', async () => {
  await withRecordedFetch({}, async (calls) => {
    await createClients().communitySelfClient.api.v0.user.me.identities.discord.verify.$post()
    assert.deepEqual(calls.map(({ login, permission }) => [login, permission]), [[null, null]])
  })
})
