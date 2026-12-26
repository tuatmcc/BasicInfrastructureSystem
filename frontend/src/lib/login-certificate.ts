import type { LOGIN_CERTIFICATE_HEADER } from '../../../share/login-certificate'
import { CertificateError } from './certificate-error'
import type { CommunityClient } from './client'

// 値を share から読み込まずにここへ書く理由は、permission-certificate.ts と同じ
const CERTIFICATE_HEADER: typeof LOGIN_CERTIFICATE_HEADER = 'X-Login-Certificate'

// 証明書の期限は 1 分。送っている途中で切れないよう、10 秒早く新しいものに替える
const REUSE_MILLISECONDS = 50_000

type CertificateHeaders = Record<string, string>

// community からログインの証明書をもらい、member へ送るヘッダーの形にする
const requestCertificateHeaders = async (communitySelfClient: CommunityClient): Promise<CertificateHeaders> => {
  const response = await communitySelfClient.api.v0.user.me.login.certificate.$post()
    .catch(() => { throw new CertificateError(null, 'ログイン状態') })
  if (!response.ok) throw new CertificateError(response.status, 'ログイン状態')
  const { certificate } = await response.json()
  return { [CERTIFICATE_HEADER]: certificate }
}

// 証明書を、期限が近づくまで使い回す関数を作る。
// 覚えるのは結果ではなく Promise なので、同時に何回呼ばれても、community に頼むのは 1 回で済む。
export const createLoginCertificateHeaders = (communitySelfClient: CommunityClient) => {
  let latest: { headers: Promise<CertificateHeaders>; reusableUntil: number } | null = null

  return () => {
    if (latest && Date.now() < latest.reusableUntil) return latest.headers

    const issued = {
      headers: requestCertificateHeaders(communitySelfClient),
      reusableUntil: Date.now() + REUSE_MILLISECONDS,
    }
    latest = issued
    // 失敗は覚えておかない。次に呼ばれたときに、もう一度頼む
    issued.headers.catch(() => { if (latest === issued) latest = null })
    return issued.headers
  }
}
