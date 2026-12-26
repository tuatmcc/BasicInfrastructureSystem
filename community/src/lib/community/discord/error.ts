import { CommunityProviderError } from '../error';

// サーバーに参加していないことを表すエラーか。
// 同じ 404 でも、サーバー自体が見つからない（ボットの設定の誤りなど）ときは、参加していない証拠にはならない。
// 10007 は Discord の "Unknown Member"。
export const isDiscordUnknownMember = (error: unknown): error is CommunityProviderError => {
  if (!(error instanceof CommunityProviderError) || error.status !== 404) {
    return false;
  }

  return typeof error.details === 'object'
    && error.details !== null
    && 'code' in error.details
    && error.details.code === 10007;
};
