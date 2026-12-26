import { OpenAPIHono } from "@hono/zod-openapi"
import type { AppContext } from "../../../../core/types"
import { getMyPermissionRoute, issuePermissionCertificateRoute } from "./schema"
import { getMyPermissionService, issuePermissionCertificateService } from "./service"

// ログインした本人について答える。/api/v0/member/me/permission 以下に置く。
export const myPermissionRouter = new OpenAPIHono<AppContext>()
  .openapi(getMyPermissionRoute, getMyPermissionService)
  .openapi(issuePermissionCertificateRoute, issuePermissionCertificateService)
