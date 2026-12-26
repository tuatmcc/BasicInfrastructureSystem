import { OpenAPIHono } from "@hono/zod-openapi"
import { AppContext } from "../core/types"

import { userRouter } from './member/router'
import { gradeRouter } from './grade/router'
import { roleRouter } from './role/router'
import { meRouter } from './me/router'
import { activeMemberRouter } from './active-member/router'

export const apiv0Router = new OpenAPIHono<AppContext>()
    .route("/member", userRouter)
    .route("/grade", gradeRouter)
    .route("/role", roleRouter)
    .route("/me", meRouter)
    .route("/active-member", activeMemberRouter)
