import { OpenAPIHono } from "@hono/zod-openapi"
import type { AppContext } from "../../core/types"
import { getIdentityRoute, searchIdentitiesRoute, verifyIdentityRoute } from "./schema"
import { getIdentityService, searchIdentitiesService, verifyIdentityService } from "./service"

// ほかの人のコミュニティの情報。/api/v0/identity 以下に置く。
export const identityRouter = new OpenAPIHono<AppContext>()
    .openapi(searchIdentitiesRoute, searchIdentitiesService)
    .openapi(getIdentityRoute, getIdentityService)
    .openapi(verifyIdentityRoute, verifyIdentityService)
