import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import type { AppContext } from "../../core/types";
import {
    createMessageService,
    getMessageService,
    listMessagesService
} from "./service";
import {
    createMessageRoute,
    getMessageRoute,
    listMessagesRoute
} from "./schema";
import { messageReactionRouter } from "./reaction/router";


export const messageRouter = new OpenAPIHono<AppContext>()
    .openapi(createMessageRoute, createMessageService)
    .openapi(listMessagesRoute, listMessagesService)
    .openapi(getMessageRoute, getMessageService)
    .route("/:id/reactions", messageReactionRouter);
