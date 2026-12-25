'use client'

import { useState } from 'react'
import { formatMemberDate, type MemberStatus } from '../_lib/adminMemberUtils'
import { describeRoleError, roleActionLabels, type MemberRoleView } from '../_lib/memberRoleUtils'
import { useMemberRoles } from '../_lib/useMemberRoles'

// 部員詳細ページの「ロール」欄。
// 表示と操作の受け付けだけを行い、API のことは useMemberRoles に任せる。
//
// このファイルの部品：
//   MemberRoleSection … 欄の全体。確認・実行・結果の表示
//   HeldRoleList      … 今持っているロールと「外す」ボタン
//   GrantRoleForm     … 付けるロールを選ぶ欄。何を選んでいるかは、この部品だけが知っている
//   RoleHistoryList   … 変更履歴

type RoleOption = { roleKey: string; displayName: string }

const mutedTextClass = 'text-sm text-slate-500 dark:text-zinc-400'

const HeldRoleList = ({ roles, disabled, onRevoke }: {
  roles: MemberRoleView['heldRoles']
  disabled: boolean
  onRevoke: (role: RoleOption) => void
}) => {
  if (roles.length === 0) return <p className={`mt-4 ${mutedTextClass}`}>ロールはありません。</p>

  return (
    <ul className="mt-4 space-y-2">
      {roles.map((role) => (
        <li key={role.roleKey} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3 dark:border-zinc-800 dark:bg-zinc-950/60">
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">{role.displayName}</p>
            <p className="text-xs text-slate-500 dark:text-zinc-400">{formatMemberDate(role.grantedAt)} から</p>
          </div>
          {role.removable ? (
            <button
              type="button"
              onClick={() => onRevoke(role)}
              disabled={disabled}
              aria-label={`「${role.displayName}」を外す`}
              className="rounded-lg border border-red-200 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950/30"
            >
              外す
            </button>
          ) : (
            <span className="text-xs text-slate-500 dark:text-zinc-400">在籍中は外せません</span>
          )}
        </li>
      ))}
    </ul>
  )
}

const GrantRoleForm = ({ roles, disabled, onGrant }: {
  roles: MemberRoleView['grantableRoles']
  disabled: boolean
  onGrant: (role: RoleOption) => void
}) => {
  const [selectedKey, setSelectedKey] = useState('')
  // 付け終わったロールは候補から消えるので、選択も自然に「選んでください」へ戻る
  const selectedRole = roles.find((role) => role.roleKey === selectedKey)

  if (roles.length === 0) return null

  return (
    <div className="mt-4 flex flex-wrap items-end gap-3">
      <label className="min-w-48 flex-1">
        <span className="text-xs font-bold text-slate-600 dark:text-zinc-300">付けるロール</span>
        <select
          value={selectedRole?.roleKey ?? ''}
          onChange={(event) => setSelectedKey(event.target.value)}
          disabled={disabled}
          className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm text-slate-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-white"
        >
          <option value="">選んでください</option>
          {roles.map((role) => (
            <option key={role.roleKey} value={role.roleKey}>{role.displayName}</option>
          ))}
        </select>
      </label>
      <button
        type="button"
        onClick={() => selectedRole && onGrant(selectedRole)}
        disabled={disabled || !selectedRole}
        className="rounded-lg bg-blue-600 px-5 py-2 text-sm font-bold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        付ける
      </button>
    </div>
  )
}

const RoleHistoryList = ({ history }: { history: MemberRoleView['history'] }) => (
  <>
    <h3 className="mt-6 text-sm font-bold text-slate-950 dark:text-white">変更履歴</h3>
    {history.length === 0 ? (
      <p className={`mt-2 ${mutedTextClass}`}>履歴はありません。</p>
    ) : (
      <ol className="mt-2 divide-y divide-slate-100 dark:divide-zinc-800">
        {history.map((entry, index) => (
          <li key={`${entry.occurredAt}:${index}`} className="py-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-slate-900 dark:text-zinc-100">
                {entry.roleName}を{roleActionLabels[entry.action]}
              </p>
              <time className="text-xs text-slate-500 dark:text-zinc-400">{formatMemberDate(entry.occurredAt)}</time>
            </div>
            <p className="mt-1 break-all font-mono text-xs text-slate-500 dark:text-zinc-400">操作した人: {entry.actorUserId}</p>
          </li>
        ))}
      </ol>
    )}
  </>
)

type MemberRoleSectionProps = {
  memberId: string
  memberName: string
  memberStatus: MemberStatus
}

export default function MemberRoleSection({ memberId, memberName, memberStatus }: MemberRoleSectionProps) {
  const { view, loadError, grant, revoke, isChanging } = useMemberRoles(memberId)
  const [notice, setNotice] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  // 付ける・外すに共通の流れ：確認 → 実行 → 結果を表示
  const change = async (question: string, run: () => Promise<unknown>, doneMessage: string) => {
    if (!window.confirm(question)) return
    setNotice(null)
    setErrorMessage(null)
    try {
      await run()
      setNotice(doneMessage)
    } catch (error) {
      setErrorMessage(describeRoleError(error, 'ロールを変更できませんでした。時間をおいて、もう一度お試しください。'))
    }
  }

  const handleGrant = ({ roleKey, displayName }: RoleOption) =>
    change(`${memberName}さんに「${displayName}」を付けますか？`, () => grant(roleKey), `「${displayName}」を付けました。`)

  const handleRevoke = ({ roleKey, displayName }: RoleOption) =>
    change(`${memberName}さんから「${displayName}」を外しますか？`, () => revoke(roleKey), `「${displayName}」を外しました。`)

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <h2 className="font-bold text-slate-950 dark:text-white">ロール</h2>

      {notice && <p role="status" className="mt-4 rounded-xl bg-emerald-50 p-3 text-sm font-semibold text-emerald-700 dark:bg-emerald-950/20 dark:text-emerald-300">{notice}</p>}
      {errorMessage && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700 dark:bg-red-950/20 dark:text-red-300">{errorMessage}</p>}

      {/* 一度読めた内容は、後の読み直しに失敗しても消さない */}
      {view ? (
        <>
          <HeldRoleList roles={view.heldRoles} disabled={isChanging} onRevoke={handleRevoke} />
          {memberStatus === 'active' ? (
            <GrantRoleForm roles={view.grantableRoles} disabled={isChanging} onGrant={handleGrant} />
          ) : (
            <p className={`mt-4 ${mutedTextClass}`}>ロールを付けられるのは、在籍中の部員だけです。</p>
          )}
          <RoleHistoryList history={view.history} />
        </>
      ) : (
        <p className={`mt-4 ${mutedTextClass}`}>
          {loadError
            ? describeRoleError(loadError, 'ロールを読み込めませんでした。ページを読み込み直してください。')
            : 'ロールを読み込んでいます…'}
        </p>
      )}
    </section>
  )
}
