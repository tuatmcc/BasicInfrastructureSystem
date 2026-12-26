import type { InferResponseType } from 'hono/client';
import type { CommunityClient, MemberClient } from '@/lib/client';
import { PermissionCertificateError } from '@/lib/permission-certificate';

// 型は手で書き写さず、API の定義から取り出す。API の応答が変われば、ここで型エラーになって気づける。
export type ReactionSummary = InferResponseType<
  CommunityClient['api']['v0']['message'][':id']['reactions']['$get'],
  200
>;
export type ActiveMember = InferResponseType<
  MemberClient['api']['v0']['member']['active']['search']['$post'],
  200
>[number];

type Clients = { communityClient: CommunityClient; memberClient: MemberClient };

export type EventDetail =
  | { error: string }
  /** activeMembers は、member から取得できなかったときは null。空の一覧（在籍者がいない）とは区別する */
  | { summary: ReactionSummary; activeMembers: ActiveMember[] | null };

const fetchActiveMembers = async (memberClient: MemberClient, summary: ReactionSummary) => {
  const userIds = summary.people.flatMap((person) => person.userId ?? []);
  try {
    const response = await memberClient.api.v0.member.active.search.$post({ json: { userIds } });
    if (response.status === 200) return await response.json();
    console.error('在籍者の情報を取得できませんでした:', response.status);
  } catch (error) {
    console.error('在籍者の情報を取得できませんでした:', error);
  }
  return null;
};

// member と community は通信しないので、画面が両方に聞く（docs/aidlc/components.md 2.3）。
//   1. community … 誰がどのリアクションをしたか
//   2. member    … その人たちのうち、在籍中の部員の情報
export const loadEventDetail = async (
  { communityClient, memberClient }: Clients,
  eventId: string,
): Promise<EventDetail> => {
  try {
    const response = await communityClient.api.v0.message[':id'].reactions.$get({ param: { id: eventId } });
    if (response.status === 403) return { error: '管理者権限がないため、リアクション集計は表示できません。' };
    if (response.status === 404) return { error: 'イベント通知メッセージが見つかりません。' };
    if (response.status !== 200) return { error: `リアクション集計の取得に失敗しました: ${response.status}` };

    const summary = await response.json();
    return { summary, activeMembers: await fetchActiveMembers(memberClient, summary) };
  } catch (error) {
    console.error('リアクション集計を取得できませんでした:', error);
    return {
      error: error instanceof PermissionCertificateError
        ? error.message
        : 'リアクション集計の取得中にサーバーエラーが発生しました。',
    };
  }
};
