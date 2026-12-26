import { createRoute, z } from "@hono/zod-openapi"

// ほかの人のコミュニティ（Discord）の情報を扱う API。誰に見せてよいかで分けている。
//   search … 名簿を見られる人（member.read_public）。サーバーでの名前とロールだけ
//   detail … 部員の個人情報を見られる人（member.read_private）。確認日時やログイン用メールも含む
//   verify … 入部を審査する人（member.review）。参加を確かめ直して証明書を出す
// 本人が自分のことを確かめる API は user/me/identity にある。

const errorSchema = z.object({
    code: z.string(),
    message: z.string(),
}).openapi("IdentityError")

export const publicIdentitySchema = z.object({
    userId: z.string(),
    provider: z.string(),
    communityId: z.string(),
    nickname: z.string().nullable(),
    roles: z.array(z.string()),
}).openapi("PublicIdentity")

export const identityDetailSchema = z.object({
    userId: z.string(),
    accountEmail: z.string().nullable().openapi({ description: "ログイン用のメールアドレス" }),
    // サーバーへの参加を確認できていなければ null
    membership: z.object({
        username: z.string(),
        providerDisplayName: z.string().nullable(),
        avatarUrl: z.string().nullable(),
        communityId: z.string(),
        nickname: z.string().nullable(),
        roles: z.array(z.string()),
        verifiedAt: z.string(),
        lastCheckedAt: z.string(),
    }).nullable(),
}).openapi("IdentityDetail")

const userIdParamSchema = z.object({
    userId: z.string().openapi({ param: { name: "userId", in: "path" } }),
})

// GET ではなく POST なのは、ID が多いと URL に入りきらず、URL は記録にも残りやすいため
export const searchIdentitiesRoute = createRoute({
    method: "post",
    path: "/search",
    request: {
        body: {
            content: {
                "application/json": {
                    schema: z.object({ userIds: z.array(z.string().min(1)).max(1000) }).openapi("SearchIdentities"),
                },
            },
        },
    },
    responses: {
        200: {
            description: "指定した人のうち、サーバーへの参加を確認できている人の情報",
            content: { "application/json": { schema: z.array(publicIdentitySchema) } },
        },
        403: { description: "権限がありません", content: { "application/json": { schema: errorSchema } } },
    },
})

export const getIdentityRoute = createRoute({
    method: "get",
    path: "/{userId}",
    request: { params: userIdParamSchema },
    responses: {
        200: { description: "指定した人の詳細", content: { "application/json": { schema: identityDetailSchema } } },
        403: { description: "権限がありません", content: { "application/json": { schema: errorSchema } } },
    },
})

export const verifyIdentityRoute = createRoute({
    method: "post",
    path: "/{userId}/verify",
    request: { params: userIdParamSchema },
    responses: {
        200: {
            description: "今も参加していることを確かめ、参加の証明書を発行した",
            content: { "application/json": { schema: z.object({ certificate: z.string() }).openapi("MembershipCertificate") } },
        },
        403: { description: "権限がありません", content: { "application/json": { schema: errorSchema } } },
        409: { description: "Discord アカウントを確認できていません", content: { "application/json": { schema: errorSchema } } },
        412: { description: "サーバーに参加していません", content: { "application/json": { schema: errorSchema } } },
        502: { description: "Discord に確かめられませんでした", content: { "application/json": { schema: errorSchema } } },
    },
})
