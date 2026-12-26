import type { MemberIdentity } from '../_lib/useMemberIdentity'
import { formatMemberDate } from '../_lib/adminMemberUtils'
import Field from './Field'

type MemberDiscordSectionProps = {
  /** まだ読み込んでいないか、取得できなかったときは undefined */
  identity: MemberIdentity | undefined
  hasError: boolean
}

const Content = ({ identity, hasError }: MemberDiscordSectionProps) => {
  // 取得できなかったときに「情報がありません」と出すと、本人確認をしていない人に見えてしまう
  if (hasError) {
    return <p className="mt-4 rounded-xl bg-red-50 p-4 text-sm text-red-700 dark:bg-red-950/20 dark:text-red-300">Discordの情報を取得できませんでした。時間をおいて、ページを読み込み直してください。</p>
  }
  if (!identity) {
    return <p className="mt-4 text-sm text-slate-500 dark:text-zinc-400">読み込んでいます…</p>
  }
  if (!identity.membership) {
    return <p className="mt-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">Discordの検証済み情報がありません。</p>
  }

  const { membership } = identity
  return (
    <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Field label="Username">{membership.username}</Field>
      <Field label="表示名">{membership.providerDisplayName || '—'}</Field>
      <Field label="サーバーニックネーム">{membership.nickname || '—'}</Field>
      <Field label="Community ID" mono>{membership.communityId}</Field>
      <Field label="Roles">{membership.roles.join(', ') || '—'}</Field>
      <Field label="確認日時">{formatMemberDate(membership.verifiedAt)}</Field>
      <Field label="最終照合">{formatMemberDate(membership.lastCheckedAt)}</Field>
    </dl>
  )
}

export default function MemberDiscordSection(props: MemberDiscordSectionProps) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <h2 className="font-bold text-slate-950 dark:text-white">Discord本人確認</h2>
      <Content {...props} />
    </section>
  )
}
