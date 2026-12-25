// 権限の証明書（docs/aidlc/components.md 2.4）
//
// member と community は通信しない。community が「この人は何ができるか」を知るには、
// member が署名した証明書を、画面から受け取る。ここにあるのは、両方が守る約束だけ。
//   発行する … member/src/core/permission-certificate.ts
//   確かめる … community/src/core/permission-certificate.ts

// 画面が証明書を付けて送るヘッダーの名前
export const PERMISSION_CERTIFICATE_HEADER = 'X-Permission-Certificate'

// 証明書に書く種類。同じ鍵で署名する別のもの（ログイン用トークンなど）と取り違えないようにする。
export const PERMISSION_CERTIFICATE_KIND = 'permission'

// 操作の直前に発行してすぐ使うので、短くてよい
export const PERMISSION_CERTIFICATE_LIFETIME_SECONDS = 60

// 証明書の中身。sub・jti・exp は JWT で決まっている名前
export type PermissionCertificate = {
  kind: typeof PERMISSION_CERTIFICATE_KIND
  /** 誰の証明書か（ログインの仕組みが発行した ID） */
  sub: string
  /** 証明書の番号。1 枚ずつ違い、使ったら無効にするために使う */
  jti: string
  /** 期限（1970 年からの秒数） */
  exp: number
  permissions: string[]
}
