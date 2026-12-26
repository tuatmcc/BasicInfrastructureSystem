import type { Context, Next } from 'hono'
import { sql, type ExtractTablesWithRelations } from 'drizzle-orm'
import {
  drizzle,
  type NodePgDatabase,
  type NodePgTransaction,
} from 'drizzle-orm/node-postgres'
import { Client } from 'pg'
import * as schema from '../../../share/drizzle/member'
import type { AppContext } from './types'

// このサービスが使うデータベースのロール。community の表には権限がない（docs/aidlc/components.md 1章）。
const APP_ROLE = 'member_app'
const OTHER_SERVICE_ROLE = 'community_app'

export type AppDatabase = NodePgDatabase<typeof schema>
export type AppTransaction = NodePgTransaction<
  typeof schema,
  ExtractTablesWithRelations<typeof schema>
>

export type RlsIdentity = {
  userId: string
}

export type RlsDatabase = {
  setIdentity(identity: RlsIdentity): void
  /** Keep callbacks database-only; Hyperdrive pins an origin connection here. */
  transaction<T>(operation: (tx: AppTransaction) => Promise<T>): Promise<T>
}

type RuntimeRoleProbe = {
  roleName: string
  isSuperuser: boolean
  bypassesRls: boolean
  usesAppRole: boolean
  usesOtherServiceRole: boolean
}

export const assertSafeRuntimeRole = (probe: RuntimeRoleProbe) => {
  if (probe.isSuperuser || probe.bypassesRls || !probe.usesAppRole || probe.usesOtherServiceRole) {
    throw new Error(
      `Unsafe database runtime role ${probe.roleName}: require a non-superuser, `
      + `NOBYPASSRLS login role that inherits only ${APP_ROLE}`,
    )
  }
}

const anonymousIdentity: RlsIdentity = {
  userId: '',
}

export const createRlsDatabase = (database: AppDatabase): RlsDatabase => {
  let identity = anonymousIdentity
  let transactionTail: Promise<void> = Promise.resolve()

  const runSerialized = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = transactionTail.then(operation, operation)
    transactionTail = result.then(() => undefined, () => undefined)
    return result
  }

  return {
    setIdentity(nextIdentity) {
      identity = { ...nextIdentity }
    },
    transaction(operation) {
      const transactionIdentity = { ...identity }

      return runSerialized(() => database.transaction(async (tx) => {
        await tx.execute(sql.raw(`set local role ${APP_ROLE}`))
        await tx.execute(sql`
          select
            set_config('app.current_user_id', ${transactionIdentity.userId}, true),
            set_config('statement_timeout', '15000', true),
            set_config('lock_timeout', '5000', true),
            set_config('idle_in_transaction_session_timeout', '5000', true)
        `)
        return operation(tx)
      }))
    },
  }
}

const verifyRuntimeRole = async (client: Client) => {
  const result = await client.query<RuntimeRoleProbe>(`
    select
      current_user as "roleName",
      current_setting('is_superuser') = 'on' as "isSuperuser",
      coalesce(
        (select rolbypassrls from pg_roles where rolname = current_user),
        true
      ) as "bypassesRls",
      pg_has_role(current_user, $1, 'USAGE') as "usesAppRole",
      pg_has_role(current_user, $2, 'MEMBER') as "usesOtherServiceRole"
  `, [APP_ROLE, OTHER_SERVICE_ROLE])
  const probe = result.rows[0]
  if (!probe) throw new Error('Could not verify the database runtime role')
  assertSafeRuntimeRole(probe)
}

export const dbMiddleware = async (c: Context<AppContext>, next: Next) => {
  const connectionString = c.env.HYPERDRIVE?.connectionString || c.env.DATABASE_URL

  if (!connectionString) {
    throw new Error('Database connection string (DATABASE_URL or HYPERDRIVE) is not set')
  }

  const client = new Client({ connectionString })
  await client.connect()

  try {
    await verifyRuntimeRole(client)
    const authDb = drizzle(client, { schema })
    c.set('db', createRlsDatabase(authDb))
    await next()
  } finally {
    c.executionCtx.waitUntil(client.end())
  }
}
