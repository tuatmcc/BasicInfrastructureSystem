# Hyperdrive security operations

Both Workers access PostgreSQL through their `HYPERDRIVE` binding with `pg` and
Drizzle. Supabase SDK, Supabase Auth, and the Data API are not part of the
runtime path.

## Security invariants

1. **Use a dedicated database login for each service.** `member` connects as
   `member_runtime` and `community` as `community_runtime`, with different
   passwords. Hyperdrive must never store `postgres`,
   a database owner, a superuser, or a role with `BYPASSRLS`. Provision the
   dedicated logins from a private copy of
   `supabase/runbooks/provision_app_runtime_login.sql`; never commit their
   passwords.
2. **Keep authorization state transaction-local.** Hyperdrive uses transaction
   pooling. Each protected database unit starts a short transaction, executes
   `SET LOCAL ROLE member_app` (or `community_app`), installs the validated request identity with local
   `set_config`, performs only its database work, and commits or rolls back.
   Request identity must never be installed with session-level `SET`.
3. **Never wait on an external service in a database transaction.** Discord and
   OAuth requests happen before or after the short database unit. This prevents
   a slow upstream from pinning an origin connection and exhausting the pool.
4. **Fail closed on an unsafe login.** Worker database initialization rejects a
   login that is a superuser, has `BYPASSRLS`, cannot use its own service role,
   or also belongs to the other service's role.
5. **Disable query caching for authorization-sensitive traffic.** Authentication,
   sessions, permissions, RLS-filtered directory results, admin data, and
   read-after-write responses all share these bindings, so both Hyperdrive
   configurations must have `caching.disabled: true`.
6. **Do not override TLS verification in application code.** The connection
   string supplied by Hyperdrive owns the TLS policy. Never set
   `rejectUnauthorized: false`.

These rules follow Cloudflare's current guidance for
[transaction pooling](https://developers.cloudflare.com/hyperdrive/concepts/connection-pooling/),
[short connection lifecycles](https://developers.cloudflare.com/hyperdrive/concepts/connection-lifecycle/),
and [cache-disabled authorization reads](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/).

## Production change order

Use a maintenance window. Do not deploy the new Worker code halfway through
this sequence.

1. Back up the database and stop application writes.
2. Prepare a new, empty database. A database created before the migrations were
   rewritten on 2026-12-26 cannot be upgraded in place
   (`docs/database-migrations.md`).
3. Apply every file under `supabase/migrations/` in order.
4. Fill and execute a private copy of
   `supabase/runbooks/provision_app_runtime_login.sql` twice, once for `member`
   and once for `community`, each with its own generated password of at least 32
   characters.
5. Update both Hyperdrive origin credentials through a secret-safe Cloudflare
   surface. Do not put the password in source control, CI logs, chat, or shell
   history.
6. Verify both configurations before deploying:

   ```bash
   cd community
   npx wrangler hyperdrive get 9fdd8328502e4698ae4433453a49acd3
   npx wrangler hyperdrive get b28287cdd8df4631b3f0b3014d36122a
   ```

   Each result must show `caching.disabled: true`, and the origin user must be
   the service's own login (`community_runtime` for the first, `member_runtime`
   for the second) rather than `postgres`.
7. Confirm every Worker has the secrets listed under "Required secrets" before
   deploying. A missing one fails at runtime, not at deploy time.
8. Deploy all three Workers and exercise sign-in, Discord verification,
   application submission, approval, and directory access. Restore writes only
   after these checks pass.

## Required secrets

Check these with `npx wrangler secret list` in each directory. Deploying a
Worker whose secrets were only ever set through the dashboard can drop values
that are not also in `wrangler.jsonc`, so re-check after any deploy.

| Secret | community | member | frontend |
| --- | --- | --- | --- |
| `JWT_SECRET` | signs the app token | verifies it | verifies it in middleware |
| `BETTER_AUTH_SECRET` | yes | — | — |
| `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` | yes | — | — |
| `DISCORD_TOKEN` / `DISCORD_GUILD_ID` | yes | — | — |
| `COMMUNITY_URL` / `FRONTEND_URL` | yes | yes | — |
| `COOKIE_DOMAIN` | yes | — | — |

`JWT_SECRET` must be identical in all three. The frontend needs it because
`middleware.ts` verifies the token to route admins; without it every request
throws, redirects to `/login`, and bounces back into a redirect loop.

Discord に問い合わせるのは `community` だけなので、`member` に `DISCORD_TOKEN` と
`DISCORD_GUILD_ID` は要らない。入部の申請と承認のとき、`member` は `community` が
発行した参加の証明書を `JWT_SECRET` で確かめる（`docs/aidlc/components.md` 2.4）。
`member` はログインの表も読めないので、ログインが有効かも `community` の証明書で確かめる（同 7章）。
以前に設定した値が残っていれば、`npx wrangler secret delete` で消す。

`DATABASE_URL` is only a fallback for the Hyperdrive binding. Leave it unset in
production rather than holding credentials that would bypass the dedicated
runtime role if Hyperdrive were unavailable.

## Database verification

Connect with each service's runtime credentials and verify the boundary. As
`member_runtime`:

```sql
select
  session_user,
  current_user,
  rolsuper,
  rolbypassrls,
  pg_has_role(current_user, 'member_app', 'USAGE') as can_use_member_app,
  pg_has_role(current_user, 'community_app', 'MEMBER') as in_community_app
from pg_roles
where rolname = current_user;

reset all;
select count(*) from member.members;
select count(*) from community.community_identities;
```

The role must not be privileged, `can_use_member_app` must be true,
`in_community_app` must be false, the member count must be 0 without a validated
transaction-local request context, and the last query must fail with
`permission denied`.

Repeat as `community_runtime` with the two roles swapped: `select count(*) from
member.members` must fail with `permission denied`. Better Auth tables remain
available to `community_runtime` so its adapter can use normal autocommit
queries.

## TLS hardening

Hyperdrive requires encrypted origin connections by default. If the database
CA for the deployment is available as a single regional certificate, upload it
to Cloudflare and move both configurations to `verify-full` so the certificate
chain and hostname are explicitly pinned. This requires a Cloudflare CA
certificate ID; do not select `verify-full` without first uploading the correct
database CA. See Cloudflare's
[Hyperdrive TLS certificate guide](https://developers.cloudflare.com/hyperdrive/configuration/tls-ssl-certificates-for-hyperdrive/).

## Local development

Keep each Worker's secrets in its own ignored `.dev.vars`. Hyperdrive's local
connection override is a Wrangler **process environment variable**, not a
normal Worker variable:

```bash
export CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE='postgresql://member_runtime:password@localhost:5432/postgres'
```

`community` を動かすときは、`community_runtime` の接続先にする。

Do not copy the repository-wide `.env` into both Workers; that exposes secrets
to components that do not need them.
