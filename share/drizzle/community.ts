import { sql } from "drizzle-orm"
import {
	check,
	foreignKey,
	index,
	pgSchema,
	primaryKey,
	text,
	timestamp,
	unique,
	uuid,
} from "drizzle-orm/pg-core"

// community が持つ表。member からは読み込まない（データベースも断る）。
export const communitySchema = pgSchema("community")

export const communityIdentities = communitySchema.table("community_identities", {
	identityId: uuid("identity_id").defaultRandom().primaryKey().notNull(),
	userId: text("user_id").notNull(),
	authAccountId: text("auth_account_id").notNull().unique("community_identities_auth_account_id_key"),
	provider: text("provider").notNull(),
	providerAccountId: text("provider_account_id").notNull(),
	username: text("username").notNull(),
	providerDisplayName: text("provider_display_name"),
	avatarUrl: text("avatar_url"),
	oauthVerifiedAt: timestamp("oauth_verified_at", { withTimezone: true, mode: "string" }).notNull(),
	lastSyncedAt: timestamp("last_synced_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
}, (table) => [
	check("community_identities_provider_not_blank", sql`btrim(${table.provider}) <> ''`),
	check("community_identities_account_not_blank", sql`btrim(${table.providerAccountId}) <> ''`),
	check("community_identities_username_not_blank", sql`btrim(${table.username}) <> ''`),
	unique("community_identities_user_provider_unique").on(table.userId, table.provider),
	unique("community_identities_provider_account_unique").on(table.provider, table.providerAccountId),
	index("community_identities_user_id_idx").on(table.userId),
])

export const communityMemberships = communitySchema.table("community_memberships", {
	identityId: uuid("identity_id").notNull(),
	communityId: text("community_id").notNull(),
	membershipStatus: text("membership_status", {
		enum: ["member", "not_member", "unknown"],
	}).default("unknown").notNull(),
	nickname: text("nickname"),
	roleIds: text("role_ids").array().default(sql`ARRAY[]::text[]`).notNull(),
	roleNames: text("role_names").array().default(sql`ARRAY[]::text[]`).notNull(),
	verifiedAt: timestamp("verified_at", { withTimezone: true, mode: "string" }),
	lastCheckedAt: timestamp("last_checked_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
}, (table) => [
	primaryKey({ name: "community_memberships_pkey", columns: [table.identityId, table.communityId] }),
	foreignKey({
		columns: [table.identityId],
		foreignColumns: [communityIdentities.identityId],
		name: "community_memberships_identity_id_fkey",
	}).onDelete("cascade"),
	check("community_memberships_community_not_blank", sql`btrim(${table.communityId}) <> ''`),
	check("community_memberships_status_valid", sql`
		${table.membershipStatus} in ('member', 'not_member', 'unknown')
	`),
	check("community_memberships_member_verified", sql`
		${table.membershipStatus} <> 'member' or ${table.verifiedAt} is not null
	`),
	index("community_memberships_community_status_idx").on(table.communityId, table.membershipStatus),
])

export const eventMessages = communitySchema.table("event_messages", {
	id: uuid("id").defaultRandom().primaryKey().notNull(),
	channelId: text("channel_id").notNull(),
	messageId: text("message_id").notNull().unique(),
	content: text("content").notNull(),
	createdBy: text("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
})

// 使い終わった権限の証明書の番号。期限が切れたら消す（docs/aidlc/components.md 2.4）。
export const usedPermissionCertificates = communitySchema.table("used_permission_certificates", {
	certificateId: uuid("certificate_id").primaryKey(),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: "string" }).notNull(),
}, (table) => [
	index("used_permission_certificates_expires_at_idx").on(table.expiresAt),
])
