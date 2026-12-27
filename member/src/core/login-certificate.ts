import { verify } from 'hono/jwt'
import { LOGIN_CERTIFICATE_KIND, type LoginCertificate } from '../../../share/login-certificate'

// 署名と期限が正しく、この人の、ログインの証明書か。1 つでも違えば false。
// 期限までは何度でも使える。書いてあるのは「誰か」だけで、何ができるかは毎回調べるため。
export const isValidLoginCertificate = async (token: string, secret: string, userId: string) => {
  let payload: Partial<LoginCertificate>
  try {
    // 署名と期限（exp）は verify が確かめ、違えば例外を投げる
    payload = await verify(token, secret, 'HS256') as Partial<LoginCertificate>
  } catch {
    return false
  }

  // ログイン用トークンや他の証明書も同じ鍵で署名しているので、種類を確かめる。
  // 期限のないものは、いつまでも使えてしまうので認めない。
  return payload.kind === LOGIN_CERTIFICATE_KIND
    && payload.sub === userId
    && typeof payload.exp === 'number'
}
