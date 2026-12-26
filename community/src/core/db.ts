import type { Context, Next } from 'hono'
import { sql, type ExtractTablesWithRelations } from 'drizzle-orm'
import {
  drizzle,
  type NodePgDatabase,
  type NodePgTransaction,
} from 'drizzle-orm/node-postgres'
import { Client } from 'pg'
import * as authTables from '../../../share/drizzle/auth'
import * as communityTables from '../../../share/drizzle/community'
import type { AppContext } from './types'

// community は、自分の表と、Better Auth が使うログインの表を扱う
export const databaseSchema = { ...authTables, ...communityTables }

// このサービスが使うデータベースのロール。member の表には権限がない（docs/aidlc/components.md 1章）。
const APP_ROLE = 'community_app'
const OTHER_SERVICE_ROLE = 'member_app'

export type AppDatabase = NodePgDatabase<typeof databaseSchema>
export type AppTransaction = NodePgTransaction<
  typeof databaseSchema,
  ExtractTablesWithRelations<typeof databaseSchema>
>

export type RlsIdentity = {
  userId: string
}

export type RlsDatabase = {
  /**
   * Replaces the request's identity for transactions started after this call.
   * The identity is copied when transaction() is invoked.
   */
  setIdentity(identity: RlsIdentity): void
  /**
   * Runs database-only work in a short transaction. Never await network I/O in
   * the callback: Hyperdrive pins one origin connection until it completes.
   */
  transaction<T>(operation: (tx: AppTransaction) => Promise<T>): Promise<T>
}

// Keep Better Auth's unscoped adapter database out of AppContext.Variables so
// ordinary route services cannot accidentally bypass the RLS transaction API.
const authDatabases = new WeakMap<object, AppDatabase>()

export const getAuthDatabase = (context: object): AppDatabase => {
  const database = authDatabases.get(context)
  if (!database) throw new Error('Authentication database is not initialized')
  return database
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
      // Snapshot now so later authentication/context changes cannot alter work
      // that has already been queued on this request's single pg Client.
      const transactionIdentity = { ...identity }

      return runSerialized(() => database.transaction(async (tx) => {
        // Hyperdrive uses transaction pooling. Role and RLS settings must be
        // LOCAL to this transaction so a pooled origin connection cannot carry
        // one request's authorization context into another request.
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

  // Hyperdrive and PostgreSQL connection strings own their TLS policy. Never
  // disable certificate verification in application code.
  const client = new Client({ connectionString })
  await client.connect()

  try {
    await verifyRuntimeRole(client)
    const authDb = drizzle(client, { schema: databaseSchema })
    authDatabases.set(c, authDb)
    c.set('db', createRlsDatabase(authDb))
    await next()
  } finally {
    c.executionCtx.waitUntil(client.end())
  }
}
