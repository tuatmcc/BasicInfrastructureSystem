import { can } from "../../../../share/permissions";
import { RouteHandler } from "@hono/zod-openapi"
import { AppContext } from "../../core/types"
import { CommunityProviderError } from "../../lib/community/error"
import {
    createMessageRoute,
    getMessageRoute,
    listMessagesRoute
} from "./schema"
import { eventMessages } from "../../../../share/drizzle/community"
import { desc, eq } from "drizzle-orm"

// ***** message *****
// イベント通知メッセージ送信のビジネスロジック
// リクエストを受け取り、Discord 操作（community プロバイダ）へ委譲します
// *****************

// create
// イベント通知メッセージを Discord へ送信し、メッセージIDを返す
export const createMessageService: RouteHandler<typeof createMessageRoute, AppContext> = async (c) => {
    const body = c.req.valid("json");
    const appUser = c.get("appUser");
    const community = c.get("community");
    const db = c.get("db");

    if (!can(appUser.permissions, "event.manage")) {
        return c.json({ error: "Forbidden" }, 403);
    }

    try {
        const result = await community.sendMessage({
            channelId: body.channelId,
            content: body.content,
            mentionRoleIds: body.mentionRoleIds,
        });

        const [eventMessage] = await db.transaction((tx) => tx
            .insert(eventMessages)
            .values({
                channelId: body.channelId,
                messageId: result.messageId,
                content: body.content,
                createdBy: appUser.id,
            })
            .returning());

        return c.json(eventMessage, 201);
    } catch (error) {
        if (error instanceof CommunityProviderError) {
            if (error.status === 400 || error.status === 403 || error.status === 404) {
                return c.json({ error: "Discord request failed" }, error.status);
            }

            return c.json({ error: "Discord service unavailable" }, 502);
        }

        throw error;
    }
};

export const listMessagesService: RouteHandler<typeof listMessagesRoute, AppContext> = async (c) => {
    const appUser = c.get("appUser");

    if (!can(appUser.permissions, "event.manage")) {
        return c.json({ error: "Forbidden" }, 403);
    }

    const messages = await c.get("db").transaction((tx) => tx
        .select()
        .from(eventMessages)
        .orderBy(desc(eventMessages.createdAt)));

    return c.json(messages, 200);
};

export const getMessageService: RouteHandler<typeof getMessageRoute, AppContext> = async (c) => {
    const appUser = c.get("appUser");

    if (!can(appUser.permissions, "event.manage")) {
        return c.json({ error: "Forbidden" }, 403);
    }

    const [eventMessage] = await c.get("db").transaction((tx) => tx
        .select()
        .from(eventMessages)
        .where(eq(eventMessages.id, c.req.param("id")))
        .limit(1));

    if (!eventMessage) {
        return c.json({ error: "Event message not found" }, 404);
    }

    return c.json(eventMessage, 200);
};
