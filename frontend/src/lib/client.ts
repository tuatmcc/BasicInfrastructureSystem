import { hc } from 'hono/client'
import type { App as MemberApp } from '@backend/index'
import type { App as CommunityApp } from '@community/index'
import { createLoginCertificateHeaders } from './login-certificate'
import { requestCertificateHeaders } from './permission-certificate'

type Headers = Record<string, string>

// ブラウザでは、ログイン用の Cookie を自動で付けて送る
const fetchWithCookie = (url: string | URL | Request, options?: RequestInit) =>
  fetch(url, { ...options, credentials: 'include' })

// community の、本人のことだけを扱う API（/api/v0/user/me）を呼ぶ。
// 証明書を付けない。member が落ちていても使える。
const createCommunitySelfClient = (headers: Headers) =>
  hc<CommunityApp>(process.env.NEXT_PUBLIC_COMMUNITY_API_URL || 'http://localhost:8787', {
    headers,
    fetch: fetchWithCookie,
  })

// member の API を呼ぶ。
// ログインの表は community が持つので、画面が community からログインの証明書をもらって渡す。
// 期限（1 分）が近づくまで使い回す（docs/aidlc/components.md 2.4）。
const createMemberClient = (communitySelfClient: CommunityClient, headers: Headers) => {
  const loginCertificateHeaders = createLoginCertificateHeaders(communitySelfClient)
  return hc<MemberApp>(process.env.NEXT_PUBLIC_MEMBER_API_URL || 'http://localhost:8788', {
    headers: async () => ({ ...headers, ...await loginCertificateHeaders() }),
    fetch: fetchWithCookie,
  })
}

// community の、権限の要る API を呼ぶ。
// member と community は通信しないので、画面が member から権限の証明書をもらって渡す。
// 証明書は 1 回しか使えないので、リクエストのたびにもらう（docs/aidlc/components.md 2.4）。
const createCommunityClient = (memberClient: MemberClient, headers: Headers) =>
  hc<CommunityApp>(process.env.NEXT_PUBLIC_COMMUNITY_API_URL || 'http://localhost:8787', {
    headers: async () => ({ ...headers, ...await requestCertificateHeaders(memberClient) }),
    fetch: fetchWithCookie,
  })

export type CommunityClient = ReturnType<typeof createCommunitySelfClient>
export type MemberClient = ReturnType<typeof createMemberClient>

// 3 つをまとめて作る。証明書の受け渡しでつながっているので、必ず一緒に使う。
export const createClients = (headers: Headers = {}) => {
  const communitySelfClient = createCommunitySelfClient(headers)
  const memberClient = createMemberClient(communitySelfClient, headers)
  const communityClient = createCommunityClient(memberClient, headers)
  return { memberClient, communityClient, communitySelfClient }
}

// ブラウザで使うもの。サーバーで動くページでは server-clients.ts を使う。
// サーバーで使うと、覚えている証明書が別の人のリクエストと混ざってしまう。
export const { memberClient: client, communityClient, communitySelfClient } = createClients()
