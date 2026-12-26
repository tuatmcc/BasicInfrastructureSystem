import { hc } from 'hono/client'
import type { App as MemberApp } from '@backend/index'
import type { App as CommunityApp } from '@community/index'
import { requestCertificateHeaders } from './permission-certificate'

type Headers = Record<string, string>

// ブラウザでは、ログイン用の Cookie を自動で付けて送る
const fetchWithCookie = (url: string | URL | Request, options?: RequestInit) =>
  fetch(url, { ...options, credentials: 'include' })

export const createMemberClient = (headers: Headers = {}) =>
  hc<MemberApp>(process.env.NEXT_PUBLIC_MEMBER_API_URL || 'http://localhost:8788', {
    headers,
    fetch: fetchWithCookie,
  })

export type MemberClient = ReturnType<typeof createMemberClient>

// community の、権限の要る API を呼ぶ。
// member と community は通信しないので、画面が member から権限の証明書をもらって渡す。
// 証明書は 1 回しか使えないので、リクエストのたびにもらう（docs/aidlc/components.md 2.4）。
export const createCommunityClient = (memberClient: MemberClient, headers: Headers = {}) =>
  hc<CommunityApp>(process.env.NEXT_PUBLIC_COMMUNITY_API_URL || 'http://localhost:8787', {
    headers: async () => ({ ...headers, ...await requestCertificateHeaders(memberClient) }),
    fetch: fetchWithCookie,
  })

export type CommunityClient = ReturnType<typeof createCommunityClient>

// community の、本人のことだけを扱う API（/api/v0/user/me）を呼ぶ。
// 権限が要らないので証明書を付けない。member が落ちていても使える。
export const createCommunitySelfClient = () =>
  hc<CommunityApp>(process.env.NEXT_PUBLIC_COMMUNITY_API_URL || 'http://localhost:8787', {
    fetch: fetchWithCookie,
  })

// ブラウザで使うもの。サーバーで動くページでは server-clients.ts を使う。
export const client = createMemberClient()
export const communityClient = createCommunityClient(client)
export const communitySelfClient = createCommunitySelfClient()
