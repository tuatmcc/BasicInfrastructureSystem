import type { PERMISSION_CERTIFICATE_HEADER } from '../../../share/permission-certificate'
import type { MemberClient } from './client'

// 画面のビルドは frontend の外のファイルを読み込めないので、share から使えるのは型だけ。
// 値はここに書き、share と食い違ったら型エラーになるようにしておく。
const CERTIFICATE_HEADER: typeof PERMISSION_CERTIFICATE_HEADER = 'X-Permission-Certificate'

// 証明書をもらえなかった。権限がないのとは違うので、画面では別の文章を出す。
export class PermissionCertificateError extends Error {
  /** status は member の応答。member に届かなかったときは null */
  constructor(readonly status: number | null) {
    super(status === 401
      ? 'ログイン状態を確認できません。再ログインしてください。'
      : '権限を確認できませんでした。時間をおいて、もう一度お試しください。')
    this.name = 'PermissionCertificateError'
  }
}

// member から権限の証明書をもらい、community へ送るヘッダーの形にする
export const requestCertificateHeaders = async (memberClient: MemberClient) => {
  const response = await memberClient.api.v0.member.me.permission.certificate.$post()
    .catch(() => { throw new PermissionCertificateError(null) })
  if (!response.ok) throw new PermissionCertificateError(response.status)
  const { certificate } = await response.json()
  return { [CERTIFICATE_HEADER]: certificate }
}
