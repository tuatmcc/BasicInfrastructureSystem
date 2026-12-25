import { and, eq, inArray } from "drizzle-orm";
import {
    appAccounts,
    communityIdentities,
    communityMemberships,
    grades,
    memberDirectoryProfiles,
    members,
    user as authUsers,
} from "../../../../share/drizzle/schema";
import type { RlsDatabase } from "../../core/db";
import type { LinkedPerson } from "./reactions";

// Discord のユーザー ID から、このシステムにつながっている人を探す。
//
// 部員の情報（member）を持つのは、在籍中の人だけ。
// 申請中・却下・退部の人は、部員の行がない人と同じく member が null になる（docs/aidlc/requirements.md FR-3.2）。
// 後から隠すのではなく、データベースから取り出さない。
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
            // 1 つの表の列だけをまとめると、つながる行がないとき、Drizzle はまとめた全体を null にする
            member: {
                memberId: members.memberId,
                name: members.name,
                studentId: members.studentId,
                studentEmail: members.studentEmail,
                emergencyContact: members.emergencyContact,
                insurance: members.insurance,
                someAllergy: members.someAllergy,
                allergyDetails: members.allergyDetails,
            },
            displayGrade: grades.displayGrade,
            profile: {
                displayName: memberDirectoryProfiles.displayName,
                skills: memberDirectoryProfiles.skills,
                interests: memberDirectoryProfiles.interests,
                currentActivities: memberDirectoryProfiles.currentActivities,
                bio: memberDirectoryProfiles.bio,
            },
        })
        .from(communityIdentities)
        .leftJoin(communityMemberships, and(
            eq(communityMemberships.identityId, communityIdentities.identityId),
            eq(communityMemberships.communityId, communityId),
        ))
        .leftJoin(appAccounts, eq(communityIdentities.userId, appAccounts.userId))
        // 在籍中という条件は、where ではなくここに書く。
        // where に書くと、在籍していない人が行ごと一覧から消えてしまう（FR-3.1 は全員を並べると決めている）。
        .leftJoin(members, and(
            eq(appAccounts.memberId, members.memberId),
            eq(members.memberStatus, "active"),
        ))
        .leftJoin(grades, eq(members.grade, grades.id))
        .leftJoin(memberDirectoryProfiles, eq(members.memberId, memberDirectoryProfiles.memberId))
        .where(and(
            eq(communityIdentities.provider, "discord"),
            inArray(communityIdentities.providerAccountId, discordUserIds),
        )));

    // ログイン用のメールアドレスも、在籍中の人の分だけ取り出す。
    // 認証の表は別のデータベースに移すことがあるので、結合せずに分けて問い合わせる。
    const activeUserIds = rows.filter((row) => row.member).map((row) => row.userId);
    const accounts = activeUserIds.length > 0
        ? await db.transaction((tx) => tx
            .select({ id: authUsers.id, email: authUsers.email })
            .from(authUsers)
            .where(inArray(authUsers.id, activeUserIds)))
        : [];
    const emailByUserId = new Map(accounts.map((account) => [account.id, account.email]));

    return rows.map(({ discordUserId, userId, discordNickname, discordRoles, member, displayGrade, profile }) => ({
        discordUserId,
        discordNickname,
        discordRoles: discordRoles ?? [],
        member: member && {
            ...member,
            userId,
            accountEmail: emailByUserId.get(userId) ?? null,
            displayGrade,
            displayName: profile?.displayName ?? null,
            skills: profile?.skills ?? [],
            interests: profile?.interests ?? [],
            currentActivities: profile?.currentActivities ?? null,
            bio: profile?.bio ?? null,
        },
    }));
};
