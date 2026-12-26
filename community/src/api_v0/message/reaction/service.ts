import type { RouteHandler } from "@hono/zod-openapi"
import { and, eq, inArray } from "drizzle-orm"
import { can } from "../../../../../share/permissions";
import { communityIdentities, communityMemberships, eventMessages } from "../../../../../share/drizzle/community"
import type { RlsDatabase } from "../../../core/db"
import type { AppContext } from "../../../core/types"
import { CommunityProviderError } from "../../../lib/community/error"
import type { CommunityMessage, CommunityReactionUser } from "../../../lib/community/type";
import { getMessageReactionsRoute } from "./schema"

export type EventMessageRecord = {
    id: string;
    channelId: string;
    messageId: string;
    content: string;
    createdBy: string;
    createdAt: string;
    updatedAt: string;
};

// Discord アカウントが、このシステムにログインしたことのある人
export type LinkedPerson = {
    discordUserId: string;
    userId: string;
    discordNickname: string | null;
    discordRoles: string[];
};

export type ReactionUsersByEmoji = {
    emoji: string;
    count: number;
    users: CommunityReactionUser[];
};

// リアクションした人
export type ReactionPerson = {
    discordUserId: string;
    discordUsername: string;
    discordGlobalName: string | null;
    discordNickname: string | null;
    discordRoles: string[];
    reactions: string[];
    /** このシステムでの ID。ログインしたことがなければ null。部員とは限らない */
    userId: string | null;
};

export const collectDiscordUserIds = (reactionUsersByEmoji: ReactionUsersByEmoji[]) => (
    Array.from(new Set(
        reactionUsersByEmoji.flatMap((reaction) => reaction.users.map((user) => user.id))
    ))
);

export const buildMessageReactionSummary = (
    eventMessage: EventMessageRecord,
    discordMessage: CommunityMessage,
    reactionUsersByEmoji: ReactionUsersByEmoji[],
    linkedPeople: LinkedPerson[],
) => {
    const linkedByDiscordId = new Map(linkedPeople.map((person) => [person.discordUserId, person]));
    const people = new Map<string, ReactionPerson>();

    for (const { emoji, users } of reactionUsersByEmoji) {
        for (const discordUser of users) {
            // 複数のリアクションをした人は 1 人にまとめ、リアクションだけを足していく
            const person = people.get(discordUser.id);
            if (person) {
                person.reactions.push(emoji);
                continue;
            }

            const linked = linkedByDiscordId.get(discordUser.id);
            people.set(discordUser.id, {
                discordUserId: discordUser.id,
                discordUsername: discordUser.username,
                discordGlobalName: discordUser.displayName,
                discordNickname: linked?.discordNickname ?? null,
                discordRoles: linked?.discordRoles ?? [],
                reactions: [emoji],
                userId: linked?.userId ?? null,
            });
        }
    }

    return {
        eventMessage,
        discordMessage,
        reactions: reactionUsersByEmoji.map(({ emoji, count }) => ({ emoji, count })),
        people: Array.from(people.values()),
    };
};

// Discord のユーザー ID から、このシステムにログインしたことのある人を探す。
// 部員かどうかは community にはわからない。画面が userId を使って member に聞く（docs/aidlc/components.md 2.3）。
const findLinkedPeople = async (
    db: RlsDatabase,
    discordUserIds: string[],
    communityId: string,
): Promise<LinkedPerson[]> => {
    if (discordUserIds.length === 0) return [];

    const rows = await db.transaction((tx) => tx
        .select({
            discordUserId: communityIdentities.providerAccountId,
            userId: communityIdentities.userId,
            discordNickname: communityMemberships.nickname,
            discordRoles: communityMemberships.roleNames,
        })
        .from(communityIdentities)
        .leftJoin(communityMemberships, and(
            eq(communityMemberships.identityId, communityIdentities.identityId),
            eq(communityMemberships.communityId, communityId),
        ))
        .where(and(
            eq(communityIdentities.provider, "discord"),
            inArray(communityIdentities.providerAccountId, discordUserIds),
        )));

    return rows.map((row) => ({ ...row, discordRoles: row.discordRoles ?? [] }));
};

export const getMessageReactionsService: RouteHandler<typeof getMessageReactionsRoute, AppContext> = async (c) => {
    const appUser = c.get("appUser");
    const community = c.get("community");
    const db = c.get("db");

    if (!can(appUser.permissions, "reaction.read")) {
        return c.json({ error: "Forbidden" }, 403);
    }

    const [eventMessage] = await db.transaction((tx) => tx
        .select()
        .from(eventMessages)
        .where(eq(eventMessages.id, c.req.valid("param").id))
        .limit(1));

    if (!eventMessage) {
        return c.json({ error: "Event message not found" }, 404);
    }

    try {
        const discordMessage = await community.getMessage(eventMessage.channelId, eventMessage.messageId);
        const reactionUsersByEmoji = await Promise.all(
            discordMessage.reactions.map(async (reaction) => ({
                emoji: reaction.emoji,
                count: reaction.count,
                users: await community.listMessageReactionUsers(
                    eventMessage.channelId,
                    eventMessage.messageId,
                    reaction.emoji
                ),
            }))
        );

        const linkedPeople = await findLinkedPeople(
            db,
            collectDiscordUserIds(reactionUsersByEmoji),
            c.env.DISCORD_GUILD_ID,
        );

        const summary = buildMessageReactionSummary(
            eventMessage,
            discordMessage,
            reactionUsersByEmoji,
            linkedPeople,
        );

        c.header("Cache-Control", "private, no-store");
        return c.json({
            eventMessage: summary.eventMessage,
            reactions: summary.reactions,
            people: summary.people,
        }, 200);
    } catch (error) {
        if (error instanceof CommunityProviderError) {
            if (error.status === 404) {
                return c.json({ error: "Discord message not found" }, 404);
            }

            return c.json({ error: "Discord service unavailable" }, 502);
        }

        throw error;
    }
};
