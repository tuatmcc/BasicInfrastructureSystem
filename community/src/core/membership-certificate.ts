import { sign } from 'hono/jwt'
import {
  MEMBERSHIP_CERTIFICATE_KIND,
  MEMBERSHIP_CERTIFICATE_LIFETIME_SECONDS,
  type MembershipCertificate,
} from '../../../share/membership-certificate'

// 参加の証明書に署名する。コミュニティに参加していることを確かめた直後にだけ呼ぶ。
export const issueMembershipCertificate = (
  participant: { userId: string; displayName: string },
  secret: string,
  now = new Date(),
) => {
  const certificate: MembershipCertificate = {
    kind: MEMBERSHIP_CERTIFICATE_KIND,
    sub: participant.userId,
    jti: crypto.randomUUID(),
    exp: Math.floor(now.getTime() / 1000) + MEMBERSHIP_CERTIFICATE_LIFETIME_SECONDS,
    displayName: participant.displayName,
  }
  return sign(certificate, secret, 'HS256')
}

// 名簿の最初の表示名を選ぶ。サーバーでのニックネーム → Discord の表示名 → ユーザー名の順。
export const chooseDisplayName = (names: {
  nickname: string | null
  providerDisplayName: string | null
  username: string
}) => names.nickname?.trim() || names.providerDisplayName?.trim() || names.username
