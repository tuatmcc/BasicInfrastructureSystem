import type { RouteHandler } from "@hono/zod-openapi"
import { issueLoginCertificate } from "../../../../core/login-certificate"
import type { AppContext } from "../../../../core/types"
import { issueLoginCertificateRoute } from "./schema"

// ログインが今も有効なことは、認証ミドルウェアがこのリクエストのために確かめている。
// ログアウトした人は、ここまで来る前に 401 で断られる。
export const issueLoginCertificateService: RouteHandler<typeof issueLoginCertificateRoute, AppContext> = async (c) => {
    c.header("Cache-Control", "private, no-store, max-age=0")
    c.header("Pragma", "no-cache")
    const certificate = await issueLoginCertificate(c.get("appUser").id, c.env.JWT_SECRET)
    return c.json({ certificate }, 200)
}
