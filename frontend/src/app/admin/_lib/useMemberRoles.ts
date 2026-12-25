import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { client } from '@/lib/client'
import { MemberApiError, adminMemberQueryKey, readMemberApiError } from './adminMemberUtils'
import { toMemberRoleView, type MemberRoles } from './memberRoleUtils'

// 部員 1 人のロールを読み書きするフック。
// どの API を呼ぶか、結果をどこに保存するかはこの中に閉じ込め、
// 使う側（MemberRoleSection）には「表示する内容」と「付ける・外す」だけを見せる。

const fetchAllRoles = async () => {
  const response = await client.api.v0.role.$get()
  if (response.status !== 200) throw await readMemberApiError(response, 'ロール一覧の取得に失敗しました')
  return response.json()
}

const fetchMemberRoles = async (memberId: string) => {
  const response = await client.api.v0.role.members[':memberId'].$get({ param: { memberId } })
  if (response.status !== 200) throw await readMemberApiError(response, 'ロールの取得に失敗しました')
  return response.json()
}

const grantRole = async (memberId: string, roleKey: string) => {
  const response = await client.api.v0.role.members[':memberId'].$post({ param: { memberId }, json: { roleKey } })
  if (response.status !== 200) throw await readMemberApiError(response, 'ロールの付与に失敗しました')
  return response.json()
}

const revokeRole = async (memberId: string, roleKey: string) => {
  const response = await client.api.v0.role.members[':memberId'][':roleKey'].$delete({ param: { memberId, roleKey } })
  if (response.status !== 200) throw await readMemberApiError(response, 'ロールの解除に失敗しました')
  return response.json()
}

// 権限がない（403）などは、何度試しても結果が変わらない。通信やサーバーの失敗だけ試し直す
const retryOnlyTemporaryFailure = (failureCount: number, error: Error) => {
  const isClientError = error instanceof MemberApiError && error.status < 500
  return !isClientError && failureCount < 2
}

export const useMemberRoles = (memberId: string) => {
  const queryClient = useQueryClient()

  // 部員詳細のキーの下に置く。
  // 承認や退部でロールが変わったとき、部員詳細と一緒に読み直される。
  const memberRolesKey = [...adminMemberQueryKey(memberId), 'roles']

  const allRoles = useQuery({
    queryKey: ['roles'],
    queryFn: fetchAllRoles,
    retry: retryOnlyTemporaryFailure,
  })
  const memberRoles = useQuery({
    queryKey: memberRolesKey,
    queryFn: () => fetchMemberRoles(memberId),
    retry: retryOnlyTemporaryFailure,
  })

  // 付ける・外す API は変更後の状態を返すので、読み直さずにそのまま画面へ反映する
  const showLatest = (latest: MemberRoles) => queryClient.setQueryData(memberRolesKey, latest)
  // 失敗したときは、別の人の操作で画面が古くなっていることがあるので読み直す
  const reload = () => queryClient.invalidateQueries({ queryKey: memberRolesKey })

  const grant = useMutation({
    mutationFn: (roleKey: string) => grantRole(memberId, roleKey),
    onSuccess: showLatest,
    onError: reload,
  })
  const revoke = useMutation({
    mutationFn: (roleKey: string) => revokeRole(memberId, roleKey),
    onSuccess: showLatest,
    onError: reload,
  })

  return {
    // 2 つの API の結果がそろうまでは undefined
    view: allRoles.data && memberRoles.data && toMemberRoleView(allRoles.data, memberRoles.data),
    loadError: allRoles.error ?? memberRoles.error,
    grant: grant.mutateAsync,
    revoke: revoke.mutateAsync,
    isChanging: grant.isPending || revoke.isPending,
  }
}
