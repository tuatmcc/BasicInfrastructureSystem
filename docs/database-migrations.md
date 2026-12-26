# データベースの migration

データベースの形は、`supabase/migrations/` の SQL だけで決まる。番号順に読むと、今の設計がわかる。

| ファイル | 内容 |
| --- | --- |
| `…0000_foundation` | スキーマと、サービスごとのロール（`member_app`・`community_app`） |
| `…0100_auth` | ログイン（Better Auth）の表 |
| `…0200_member_tables` | 部員の表 |
| `…0300_role_tables` | ロールと権限の表 |
| `…0400_permissions` | 権限を調べる関数 |
| `…0500_member_rules` | 部員とロールの決まり（トリガー） |
| `…0600_member_access` | 部員とロールの表を、誰が読み書きできるか（RLS） |
| `…0700_community` | コミュニティ（Discord）の表 |
| `…0800_directory` | 部員名簿のビュー |

## Supabase との関係

使っているのは、Supabase が提供する PostgreSQL だけである。Supabase Auth・JavaScript クライアント・Data API は使わない。
Worker は `pg` と `drizzle-orm` で直接つなぐ。本番は Cloudflare Hyperdrive を通し、手元では `DATABASE_URL` を使う。
そのため、ほかの PostgreSQL へ移すときも、接続先を変えて migration を流せばよい。

## 運用前のまとめ直し（2026-12-25 と 26）

それまでの 17 個の migration を、今の形を作る 9 個にまとめ直した。使われていない古い仕組みの作成と削除が大半を占め、
今の設計を読み取りにくかったためである。運用開始前で、残すべきデータがないので行えた（`aidlc/unit-of-work.md` U-10）。
古い履歴は git にある。

翌日、member と community の表をスキーマで分けたときに、もう一度書き直した（番号は `20261226100000` から）。
表を最初から正しい場所に作るので、番号順に読めば今の設計がわかる。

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
2. `share/drizzle/` の `auth.ts`・`member.ts`・`community.ts`（持ち主ごと）と `relations.ts` を同じ PR で合わせる。
   `drizzle-kit generate` は差を見るために使ってよいが、出力を migration としては使わない
3. 表を足したら、持ち主のロール（`member_app` か `community_app`）にだけ権限を与え、RLS を有効にする
4. 空のデータベースから流せることを `supabase db reset` で確かめる
5. テストと型チェックを流す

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
ログインはサービスごとに分ける。member は `member_runtime`、community は `community_runtime` を使う。

`supabase/runbooks/provision_app_runtime_login.sql` を手元に写し、サービスの名前とパスワードを埋めて、運用者の接続で実行する。これを `member` と `community` で 1 回ずつ行う。
**埋めたファイルはコミットしない。** 作られるログインは、自分のサービスのロールに属するだけで、表の権限を直接は持たない。

Hyperdrive への設定と確認の手順は `hyperdrive-security.md` にある。

## 最初の管理者を作る

承認には管理者が要るので、最初の 1 人だけは手作業でロールを付ける。

1. 本人がログインし、入部を申請する（送るときに Discord サーバーへの参加を確かめる）
2. 運用者が `supabase/runbooks/promote_initial_admin.sql` を手元に写し、Discord の ID を埋めて実行する

2 人目からは、管理画面の部員詳細ページで付ける。
