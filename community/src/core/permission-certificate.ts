import type { Context, Next } from 'hono'
import { verify } from 'hono/jwt'
import { lt } from 'drizzle-orm'
import { usedPermissionCertificates } from '../../../share/drizzle/community'
import {
  PERMISSION_CERTIFICATE_HEADER,
  PERMISSION_CERTIFICATE_KIND,
  type PermissionCertificate,
} from '../../../share/permission-certificate'
import type { RlsDatabase } from './db'
import type { AppContext } from './types'

// 署名と期限が正しく、この人の、権限の証明書であれば中身を返す。1 つでも違えば null。
const readCertificate = async (
  token: string,
  secret: string,
  userId: string,
): Promise<PermissionCertificate | null> => {
  let payload: Partial<PermissionCertificate>
  try {
    // 署名と期限（exp）は verify が確かめ、違えば例外を投げる
    payload = await verify(token, secret, 'HS256') as Partial<PermissionCertificate>
  } catch {
    return null
  }

  // ログイン用トークンも同じ鍵で署名しているので、種類を確かめる
  if (payload.kind !== PERMISSION_CERTIFICATE_KIND) return null
  // 他人の証明書は使えない
  if (payload.sub !== userId) return null
  // 期限や番号のないものは、いつまでも、何度でも使えてしまうので認めない
  if (!payload.exp || !payload.jti || !Array.isArray(payload.permissions)) return null

  return payload as PermissionCertificate
}

// 証明書を使用済みにする。すでに使われていたら false。
// 番号は主キーなので、同時に 2 回使われても、行を追加できるのは片方だけ。
const markAsUsed = (db: RlsDatabase, { jti, exp }: PermissionCertificate) =>
  db.transaction(async (tx) => {
    // 期限の切れた番号は、もう覚えておかなくてよい
    await tx.delete(usedPermissionCertificates)
      .where(lt(usedPermissionCertificates.expiresAt, new Date().toISOString()))

    const added = await tx.insert(usedPermissionCertificates)
      .values({ certificateId: jti, expiresAt: new Date(exp * 1000).toISOString() })
      .onConflictDoNothing()
      .returning({ certificateId: usedPermissionCertificates.certificateId })
    return added.length === 1
  })

// 権限の要る API の手前に置く。証明書を確かめ、appUser に権限を入れる。
// この後は、どの API も他と同じように can(appUser.permissions, '...') で判定する。
//
// 証明書がない・使えないときは、403（権限がない）ではなく 428（先に必要なものがある）を返す。
// 画面が「もらい直せば済む」のか「権限がない」のかを区別できるようにするため。
export const permissionCertificateMiddleware = async (c: Context<AppContext>, next: Next) => {
  const token = c.req.header(PERMISSION_CERTIFICATE_HEADER)
  if (!token) {
    return c.json({ error: 'A permission certificate is required', code: 'certificate_required' }, 428)
  }

  const appUser = c.get('appUser')
  const certificate = await readCertificate(token, c.env.JWT_SECRET, appUser.id)
  if (!certificate || !await markAsUsed(c.get('db'), certificate)) {
    return c.json({ error: 'The permission certificate is not valid', code: 'certificate_invalid' }, 428)
  }

  c.set('appUser', { ...appUser, permissions: certificate.permissions })
  await next()
}
