import {
	boolean,
	index,
	pgSchema,
	text,
	timestamp,
	unique,
} from "drizzle-orm/pg-core"

// --- Better Auth Tables ---
//
// These live in their own schema and hold no domain column, so the
// authentication store can be moved to its own database. Nothing here may
// reference an application table: see app_accounts below for the link, and
// supabase/migrations/20261226100100_auth.sql for the boundary.

export const appAuth = pgSchema("app_auth")

export const user = appAuth.table("user", {
	id: text("id").primaryKey(),
	name: text("name").notNull(),
	email: text("email").notNull().unique(),
	emailVerified: boolean("email_verified").notNull(),
	image: text("image"),
	createdAt: timestamp("created_at").notNull(),
	updatedAt: timestamp("updated_at").notNull(),
})

export const session = appAuth.table("session", {
	id: text("id").primaryKey(),
	expiresAt: timestamp("expires_at").notNull(),
	token: text("token").notNull().unique(),
	createdAt: timestamp("created_at").notNull(),
	updatedAt: timestamp("updated_at").notNull(),
	ipAddress: text("ip_address"),
	userAgent: text("user_agent"),
	userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
}, (table) => [
	index("session_user_id_expires_at_idx").on(table.userId, table.expiresAt.desc()),
	index("session_expires_at_idx").on(table.expiresAt),
])

export const account = appAuth.table("account", {
	id: text("id").primaryKey(),
	accountId: text("account_id").notNull(),
	providerId: text("provider_id").notNull(),
	userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
	accessToken: text("access_token"),
	refreshToken: text("refresh_token"),
	idToken: text("id_token"),
	accessTokenExpiresAt: timestamp("access_token_expires_at"),
	refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
	scope: text("scope"),
	password: text("password"),
	createdAt: timestamp("created_at").notNull(),
	updatedAt: timestamp("updated_at").notNull(),
}, (table) => [
	unique("account_provider_account_unique").on(table.providerId, table.accountId),
	index("account_user_id_idx").on(table.userId),
])

export const verification = appAuth.table("verification", {
	id: text("id").primaryKey(),
	identifier: text("identifier").notNull(),
	value: text("value").notNull(),
	expiresAt: timestamp("expires_at").notNull(),
	createdAt: timestamp("created_at"),
	updatedAt: timestamp("updated_at"),
}, (table) => [
	index("verification_identifier_expires_at_idx").on(table.identifier, table.expiresAt),
])
