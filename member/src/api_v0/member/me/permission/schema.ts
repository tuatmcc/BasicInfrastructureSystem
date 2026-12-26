import { createRoute, z } from "@hono/zod-openapi"
import { memberStatusValues } from "../../../../../../share/drizzle/schema"

// ログインした本人について答える API。権限は要らず、ログインしていれば誰でも使える。

export const MyPermissionSchema = z.object({
  memberId: z.string().nullable().openapi({ description: "部員 ID。まだ申請していなければ null" }),
  memberStatus: z.enum(memberStatusValues).nullable(),
  permissions: z.array(z.string()),
}).openapi("MyPermission")

export const PermissionCertificateSchema = z.object({
  certificate: z.string(),
}).openapi("PermissionCertificate")

export const getMyPermissionRoute = createRoute({
  method: "get",
  path: "/",
  responses: {
    200: { description: "自分の在籍状態と権限", content: { "application/json": { schema: MyPermissionSchema } } },
  },
})

export const issuePermissionCertificateRoute = createRoute({
  method: "post",
  path: "/certificate",
  responses: {
    200: {
      description: "自分の権限の証明書。1 分たつか、1 回使ったら無効になる",
      content: { "application/json": { schema: PermissionCertificateSchema } },
    },
  },
})
