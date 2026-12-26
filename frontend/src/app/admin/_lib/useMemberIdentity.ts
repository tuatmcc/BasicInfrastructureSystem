import { useQuery } from '@tanstack/react-query'
import type { InferResponseType } from 'hono/client'
import { communityClient, type CommunityClient } from '@/lib/client'
import { adminMemberQueryKey } from './adminMemberUtils'

// 型は API の定義から取り出す。API の応答が変われば、使う側で型エラーになって気づける。
export type MemberIdentity = InferResponseType<
  CommunityClient['api']['v0']['identity'][':userId']['$get'],
  200
>

// 部員 1 人の、Discord の情報とログイン用メールを読む。どちらも community が持っているので、
// 部員詳細（member）とは別に聞く（docs/aidlc/components.md 2.3）。
export const useMemberIdentity = (memberId: string, userId: string | undefined) => useQuery({
  // 部員詳細のキーの下に置く。承認などの後、部員詳細と一緒に読み直される
  queryKey: [...adminMemberQueryKey(memberId), 'identity'],
  enabled: userId !== undefined,
  queryFn: async (): Promise<MemberIdentity> => {
    const response = await communityClient.api.v0.identity[':userId'].$get({ param: { userId: userId! } })
    if (response.status !== 200) throw new Error(`Discordの情報の取得に失敗しました: ${response.status}`)
    return response.json()
  },
})
