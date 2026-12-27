import { createRoute, z } from "@hono/zod-openapi"

export const issueLoginCertificateRoute = createRoute({
    method: "post",
    path: "/certificate",
    responses: {
        200: {
            description: "自分のログインの証明書。member の API を呼ぶときに付ける。1 分たつと無効になる",
            content: { "application/json": { schema: z.object({ certificate: z.string() }).openapi("LoginCertificate") } },
        },
    },
})
