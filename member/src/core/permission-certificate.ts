import { sign } from 'hono/jwt'
import {
  PERMISSION_CERTIFICATE_KIND,
  PERMISSION_CERTIFICATE_LIFETIME_SECONDS,
  type PermissionCertificate,
} from '../../../share/permission-certificate'

// 権限の証明書に署名する。中身は書き換えられないが、読むことはできるので、秘密の情報は入れない。
export const issuePermissionCertificate = (
  user: { id: string; permissions: readonly string[] },
  secret: string,
  now = new Date(),
) => {
  const certificate: PermissionCertificate = {
    kind: PERMISSION_CERTIFICATE_KIND,
    sub: user.id,
    jti: crypto.randomUUID(),
    exp: Math.floor(now.getTime() / 1000) + PERMISSION_CERTIFICATE_LIFETIME_SECONDS,
    permissions: [...user.permissions],
  }
  return sign(certificate, secret, 'HS256')
}
