import { createRoute, z } from "@hono/zod-openapi"
import { discordSnowflakeSchema, errorSchema, eventMessageSchema } from "../schema"

export const reactionPersonSchema = z.object({
    discordUserId: discordSnowflakeSchema,
    discordUsername: z.string(),
    discordGlobalName: z.string().nullable(),
    discordNickname: z.string().nullable(),
    discordRoles: z.array(z.string()),
    reactions: z.array(z.string()),
    userId: z.string().nullable().openapi({
        description: "このシステムでの ID。ログインしたことがなければ null。部員の情報は member の /api/v0/active-member/search で探す",
    }),
}).openapi("ReactionPerson")

export const messageReactionSummarySchema = z.object({
    eventMessage: eventMessageSchema,
    reactions: z.array(z.object({
        emoji: z.string(),
        count: z.number(),
    })),
    people: z.array(reactionPersonSchema),
}).openapi("MessageReactionSummary")

export const getMessageReactionsRoute = createRoute({
    method: "get",
    path: "/",
    request: {
        params: z.object({ id: z.string() }),
    },
    responses: {
        200: {
            description: "Discord リアクションユーザー集計",
            content: {
                "application/json": {
                    schema: messageReactionSummarySchema,
                },
            },
        },
        403: {
            description: "Forbidden",
            content: {
                "application/json": {
                    schema: errorSchema,
                },
            },
        },
        404: {
            description: "Not Found",
            content: {
                "application/json": {
                    schema: errorSchema,
                },
            },
        },
        502: {
            description: "Bad Gateway",
            content: {
                "application/json": {
                    schema: errorSchema,
                },
            },
        },
    },
});
