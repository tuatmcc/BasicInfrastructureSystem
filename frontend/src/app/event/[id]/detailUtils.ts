import type { InferResponseType } from 'hono/client';
import type { communityClient } from '@/lib/client';

// 型は手で書き写さず、API の定義から取り出す。API の応答が変われば、ここで型エラーになって気づける。
export type EventReactionSummary = InferResponseType<
  typeof communityClient.api.v0.message[':id']['reactions']['$get'],
  200
>;
type ReactionParticipant = EventReactionSummary['reactions'][number]['users'][number];
type ReactionPerson = EventReactionSummary['people'][number];

// 一覧の 1 行。member が null なら「未登録」（在籍中の部員ではない）で、部員の情報を持たない
export type ReactionPersonRow = ReactionPerson & { name: string };

export const formatEventDate = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
};

const getDisplayName = (person: Pick<ReactionParticipant, 'memberName' | 'displayName' | 'discordGlobalName' | 'discordUsername'>) => (
  person.memberName ||
  person.displayName ||
  person.discordGlobalName ||
  person.discordUsername
);

export const buildEventDetailViewModel = (summary: EventReactionSummary) => ({
  eventTitle: `イベント通知メッセージ (${summary.eventMessage.messageId})`,
  eventContent: summary.eventMessage.content,
  eventDate: formatEventDate(summary.eventMessage.createdAt),
  reactionBadges: summary.reactions.map((reaction) => ({
    emoji: reaction.emoji,
    count: reaction.count,
    names: reaction.users.map(getDisplayName),
  })),
  people: summary.people.map((person): ReactionPersonRow => ({
    ...person,
    name: getDisplayName({
      ...person,
      memberName: person.member?.name ?? null,
      displayName: person.member?.displayName ?? null,
    }),
  })),
});
