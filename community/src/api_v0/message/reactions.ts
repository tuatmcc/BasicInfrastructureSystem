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

// 在籍中の部員だけが持つ情報。非公開の情報（学籍番号・緊急連絡先など）を含む
export type ActiveMember = {
    memberId: string;
    userId: string;
    name: string;
    displayName: string | null;
    accountEmail: string | null;
    displayGrade: string | null;
    studentId: string;
    studentEmail: string;
    emergencyContact: string;
    insurance: boolean;
    someAllergy: boolean;
    allergyDetails: string | null;
    skills: string[];
    interests: string[];
    currentActivities: string | null;
    bio: string | null;
};

// Discord アカウントが、このシステムにつながっている人
export type LinkedPerson = {
    discordUserId: string;
    discordNickname: string | null;
    discordRoles: string[];
    member: ActiveMember | null;
};

export type ReactionUsersByEmoji = {
    emoji: string;
    count: number;
    users: CommunityReactionUser[];
};

// リアクションのバッジに出す名前。非公開の情報は people に 1 人 1 回だけ入れ、
// リアクションの数だけ繰り返さない。
export type ReactionParticipant = {
    discordUserId: string;
    discordUsername: string;
    discordGlobalName: string | null;
    memberName: string | null;
    displayName: string | null;
};

// リアクションした人。member が null なら「未登録」（在籍中の部員ではない）
export type ReactionPerson = {
    discordUserId: string;
    discordUsername: string;
    discordGlobalName: string | null;
    discordNickname: string | null;
    discordRoles: string[];
    reactions: string[];
    member: ActiveMember | null;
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

    const reactions = reactionUsersByEmoji.map(({ emoji, count, users }) => ({
        emoji,
        count,
        users: users.map((discordUser): ReactionParticipant => {
            const linked = linkedByDiscordId.get(discordUser.id);
            const discordNames = {
                discordUserId: discordUser.id,
                discordUsername: discordUser.username,
                discordGlobalName: discordUser.displayName,
            };

            // 複数のリアクションをした人は 1 人にまとめ、リアクションだけを足していく
            const person = people.get(discordUser.id);
            if (person) {
                person.reactions.push(emoji);
            } else {
                people.set(discordUser.id, {
                    ...discordNames,
                    discordNickname: linked?.discordNickname ?? null,
                    discordRoles: linked?.discordRoles ?? [],
                    reactions: [emoji],
                    member: linked?.member ?? null,
                });
            }

            return {
                ...discordNames,
                memberName: linked?.member?.name ?? null,
                displayName: linked?.member?.displayName ?? null,
            };
        }),
    }));

    return {
        eventMessage,
        discordMessage,
        reactions,
        people: Array.from(people.values()),
    };
};
