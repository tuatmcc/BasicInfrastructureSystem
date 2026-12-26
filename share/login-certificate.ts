// ログインの証明書（docs/aidlc/components.md 2.4・7章）
//
// ログインの表（app_auth）は community が持ち、member からは読めない。
// member が「この人のログインは今も有効か」を知るには、community が署名した証明書を、画面から受け取る。
// ここにあるのは、両方が守る約束だけ。
//   発行する … community/src/core/login-certificate.ts
//   確かめる … member/src/core/login-certificate.ts

// 画面が証明書を付けて送るヘッダーの名前
export const LOGIN_CERTIFICATE_HEADER = 'X-Login-Certificate'

// 証明書に書く種類。同じ鍵で署名する別のもの（ログイン用トークンなど）と取り違えないようにする。
export const LOGIN_CERTIFICATE_KIND = 'login'

// ログアウトしてから、member に反映されるまでの最大の遅れでもある
export const LOGIN_CERTIFICATE_LIFETIME_SECONDS = 60

// 証明書の中身。sub・exp は JWT で決まっている名前。
// 書くのは「誰か」だけ。何ができるかは、member が毎回自分の表で調べる。
// 他の 2 つの証明書と違い、期限までは何度でも使えるので、番号（jti）はない。
export type LoginCertificate = {
  kind: typeof LOGIN_CERTIFICATE_KIND
  /** ログインしている人（ログインの仕組みが発行した ID） */
  sub: string
  /** 期限（1970 年からの秒数） */
  exp: number
}
