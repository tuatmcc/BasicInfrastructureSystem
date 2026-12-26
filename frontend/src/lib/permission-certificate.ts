import type { PERMISSION_CERTIFICATE_HEADER } from '../../../share/permission-certificate'
import { CertificateError } from './certificate-error'
import type { MemberClient } from './client'

// 画面のビルドは frontend の外のファイルを読み込めないので、share から使えるのは型だけ。
// 値はここに書き、share と食い違ったら型エラーになるようにしておく。
const CERTIFICATE_HEADER: typeof PERMISSION_CERTIFICATE_HEADER = 'X-Permission-Certificate'

// member から権限の証明書をもらい、community へ送るヘッダーの形にする
export const requestCertificateHeaders = async (memberClient: MemberClient) => {
  const response = await memberClient.api.v0.member.me.permission.certificate.$post()
    // 先に要るログインの証明書をもらえなかったときは、その理由をそのまま伝える
    .catch((error) => { throw error instanceof CertificateError ? error : new CertificateError(null, '権限') })
  if (!response.ok) throw new CertificateError(response.status, '権限')
  const { certificate } = await response.json()
  return { [CERTIFICATE_HEADER]: certificate }
}
