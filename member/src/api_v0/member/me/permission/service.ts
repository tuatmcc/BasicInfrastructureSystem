import type { Context } from "hono"
import type { RouteHandler } from "@hono/zod-openapi"
import { eq } from "drizzle-orm"
import { members } from "../../../../../../share/drizzle/schema"
import { issuePermissionCertificate } from "../../../../core/permission-certificate"
import type { AppContext } from "../../../../core/types"
import { getMyPermissionRoute, issuePermissionCertificateRoute } from "./schema"

// 権限はいつでも変わるので、ブラウザや途中の経路に保存させない
const setPrivateNoStore = (c: Context<AppContext>) => {
  c.header("Cache-Control", "private, no-store, max-age=0")
  c.header("Pragma", "no-cache")
}

export const getMyPermissionService: RouteHandler<typeof getMyPermissionRoute, AppContext> = async (c) => {
  setPrivateNoStore(c)
  const { memberId, permissions } = c.get("appUser")

  const [member] = memberId
    ? await c.get("db").transaction((tx) => tx
      .select({ memberStatus: members.memberStatus })
      .from(members)
      .where(eq(members.memberId, memberId))
      .limit(1))
    : []

  return c.json({
    memberId,
    memberStatus: member?.memberStatus ?? null,
    permissions: [...permissions],
  }, 200)
}

export const issuePermissionCertificateService: RouteHandler<
  typeof issuePermissionCertificateRoute,
  AppContext
> = async (c) => {
  setPrivateNoStore(c)
  // appUser の権限は、認証ミドルウェアがこのリクエストのためにデータベースから調べた、今の権限
  const certificate = await issuePermissionCertificate(c.get("appUser"), c.env.JWT_SECRET)
  return c.json({ certificate }, 200)
}
