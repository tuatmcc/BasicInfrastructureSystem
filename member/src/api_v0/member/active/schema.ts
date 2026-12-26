import { createRoute, z } from "@hono/zod-openapi"

// 在籍中の部員の情報を、ログインの ID から探す API。
// リアクション一覧のように、ほかのサービスが知っている人の一覧に、部員の情報を合わせるときに画面が使う。

const ErrorSchema = z.object({
  error: z.string(),
  code: z.string(),
}).openapi("ActiveMemberErrorResponse")

export const ActiveMemberSchema = z.object({
  userId: z.string(),
  memberId: z.string(),
  name: z.string(),
  displayName: z.string().nullable(),
  displayGrade: z.string(),
  studentId: z.string(),
  studentEmail: z.string(),
  emergencyContact: z.string(),
  insurance: z.boolean(),
  someAllergy: z.boolean(),
  allergyDetails: z.string().nullable(),
  skills: z.array(z.string()),
  interests: z.array(z.string()),
  currentActivities: z.string().nullable(),
  bio: z.string().nullable(),
}).openapi("ActiveMember")

// GET ではなく POST なのは、ID が多いと URL に入りきらず、URL は記録にも残りやすいため
export const searchActiveMembersRoute = createRoute({
  method: "post",
  path: "/search",
  request: {
    body: {
      content: {
        "application/json": {
          schema: z.object({ userIds: z.array(z.string().min(1)).max(1000) }).openapi("SearchActiveMembers"),
        },
      },
    },
  },
  responses: {
    200: {
      description: "指定した人のうち、在籍中の部員だけ。申請中・却下・退部・未申請の人は含まれない",
      content: { "application/json": { schema: z.array(ActiveMemberSchema) } },
    },
    403: { description: "権限がありません", content: { "application/json": { schema: ErrorSchema } } },
  },
})
