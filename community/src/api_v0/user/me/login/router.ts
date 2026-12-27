import { OpenAPIHono } from "@hono/zod-openapi"
import type { AppContext } from "../../../../core/types"
import { issueLoginCertificateRoute } from "./schema"
import { issueLoginCertificateService } from "./service"

// 自分のログインについて答える。/api/v0/user/me/login 以下に置く。
export const userLoginRouter = new OpenAPIHono<AppContext>()
    .openapi(issueLoginCertificateRoute, issueLoginCertificateService)
