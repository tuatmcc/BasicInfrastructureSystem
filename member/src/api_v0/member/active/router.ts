import { OpenAPIHono } from "@hono/zod-openapi"
import type { AppContext } from "../../../core/types"
import { searchActiveMembersRoute } from "./schema"
import { searchActiveMembersService } from "./service"

// 在籍中の部員の情報を探す。/api/v0/member/active 以下に置く。
export const activeMemberRouter = new OpenAPIHono<AppContext>()
  .openapi(searchActiveMembersRoute, searchActiveMembersService)
