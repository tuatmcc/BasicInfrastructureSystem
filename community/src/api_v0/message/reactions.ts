import type { CommunityMessage, CommunityReactionUser } from "../../lib/community/type";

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
