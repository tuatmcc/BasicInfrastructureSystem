// コミュニティへの参加の証明書（docs/aidlc/components.md 2.4）
//
// 入部の申請と承認には、サークルのコミュニティ（Discord サーバー）に参加していることが要る。
// member と community は通信しないので、community が確かめて署名した証明書を、画面が member へ渡す。
// ここにあるのは、両方が守る約束だけ。
//   発行する … community/src/core/membership-certificate.ts
//   確かめる … member/src/core/membership-certificate.ts

// 証明書に書く種類。同じ鍵で署名する別のもの（ログイン用トークンなど）と取り違えないようにする。
export const MEMBERSHIP_CERTIFICATE_KIND = 'community-membership'

// 操作の直前に発行してすぐ使うので、短くてよい
export const MEMBERSHIP_CERTIFICATE_LIFETIME_SECONDS = 60

// 証明書の中身。sub・jti・exp は JWT で決まっている名前
export type MembershipCertificate = {
  kind: typeof MEMBERSHIP_CERTIFICATE_KIND
  /** 参加している人（ログインの仕組みが発行した ID） */
  sub: string
  /** 証明書の番号。1 枚ずつ違い、使ったら無効にするために使う */
  jti: string
  /** 期限（1970 年からの秒数） */
  exp: number
  /** 承認したとき、名簿の最初の表示名にする名前 */
  displayName: string
}
