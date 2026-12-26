import type { Context, Next } from 'hono'
import { AppContext } from './types'
import { verify } from 'hono/jwt'
import { eq } from 'drizzle-orm'
import { appAccounts } from '../../../share/drizzle/member'
import { LOGIN_CERTIFICATE_HEADER } from '../../../share/login-certificate'
import { isValidLoginCertificate } from './login-certificate'
import { findPermissions } from './permissions'

export type authUser = {
  id: string
}

export type appUser = {
  id: string
  memberId: string | null
  /**
   * この呼び出し元ができること。部員が持つロールからたどって求めた権限の一覧。
   * 判定には share/permissions の `can()` を使い、ロール名で分岐しない。
   */
  permissions: readonly string[]
}

// ログインしている人が、どの部員で、何ができるかを調べる。
// 誰がログインしているかは、証明書で確かめ終えている。ログインの表（app_auth）は読まない。
const loadAppUser = async (c: Context<AppContext>, userId: string): Promise<appUser> => {
  const db = c.get('db')
  const loaded = await db.transaction(async (tx) => {
    const [account] = await tx
      .select({ memberId: appAccounts.memberId })
      .from(appAccounts)
      .where(eq(appAccounts.userId, userId));

    // ログインしたばかりの人には、まだ行がない。member を最初に使ったときに作る。
    if (!account) {
      await tx.insert(appAccounts).values({ userId }).onConflictDoNothing();
    }

    return {
      id: userId,
      memberId: account?.memberId ?? null,
      permissions: await findPermissions(tx, userId),
    };
  });

  db.setIdentity({ userId });
  return loaded;
}

// 開発用の抜け道はトークンの検証を丸ごと飛ばすので、デプロイ先で有効になると
// API を誰でも使えてしまう。NODE_ENV は設定ミスで本番にも入り得るただの変数だが、
// リクエストが実際に届いたホスト名はそうではない。両方がそろったときだけ抜け道を使う。
const isLocalRequest = (c: Context<AppContext>) => {
  try {
    const hostname = new URL(c.req.url).hostname
    return hostname === 'localhost'
      || hostname === '127.0.0.1'
      || hostname === '::1'
      || hostname === '[::1]'
  } catch {
    return false
  }
}

export const authMiddleware = async (c: Context<AppContext>, next: Next) => {
  let userId: string;

  if (c.env.NODE_ENV === 'development' && isLocalRequest(c)) {
    // 開発用：データベースにあるモックユーザーの最新の状態を読み込む。証明書も要らない。
    const developmentUserId = c.env.DEV_USER_ID?.trim();
    if (!developmentUserId) {
      return c.json({ error: 'Development authentication requires DEV_USER_ID' }, 500);
    }
    userId = developmentUserId;
    console.warn("[Auth Middleware] Running in development mode. Database-backed mock user has been set.");
  } else {
    console.log("[Auth Middleware] Checking authentication for request:")
    // Authorizationヘッダーか、Cookie 'app-authorization' からJWTを取得
    const authHeader = c.req.header('Authorization');
    let token: string | undefined;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.substring(7);
    } else {
      const { getCookie } = await import('hono/cookie');
      token = getCookie(c, 'app-authorization');
    }

    if (!token) {
      return c.json({ error: 'Unauthorized: No token provided' }, 401);
    }

    try {
      const payload = await verify(token, c.env.JWT_SECRET, 'HS256');
      if (typeof payload.id !== 'string' || payload.id.length === 0) {
        return c.json({ error: 'Unauthorized: Invalid token subject' }, 401);
      }
      if (typeof payload.sid !== 'string' || payload.sid.length === 0) {
        return c.json({ error: 'Unauthorized: Session binding is missing' }, 401);
      }
      userId = payload.id;
    } catch (error) {
      console.error("[Auth Middleware] Invalid token:", error);
      return c.json({ error: 'Unauthorized: Invalid token' }, 401);
    }

    // トークンは最大 7 日使えるので、これだけではログアウトしたかどうかがわからない。
    // ログインが今も有効なことは、community が発行した証明書で確かめる。
    // 使えないときは、401 ではなく 428（先に必要なものがある）を返し、画面がもらい直せるようにする。
    const certificate = c.req.header(LOGIN_CERTIFICATE_HEADER);
    if (!certificate) {
      return c.json({ error: 'A login certificate is required', code: 'login_certificate_required' }, 428);
    }
    if (!await isValidLoginCertificate(certificate, c.env.JWT_SECRET, userId)) {
      return c.json({ error: 'The login certificate is not valid', code: 'login_certificate_invalid' }, 428);
    }
  }

  c.set('appUser', await loadAppUser(c, userId));
  await next();
}
