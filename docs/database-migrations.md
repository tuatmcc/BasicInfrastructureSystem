# データベースの migration

データベースの形は、`supabase/migrations/` の SQL だけで決まる。番号順に読むと、今の設計がわかる。

| ファイル | 内容 |
| --- | --- |
| `…0000_foundation` | スキーマと、アプリが使うロール `app_rls` |
| `…0100_auth` | ログイン（Better Auth）の表 |
| `…0200_member_tables` | 部員の表 |
| `…0300_role_tables` | ロールと権限の表 |
| `…0400_permissions` | 権限を調べる関数 |
| `…0500_member_rules` | 部員とロールの決まり（トリガー） |
| `…0600_member_access` | 部員とロールの表を、誰が読み書きできるか（RLS） |
| `…0700_community` | コミュニティ（Discord）の表 |
| `…0800_directory` | 部員名簿のビュー |
| `20261225100000_used_permission_certificates` | 使い終わった権限の証明書の番号 |
| `20261226090000_used_membership_certificates` | 使い終わった参加の証明書の番号 |
| `20261226090100_directory_without_community` | 部員名簿のビューから、コミュニティの表をなくす |

## Supabase との関係

使っているのは、Supabase が提供する PostgreSQL だけである。Supabase Auth・JavaScript クライアント・Data API は使わない。
Worker は `pg` と `drizzle-orm` で直接つなぐ。本番は Cloudflare Hyperdrive を通し、手元では `DATABASE_URL` を使う。
そのため、ほかの PostgreSQL へ移すときも、接続先を変えて migration を流せばよい。

## 2026-12-25 のまとめ直し

それまでの 17 個の migration を、今の形を作る 9 個にまとめ直した。使われていない古い仕組みの作成と削除が大半を占め、
今の設計を読み取りにくかったためである。運用開始前で、残すべきデータがないので行えた（`aidlc/unit-of-work.md` U-10）。
古い履歴は git にある。

**まとめ直す前に作ったデータベースは、そのまま更新できない。** 適用済みの記録が合わないためである。

- 手元のデータベースは `supabase db reset` で作り直す（**手元のデータはすべて消える**）
- ホストされているデータベースは、新しい空のデータベースを用意して migration を流し、接続先を切り替える。
  記録を合わせるために `migration repair` を使ったり、`db reset --linked` を実行したりしない

運用を始めた後は、データを失えないので、このようなまとめ直しはしない（`aidlc/requirements.md` C-1）。

## 新しい migration を加える

```sh
supabase migration new 内容を表す名前
```

1. 作られたファイルに SQL を書く。**適用済みの migration は書き換えず、新しいファイルで変える**
2. `share/drizzle/schema.ts` と `share/drizzle/relations.ts` を同じ PR で合わせる。
   `drizzle-kit generate` は差を見るために使ってよいが、出力を migration としては使わない
3. 空のデータベースから流せることを `supabase db reset` で確かめる
4. テストと型チェックを流す

テストは 2 種類ある。

- `member`・`community` の `npm test`：PGlite（テスト用の PostgreSQL）に全 migration を流して確かめる。Docker は要らない
- `supabase test db`：`supabase/tests/` の pgTAP。Docker が要る。CI では必ず流れる

## 部員を見分ける値

次の値は、それぞれ単独で重複を許さない。

- `members.student_id`（前後の空白を除き、大文字にそろえる）
- `members.student_email`（前後の空白を除き、小文字にそろえる）
- `app_accounts.member_id`（1 人の部員に、アカウントは 1 つ）
- `community_identities` の `(provider, provider_account_id)` と `(user_id, provider)`

却下・退部した人の行も残る。再申請は、新しい行を作らず同じ行を直して行う。
学年（`grades`）は固定で、変えるときは migration で変える。

## 接続用のログインを作る

アプリは、データベースの所有者ではなく、専用のログインでつなぐ。所有者でつなぐと RLS が効かないためである。

`supabase/runbooks/provision_app_runtime_login.sql` を手元に写し、名前とパスワードを埋めて、運用者の接続で実行する。
**埋めたファイルはコミットしない。** 作られるログインは `app_rls` に属するだけで、表の権限を直接は持たない。

Hyperdrive への設定と確認の手順は `hyperdrive-security.md` にある。

## 最初の管理者を作る

承認には管理者が要るので、最初の 1 人だけは手作業でロールを付ける。

1. 本人がログインし、入部を申請する（送るときに Discord サーバーへの参加を確かめる）
2. 運用者が `supabase/runbooks/promote_initial_admin.sql` を手元に写し、Discord の ID を埋めて実行する

2 人目からは、管理画面の部員詳細ページで付ける。
