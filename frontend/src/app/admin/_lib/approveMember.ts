import type { CommunityClient, MemberClient } from '@/lib/client'
import { readMemberApiError } from './adminMemberUtils'

type Clients = { memberClient: MemberClient; communityClient: CommunityClient }
type Application = { memberId: string; userId: string; expectedVersion: number }

// community が断った理由（code）ごとの文章
const verificationMessages: Record<string, string> = {
  DISCORD_ACCOUNT_NOT_LINKED: '申請者のDiscordアカウントを確認できていないため、承認できません。',
  DISCORD_GUILD_MEMBERSHIP_REQUIRED: '申請者が対象のDiscordサーバーに参加していないため、承認できません。',
  DISCORD_SERVICE_UNAVAILABLE: 'Discordに確かめられませんでした。時間をおいて、もう一度承認してください。',
}

// 申請を承認する（docs/aidlc/components.md 2.5）。
//   1. community … 申請者が今も Discord サーバーに参加しているか確かめ、証明書を出す
//   2. member    … 証明書を受け取り、承認する
export const approveMember = async (
  { memberClient, communityClient }: Clients,
  { memberId, userId, expectedVersion }: Application,
) => {
  const verification = await communityClient.api.v0.identity[':userId'].verify.$post({ param: { userId } })
  if (verification.status !== 200) {
    const { code } = await verification.json()
    throw new Error(verificationMessages[code] ?? `申請者のDiscordの確認に失敗しました: ${verification.status}`)
  }
  const { certificate } = await verification.json()

  const response = await memberClient.api.v0.member[':id'].approve.$post({
    param: { id: memberId },
    json: { expectedVersion, membershipCertificate: certificate },
  })
  if (response.status === 428) throw new Error('Discordの確認の期限が切れました。もう一度承認してください。')
  if (response.status !== 200) throw await readMemberApiError(response, '承認に失敗しました')
}
