import type { CommunityClient, MemberClient } from '@/lib/client'
import type { JoinSubmission } from './joinFormUtils'

type Clients = { memberClient: MemberClient; communitySelfClient: CommunityClient }

// community が断った理由（code）ごとに、申請する人が次にすることを伝える
const verificationMessages: Record<string, string> = {
  DISCORD_ACCOUNT_NOT_LINKED: 'Discordが連携されていません。先に「Discordを連携」を押してください。',
  DISCORD_GUILD_MEMBERSHIP_REQUIRED: '対象のDiscordサーバーに参加していません。参加してから、もう一度送信してください。',
  DISCORD_REAUTHENTICATION_REQUIRED: 'Discordとの連携が切れています。ログインし直してから、もう一度送信してください。',
  DISCORD_SERVICE_UNAVAILABLE: 'Discordに確かめられませんでした。時間をおいて、もう一度送信してください。',
}

// Discord サーバーに参加していることを community に確かめてもらい、証明書を受け取る。
// 証明書は 1 分以内に 1 回しか使えないので、送信のたびにもらう（docs/aidlc/components.md 2.4）。
const requestMembershipCertificate = async (communitySelfClient: CommunityClient) => {
  const response = await communitySelfClient.api.v0.user.me.identities.discord.verify.$post()
  if (response.status === 200) return (await response.json()).certificate

  const { code } = await response.json()
  throw new Error(verificationMessages[code] ?? `Discordの確認に失敗しました: ${response.status}`)
}

// 新しい申請と再申請には、参加の証明書を付ける。審査待ちの内容を直すだけなら要らない。
const send = async ({ memberClient, communitySelfClient }: Clients, submission: JoinSubmission) => {
  if (submission.kind === 'update-pending') {
    return memberClient.api.v0.member.me.$put({ json: submission.payload })
  }
  const membershipCertificate = await requestMembershipCertificate(communitySelfClient)
  return memberClient.api.v0.member.join.$post({ json: { ...submission.payload, membershipCertificate } })
}

export const submitApplication = async (clients: Clients, submission: JoinSubmission) => {
  const response = await send(clients, submission)
  const status = response.status as number

  if (status === 409) throw new Error('申請状態が更新されています。ページを再読み込みしてください。')
  if (status === 401) throw new Error('ログイン状態を確認できません。再ログインしてください。')
  if (status === 428) throw new Error('Discordの確認の期限が切れました。もう一度送信してください。')
  if (!response.ok) throw new Error(`入部申請の保存に失敗しました: ${status}`)
  return response.json()
}
