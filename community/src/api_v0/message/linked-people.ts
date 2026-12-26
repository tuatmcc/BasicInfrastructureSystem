import { and, eq, inArray } from "drizzle-orm";
import { communityIdentities, communityMemberships } from "../../../../share/drizzle/schema";
import type { RlsDatabase } from "../../core/db";
import type { LinkedPerson } from "./reactions";

// Discord のユーザー ID から、このシステムにログインしたことのある人を探す。
// 部員かどうかは community にはわからない。画面が userId を使って member に聞く（docs/aidlc/components.md 2.3）。
export const findLinkedPeople = async (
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
