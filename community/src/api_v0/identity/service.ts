import type { Context } from "hono"
import type { RouteHandler } from "@hono/zod-openapi"
import { and, eq, inArray, isNotNull } from "drizzle-orm"
import { can } from "../../../../share/permissions"
import { user } from "../../../../share/drizzle/auth"
import { communityIdentities, communityMemberships } from "../../../../share/drizzle/community"
import type { RlsDatabase } from "../../core/db"
import { chooseDisplayName, issueMembershipCertificate } from "../../core/membership-certificate"
import type { AppContext } from "../../core/types"
import { isDiscordUnknownMember } from "../../lib/community/discord/error"
import { CommunityProviderError } from "../../lib/community/error"
import type { CommunityMembership } from "../../lib/community/type"
import { getIdentityRoute, searchIdentitiesRoute, verifyIdentityRoute } from "./schema"

const setPrivateNoStore = (c: Context<AppContext>) => {
    c.header("Cache-Control", "private, no-store, max-age=0")
    c.header("Pragma", "no-cache")
}

const forbidden = { code: "FORBIDDEN", message: "Forbidden" }

// 指定した人たちの、対象サーバーへの参加を確認できている行だけを探す条件
const verifiedMembersOf = (userIds: string[], communityId: string) => and(
    inArray(communityIdentities.userId, userIds),
    eq(communityIdentities.provider, "discord"),
    eq(communityMemberships.communityId, communityId),
    eq(communityMemberships.membershipStatus, "member"),
    isNotNull(communityMemberships.verifiedAt),
)

export const searchIdentitiesService: RouteHandler<typeof searchIdentitiesRoute, AppContext> = async (c) => {
    setPrivateNoStore(c)
    if (!can(c.get("appUser").permissions, "member.read_public")) {
        return c.json(forbidden, 403)
    }

    const { userIds } = c.req.valid("json")
    // 一般の部員に見せてよい列だけを選ぶ。ユーザー名や確認日時は detail で返す
    const identities = await c.get("db").transaction((tx) => tx
        .select({
            userId: communityIdentities.userId,
            provider: communityIdentities.provider,
            communityId: communityMemberships.communityId,
            nickname: communityMemberships.nickname,
            roles: communityMemberships.roleNames,
        })
        .from(communityIdentities)
        .innerJoin(communityMemberships, eq(communityMemberships.identityId, communityIdentities.identityId))
        .where(verifiedMembersOf(userIds, c.env.DISCORD_GUILD_ID)))

    return c.json(identities, 200)
}

export const getIdentityService: RouteHandler<typeof getIdentityRoute, AppContext> = async (c) => {
    setPrivateNoStore(c)
    if (!can(c.get("appUser").permissions, "member.read_private")) {
        return c.json(forbidden, 403)
    }

    const { userId } = c.req.valid("param")
    const detail = await c.get("db").transaction(async (tx) => {
        const [account] = await tx.select({ email: user.email }).from(user).where(eq(user.id, userId)).limit(1)
        const [membership] = await tx
            .select({
                username: communityIdentities.username,
                providerDisplayName: communityIdentities.providerDisplayName,
                avatarUrl: communityIdentities.avatarUrl,
                communityId: communityMemberships.communityId,
                nickname: communityMemberships.nickname,
                roles: communityMemberships.roleNames,
                verifiedAt: communityMemberships.verifiedAt,
                lastCheckedAt: communityMemberships.lastCheckedAt,
            })
            .from(communityIdentities)
            .innerJoin(communityMemberships, eq(communityMemberships.identityId, communityIdentities.identityId))
            .where(verifiedMembersOf([userId], c.env.DISCORD_GUILD_ID))
            .limit(1)
        return { account, membership }
    })

    return c.json({
        userId,
        accountEmail: detail.account?.email ?? null,
        // verifiedAt が null の行は、検索の条件で除いている
        membership: detail.membership
            ? { ...detail.membership, verifiedAt: detail.membership.verifiedAt as string }
            : null,
    }, 200)
}

// 確かめた結果を記録する。membership が null なら「参加していない」
const recordMembership = async (
    db: RlsDatabase,
    identityId: string,
    communityId: string,
    membership: CommunityMembership | null,
) => {
    const now = new Date().toISOString()
    const result = {
        membershipStatus: membership ? "member" as const : "not_member" as const,
        nickname: membership?.nickname ?? null,
        roleIds: membership?.roles.map((role) => role.id) ?? [],
        roleNames: membership?.roles.map((role) => role.name) ?? [],
        verifiedAt: membership ? now : null,
        lastCheckedAt: now,
    }
    await db.transaction((tx) => tx
        .insert(communityMemberships)
        .values({ identityId, communityId, ...result })
        .onConflictDoUpdate({
            target: [communityMemberships.identityId, communityMemberships.communityId],
            set: result,
        }))
}

// 承認の直前に、申請した人が今もサーバーに参加しているかを Discord に確かめ直す
export const verifyIdentityService: RouteHandler<typeof verifyIdentityRoute, AppContext> = async (c) => {
    setPrivateNoStore(c)
    if (!can(c.get("appUser").permissions, "member.review")) {
        return c.json(forbidden, 403)
    }

    const { userId } = c.req.valid("param")
    const db = c.get("db")
    const communityId = c.env.DISCORD_GUILD_ID
    const [identity] = await db.transaction((tx) => tx
        .select({
            identityId: communityIdentities.identityId,
            providerAccountId: communityIdentities.providerAccountId,
            username: communityIdentities.username,
            providerDisplayName: communityIdentities.providerDisplayName,
        })
        .from(communityIdentities)
        .where(and(eq(communityIdentities.userId, userId), eq(communityIdentities.provider, "discord")))
        .limit(1))
    if (!identity) {
        return c.json({ code: "DISCORD_ACCOUNT_NOT_LINKED", message: "The user has no verified Discord account." }, 409)
    }

    try {
        // Discord への問い合わせは時間がかかるので、データベースのトランザクションの外で行う
        const membership = await c.get("community").getGuildMembership(identity.providerAccountId)
        await recordMembership(db, identity.identityId, communityId, membership)

        const certificate = await issueMembershipCertificate({
            userId,
            displayName: chooseDisplayName({ ...identity, nickname: membership.nickname }),
        }, c.env.JWT_SECRET)
        return c.json({ certificate }, 200)
    } catch (error) {
        if (isDiscordUnknownMember(error)) {
            await recordMembership(db, identity.identityId, communityId, null)
            return c.json({ code: "DISCORD_GUILD_MEMBERSHIP_REQUIRED", message: "The user is not in the Discord guild." }, 412)
        }
        if (error instanceof CommunityProviderError) {
            console.error("[Identity] Guild verification failed", { status: error.status })
            return c.json({ code: "DISCORD_SERVICE_UNAVAILABLE", message: "Discord could not verify guild membership." }, 502)
        }
        throw error
    }
}
