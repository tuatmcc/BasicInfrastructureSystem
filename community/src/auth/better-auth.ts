import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import * as authTables from "../../../share/drizzle/auth";
import { AppContext } from "../core/types";
import { Context } from "hono";
import { createRoute, z } from "@hono/zod-openapi";
import { sign } from "hono/jwt";
import { setCookie } from "hono/cookie";
import { getAuthDatabase, type AppDatabase } from "../core/db";

export const getAuth = (c: Context<AppContext>, database?: AppDatabase) => {
    const db = database ?? getAuthDatabase(c);
    return betterAuth({
        database: drizzleAdapter(db, {
            provider: "pg",
            schema: authTables
        }),
        secret: c.env.BETTER_AUTH_SECRET,
        baseURL: c.env.COMMUNITY_URL || "http://localhost:8787",
        trustedOrigins: [
            c.env.FRONTEND_URL || "http://localhost:3000"
        ],
        // additionalFields は使わない。部員であることや権限は member が持つ。
        // Better Auth のテーブルには認証の情報だけを持たせ、別のデータベースへ移せるようにしておく。
        account: {
            encryptOAuthTokens: true,
            accountLinking: {
                enabled: true,
                disableImplicitLinking: true,
                allowDifferentEmails: true,
                allowUnlinkingAll: false,
                updateUserInfoOnLink: false,
            },
        },
        socialProviders: {
            // ログイン手段は Discord だけ。同じアカウントで、ログインと、
            // 入部時に確かめるサーバー参加の証明の両方をまかなう。
            // そのため、別のログイン手段とアカウントを結び付ける必要がない。
            discord: {
                clientId: c.env.DISCORD_CLIENT_ID,
                clientSecret: c.env.DISCORD_CLIENT_SECRET,
                // Better Auth の既定（identify と email）に追加で求める範囲。
                scope: ["guilds"],
            }
        },
        // 同じ人（IP アドレス）が短い時間に何度も呼ぶのを断る。数えるのは本番だけ（Better Auth の既定）。
        rateLimit: {
            customRules: {
                // 既定は 10 秒に 3 回で、パスワードの総当たりを防ぐためのもの。ここにはパスワードがない。
                // 部室の Wi-Fi などでは全員の IP アドレスが同じになるので、一斉にログインしても
                // 弾かれないよう、ほかの API の既定と同じ 10 秒に 100 回にする。
                "/sign-in/social": { window: 10, max: 100 },
            },
        },
        advanced: {
            cookiePrefix: "app-auth",
            ipAddress: {
                // Cloudflare が付ける、利用者の IP アドレス。既定の X-Forwarded-For は Worker に届かないので、
                // 指定しないと全員が 1 人として数えられる。
                ipAddressHeaders: ["cf-connecting-ip"],
            },
        }
    });
};

// JWT を発行するエンドポイントの定義
export const getJwtRoute = createRoute({
    method: "get",
    path: "/jwt",
    summary: "Generate custom JWT and set cookie after successful Better Auth authentication",
    responses: {
        302: {
            description: "Redirect to frontend home with app-authorization cookie set",
        },
        400: {
            description: "Bad Request",
            content: {
                "application/json": {
                    schema: z.object({
                        error: z.string(),
                    }),
                },
            },
        },
    },
});

// JWT を発行するエンドポイントの処理
export const getJwtHandler = async (c: Context<AppContext>) => {
    const auth = getAuth(c);
    const session = await auth.api.getSession({
        headers: c.req.raw.headers,
    });

    const frontendUrl = c.env.FRONTEND_URL || 'http://localhost:3000';

    if (!session) {
        console.error("[JWT Endpoint] No session found. Redirecting to login.");
        return c.redirect(`${frontendUrl}/login?error=no_session`);
    }

    try {
        // 誰がログインしたかは Better Auth が確かめた。何ができるかは、トークンに入れない。
        const payload = {
            id: session.user.id,
            sid: session.session.id,
            name: session.user.name,
            exp: Math.min(
                Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7,
                Math.floor(new Date(session.session.expiresAt).getTime() / 1000),
            ),
        };

        const token = await sign(payload, c.env.JWT_SECRET, 'HS256');
        const isLocal = !c.env.COMMUNITY_URL || c.env.COMMUNITY_URL.includes('localhost');

        setCookie(c, 'app-authorization', token, {
            path: '/',
            httpOnly: true,
            secure: !isLocal,
            sameSite: 'Lax',
            maxAge: 60 * 60 * 24 * 7,
            domain: c.env.COOKIE_DOMAIN || undefined,
        });

        console.log(`[JWT Endpoint] Successfully issued JWT for user ${session.user.id}`);
        // 部員かどうかや権限は、ここではわからない。次にどのページを開くかは画面が決める。
        return c.redirect(`${frontendUrl}/login/complete`);
    } catch (error) {
        console.error("[JWT Endpoint] Error generating JWT:", error);
        return c.redirect(`${frontendUrl}/login?error=jwt_generation_failed`);
    }
};
