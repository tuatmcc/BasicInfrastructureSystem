import { OpenAPIHono } from "@hono/zod-openapi";
import type { AppContext } from "../../../core/types";
import { getMessageReactionsRoute } from "./schema";
import { getMessageReactionsService } from "./service";

// /api/v0/message/{id}/reactions
export const messageReactionRouter = new OpenAPIHono<AppContext>()
    .openapi(getMessageReactionsRoute, getMessageReactionsService);
