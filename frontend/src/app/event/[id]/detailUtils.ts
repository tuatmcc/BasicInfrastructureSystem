import type { ActiveMember, ReactionSummary } from './eventDetailApi';

type ReactionPerson = ReactionSummary['people'][number];

// 一覧の 1 行。member が null なら「未登録」（在籍中の部員ではない）で、部員の情報を持たない
export type ReactionPersonRow = ReactionPerson & { name: string; member: ActiveMember | null };

export const formatEventDate = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
};

const getDisplayName = (person: ReactionPerson, member: ActiveMember | null) => (
  member?.name ||
  member?.displayName ||
  person.discordGlobalName ||
  person.discordUsername
);

// リアクションした人に、在籍者の情報を userId で合わせる
const joinActiveMembers = (people: ReactionPerson[], activeMembers: ActiveMember[]): ReactionPersonRow[] => {
  const memberByUserId = new Map(activeMembers.map((member) => [member.userId, member]));
  return people.map((person) => {
    const member = (person.userId && memberByUserId.get(person.userId)) || null;
    return { ...person, member, name: getDisplayName(person, member) };
  });
};

export const buildEventDetailViewModel = (summary: ReactionSummary, activeMembers: ActiveMember[] | null) => {
  const rows = joinActiveMembers(summary.people, activeMembers ?? []);
  return {
    eventTitle: `イベント通知メッセージ (${summary.eventMessage.messageId})`,
    eventContent: summary.eventMessage.content,
    eventDate: formatEventDate(summary.eventMessage.createdAt),
    reactionBadges: summary.reactions.map(({ emoji, count }) => ({
      emoji,
      count,
      names: rows.filter((row) => row.reactions.includes(emoji)).map((row) => row.name),
    })),
    // 在籍者の情報がないまま一覧を作ると、全員が「未登録」に見えてしまうので、作らない
    people: activeMembers && rows,
  };
};
