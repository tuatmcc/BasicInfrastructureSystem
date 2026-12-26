import { OpenAPIHono } from "@hono/zod-openapi"
import type { AppContext } from "../../core/types"
import { getMeRoute, issuePermissionCertificateRoute } from "./schema"
import { getMeService, issuePermissionCertificateService } from "./service"

// ログインした本人について答える。/api/v0/me 以下に置く。
export const meRouter = new OpenAPIHono<AppContext>()
  .openapi(getMeRoute, getMeService)
  .openapi(issuePermissionCertificateRoute, issuePermissionCertificateService)
