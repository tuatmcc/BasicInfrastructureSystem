import type { RouteHandler } from "@hono/zod-openapi"
import { and, eq, inArray } from "drizzle-orm"
import { can } from "../../../../../share/permissions"
import { appAccounts, grades, memberDirectoryProfiles, members } from "../../../../../share/drizzle/schema"
import type { AppContext } from "../../../core/types"
import { searchActiveMembersRoute } from "./schema"

export const searchActiveMembersService: RouteHandler<typeof searchActiveMembersRoute, AppContext> = async (c) => {
  // 個人情報を含むので、ブラウザや途中の経路に保存させない
  c.header("Cache-Control", "private, no-store, max-age=0")
  c.header("Pragma", "no-cache")

  const appUser = c.get("appUser")
  if (!can(appUser.permissions, "reaction.read")) {
    return c.json({ error: "Forbidden", code: "forbidden" }, 403)
  }

  const { userIds } = c.req.valid("json")
  const rows = await c.get("db").transaction((tx) => tx
    .select({
      userId: appAccounts.userId,
      memberId: members.memberId,
      name: members.name,
      displayName: memberDirectoryProfiles.displayName,
      displayGrade: grades.displayGrade,
      studentId: members.studentId,
      studentEmail: members.studentEmail,
      emergencyContact: members.emergencyContact,
      insurance: members.insurance,
      someAllergy: members.someAllergy,
      allergyDetails: members.allergyDetails,
      skills: memberDirectoryProfiles.skills,
      interests: memberDirectoryProfiles.interests,
      currentActivities: memberDirectoryProfiles.currentActivities,
      bio: memberDirectoryProfiles.bio,
    })
    .from(appAccounts)
    .innerJoin(members, eq(members.memberId, appAccounts.memberId))
    .innerJoin(grades, eq(grades.id, members.grade))
    .leftJoin(memberDirectoryProfiles, eq(memberDirectoryProfiles.memberId, members.memberId))
    .where(and(
      inArray(appAccounts.userId, userIds),
      // 在籍していない人の情報は、後から隠すのではなく、取り出さない（FR-3.2）
      eq(members.memberStatus, "active"),
    )))

  return c.json(rows.map((row) => ({
    ...row,
    skills: row.skills ?? [],
    interests: row.interests ?? [],
  })), 200)
}
