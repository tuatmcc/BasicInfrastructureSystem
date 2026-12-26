import type { CommunityClient, MemberClient } from '@/lib/client'
import { toSafeDirectoryEntry, type DirectoryCommunity, type DirectoryEntry } from './directoryUtils'

type Clients = { memberClient: MemberClient; communityClient: CommunityClient }

// communityAvailable が false なら、Discord の情報を取得できなかった（情報がないのとは区別する）
export type Directory = { entries: DirectoryEntry[]; communityAvailable: boolean }

// 取得できなかったときは null
const fetchCommunities = async (communityClient: CommunityClient, userIds: string[]) => {
  try {
    const response = await communityClient.api.v0.identity.search.$post({ json: { userIds } })
    if (response.status === 200) {
      const identities = await response.json()
      return new Map<string, DirectoryCommunity>(identities.map((identity) => [identity.userId, identity]))
    }
    console.error('名簿の Discord の情報を取得できませんでした:', response.status)
  } catch (error) {
    console.error('名簿の Discord の情報を取得できませんでした:', error)
  }
  return null
}

// member と community は通信しないので、画面が両方に聞く（docs/aidlc/components.md 2.3）。
//   1. member    … 公開に同意した部員のプロフィール
//   2. community … その人たちの、サーバーでのニックネームとロール
export const loadDirectory = async ({ memberClient, communityClient }: Clients): Promise<Directory> => {
  const response = await memberClient.api.v0.member.directory.$get()
  const status = response.status as number
  if (status === 403) {
    throw new Error('部員台帳は承認済みの部員だけが閲覧できます。')
  }
  if (response.status !== 200) {
    throw new Error(`部員台帳の取得に失敗しました: ${status}`)
  }

  const members = await response.json()
  const communities = await fetchCommunities(communityClient, members.flatMap((member) => member.userId ?? []))
  return {
    entries: members.map((member) => toSafeDirectoryEntry({
      ...member,
      community: (member.userId && communities?.get(member.userId)) || null,
    })),
    communityAvailable: communities !== null,
  }
}
