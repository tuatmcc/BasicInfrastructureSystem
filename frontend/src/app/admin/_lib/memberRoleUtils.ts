import type { InferResponseType } from 'hono/client'
import type { client } from '@/lib/client'
import { MemberApiError } from './adminMemberUtils'

// ロール欄で使う型と、表示のための変換。
// API の呼び出しも画面の部品も置かず、値を変換する関数だけにしているので、単体でテストできる。

// 型は手で書き写さず、API の定義から取り出す。API の応答が変われば、ここで型エラーになって気づける。
type RoleApi = typeof client.api.v0.role
export type Role = InferResponseType<RoleApi['$get'], 200>[number]
export type MemberRoles = InferResponseType<RoleApi['members'][':memberId']['$get'], 200>

export const roleActionLabels: Record<MemberRoles['history'][number]['action'], string> = {
  grant: '付与',
  revoke: '解除',
}

// 「すべてのロール」と「部員のロール」を合わせて、ロール欄がそのまま表示できる形にする
export const toMemberRoleView = (allRoles: Role[], memberRoles: MemberRoles) => ({
  heldRoles: memberRoles.roles,
  // まだ持っていないロールだけが、付ける候補になる
  grantableRoles: allRoles.filter((role) => !memberRoles.roles.some((held) => held.roleKey === role.roleKey)),
  // 履歴にはキーしか入っていないので表示名を引く。一覧にないロールはキーのまま出す
  history: memberRoles.history.map((entry) => ({
    ...entry,
    roleName: allRoles.find((role) => role.roleKey === entry.roleKey)?.displayName ?? entry.roleKey,
  })),
})
export type MemberRoleView = ReturnType<typeof toMemberRoleView>

// API が返すエラーの種類（code）と、画面に出す文章の対応
const roleErrorMessages: Record<string, string> = {
  forbidden: 'ロールを管理する権限がありません。',
  member_not_found: '指定された部員は見つかりません。',
  member_not_active: '在籍中でない部員には、ロールを付けられません。',
  unknown_role: '選んだロールは存在しません。ページを読み込み直してください。',
  role_not_held: 'このロールは、すでに外されています。',
  base_role: 'このロールは在籍中の部員に必ず付くため、外せません。',
  last_role_manager: '最後の管理者は外せません。先に別の部員へ管理者のロールを付けてください。',
}

// 対応を決めていないエラーのときは、呼び出し元が渡した文章（fallback）を出す
export const describeRoleError = (error: unknown, fallback: string) => {
  const code = error instanceof MemberApiError ? error.code : undefined
  return code && Object.hasOwn(roleErrorMessages, code) ? roleErrorMessages[code] : fallback
}
