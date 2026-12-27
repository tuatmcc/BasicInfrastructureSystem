# ログイン

Discord でのログインを受け付け、ログイン用トークン（Cookie `app-authorization`）を発行する。
`core/auth.ts` の認証ミドルウェアは、このトークンを確かめる側で、ここにあるのは発行する側。

1. Better Auth が Discord でのログインを処理する（`better-auth.ts`）
2. `/api/auth/jwt` が、ログインした人のトークンを発行し、画面の `/login/complete` へ移動させる
3. 画面が member に権限と在籍状態を聞き、次のページを決める

トークンに入れるのは「誰か」だけ。部員かどうかや権限は member が持ち、ここでは扱わない
（`docs/aidlc/components.md` 2.5）。

## 呼び出しの回数の制限

Better Auth が、IP アドレスごとに 10 秒に 100 回までに制限する（本番だけ）。
数はそれぞれの Worker のメモリで数えるので、おおよその値である。大量の攻撃を防ぐのは Cloudflare の役割とする。
