import { verify } from 'hono/jwt'
import { lt } from 'drizzle-orm'
import { usedMembershipCertificates } from '../../../share/drizzle/schema'
import { MEMBERSHIP_CERTIFICATE_KIND, type MembershipCertificate } from '../../../share/membership-certificate'
import type { RlsDatabase } from './db'

// 署名と期限が正しく、この人の、参加の証明書であれば中身を返す。1 つでも違えば null。
const readCertificate = async (
  token: string,
  secret: string,
  userId: string,
): Promise<MembershipCertificate | null> => {
  let payload: Partial<MembershipCertificate>
  try {
    // 署名と期限（exp）は verify が確かめ、違えば例外を投げる
    payload = await verify(token, secret, 'HS256') as Partial<MembershipCertificate>
  } catch {
    return null
  }

  // ログイン用トークンや権限の証明書も同じ鍵で署名しているので、種類を確かめる
  if (payload.kind !== MEMBERSHIP_CERTIFICATE_KIND) return null
  // 他人の証明書は使えない
  if (payload.sub !== userId) return null
  // 期限や番号のないものは、いつまでも、何度でも使えてしまうので認めない
  if (!payload.exp || !payload.jti || !payload.displayName) return null

  return payload as MembershipCertificate
}

// 証明書を使用済みにする。すでに使われていたら false。
// 番号は主キーなので、同時に 2 回使われても、行を追加できるのは片方だけ。
const markAsUsed = (db: RlsDatabase, { jti, exp }: MembershipCertificate) =>
  db.transaction(async (tx) => {
    // 期限の切れた番号は、もう覚えておかなくてよい
    await tx.delete(usedMembershipCertificates)
      .where(lt(usedMembershipCertificates.expiresAt, new Date().toISOString()))

    const added = await tx.insert(usedMembershipCertificates)
      .values({ certificateId: jti, expiresAt: new Date(exp * 1000).toISOString() })
      .onConflictDoNothing()
      .returning({ certificateId: usedMembershipCertificates.certificateId })
    return added.length === 1
  })

// 参加の証明書を受け取り、使用済みにする。使えない証明書なら null。
// userId は、参加していなければならない人（申請する本人、または承認される人）。
export const redeemMembershipCertificate = async (
  { db, secret, token, userId }: { db: RlsDatabase; secret: string; token: string; userId: string },
) => {
  const certificate = await readCertificate(token, secret, userId)
  return certificate && await markAsUsed(db, certificate) ? certificate : null
}

// 画面が「もう一度確かめれば済む」と分かるように、他の理由（409 など）とは別の 428 で返す
export const membershipCertificateInvalid = {
  error: 'A valid community membership certificate is required',
  code: 'membership_certificate_invalid',
}
