import assert from 'node:assert/strict'
import test from 'node:test'
import { MemberApiError } from './adminMemberUtils'
import { describeRoleError, toMemberRoleView } from './memberRoleUtils'

const allRoles = [
  { roleKey: 'admin', displayName: '管理者', description: '' },
  { roleKey: 'member', displayName: '部員', description: '' },
]

test('付ける候補には、まだ持っていないロールだけが出る', () => {
  const roles = [{ roleKey: 'member', displayName: '部員', grantedAt: '2026-12-01T00:00:00Z', removable: false }]
  const candidates = (held: typeof roles) =>
    toMemberRoleView(allRoles, { roles: held, history: [] }).grantableRoles.map((role) => role.roleKey)
  assert.deepEqual(candidates(roles), ['admin'])
  assert.deepEqual(candidates([]), ['admin', 'member'])
})

test('履歴のロールは表示名で出し、一覧にないロールはキーのまま出す', () => {
  const entry = { action: 'grant' as const, actorUserId: 'actor', occurredAt: '2026-12-01T00:00:00Z' }
  const { history } = toMemberRoleView(allRoles, {
    roles: [],
    history: [{ ...entry, roleKey: 'admin' }, { ...entry, roleKey: 'retired_role' }],
  })
  assert.deepEqual(history.map((item) => item.roleName), ['管理者', 'retired_role'])
})

test('API のエラーは、code に応じた日本語の文章になる', () => {
  assert.match(describeRoleError(new MemberApiError('x', 409, 'last_role_manager'), '失敗'), /最後の管理者は外せません/)
  assert.match(describeRoleError(new MemberApiError('x', 403, 'forbidden'), '失敗'), /権限がありません/)
})

test('知らないエラーは、中身を見せずに呼び出し元の文章を出す', () => {
  assert.equal(describeRoleError(new MemberApiError('internal detail', 500), '失敗'), '失敗')
  assert.equal(describeRoleError(new Error('Failed to fetch'), '失敗'), '失敗')
})
