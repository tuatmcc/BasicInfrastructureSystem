import { sign } from 'hono/jwt'
import {
  LOGIN_CERTIFICATE_KIND,
  LOGIN_CERTIFICATE_LIFETIME_SECONDS,
  type LoginCertificate,
} from '../../../share/login-certificate'

// ログインの証明書に署名する。ログインが有効なことを、認証ミドルウェアが確かめた後にだけ呼ぶ。
export const issueLoginCertificate = (userId: string, secret: string, now = new Date()) => {
  const certificate: LoginCertificate = {
    kind: LOGIN_CERTIFICATE_KIND,
    sub: userId,
    exp: Math.floor(now.getTime() / 1000) + LOGIN_CERTIFICATE_LIFETIME_SECONDS,
  }
  return sign(certificate, secret, 'HS256')
}
