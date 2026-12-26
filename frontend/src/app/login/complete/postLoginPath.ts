import type { PermissionKey } from '../../../../../share/permissions'

// ログイン直後に開くページを、権限と在籍状態から決める。上から順に判定する。
// 行き先を選ぶだけで、見てよいかどうかは、開いた先の API が確かめる。
export const getPostLoginPath = ({ permissions, memberStatus }: {
  permissions: readonly string[]
  memberStatus: string | null
}) => {
  // 権限の名前を書き間違えると型エラーになる
  const can = (permission: PermissionKey) => permissions.includes(permission)

  if (can('event.manage')) return '/'
  if (can('member.read_private')) return '/admin/members'
  if (memberStatus === 'active') return '/me'
  return '/join'
}
