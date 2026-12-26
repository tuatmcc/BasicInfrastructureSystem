import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEventDetailViewModel, formatEventDate } from './detailUtils';
import type { ActiveMember, ReactionSummary } from './eventDetailApi';

const personOf = (discordUserId: string, discordUsername: string, userId: string | null, reactions: string[]) => ({
  discordUserId,
  discordUsername,
  discordGlobalName: null,
  discordNickname: null,
  discordRoles: [],
  reactions,
  userId,
});

const summary: ReactionSummary = {
  eventMessage: {
    id: 'event-1',
    channelId: '123456789012345678',
    messageId: '223456789012345678',
    content: '参加確認\n集合時間は9時',
    createdBy: 'admin-1',
    createdAt: '2026-07-01T00:00:00Z',
    updatedAt: '2026-07-01T00:00:00Z',
  },
  reactions: [{ emoji: '✅', count: 3 }, { emoji: '🍱', count: 1 }],
  people: [
    personOf('323456789012345678', 'taro', 'user-1', ['✅', '🍱']),
    // ログインしたことはあるが、在籍中ではない人
    personOf('423456789012345678', 'hanako', 'user-2', ['✅']),
    // このシステムを使ったことがない人
    personOf('523456789012345678', 'jiro', null, ['✅']),
  ],
};

const taro: ActiveMember = {
  userId: 'user-1',
  memberId: 'member-1',
  name: '山田 太郎',
  displayName: '太郎',
  displayGrade: 'B2',
  studentId: 'S001',
  studentEmail: 'taro@example.edu',
  emergencyContact: '090-0000-0000',
  insurance: true,
  someAllergy: false,
  allergyDetails: null,
  skills: ['TypeScript'],
  interests: ['Robotics'],
  currentActivities: 'Robot controller',
  bio: 'Embedded developer',
};

test('formatEventDate formats valid dates and preserves invalid values', () => {
  assert.match(formatEventDate('2026-07-01T00:00:00Z'), /2026/);
  assert.equal(formatEventDate('not-a-date'), 'not-a-date');
});

test('リアクションした人に、在籍者の情報を合わせる。在籍していない人は member が null になる', () => {
  const view = buildEventDetailViewModel(summary, [taro]);

  assert.equal(view.eventTitle, 'イベント通知メッセージ (223456789012345678)');
  assert.equal(view.eventContent, '参加確認\n集合時間は9時');
  // 在籍者は登録氏名、それ以外の人は Discord の名前で並ぶ
  assert.deepEqual(view.people, [
    { ...summary.people[0], name: '山田 太郎', member: taro },
    { ...summary.people[1], name: 'hanako', member: null },
    { ...summary.people[2], name: 'jiro', member: null },
  ]);
  assert.deepEqual(view.reactionBadges, [
    { emoji: '✅', count: 3, names: ['山田 太郎', 'hanako', 'jiro'] },
    { emoji: '🍱', count: 1, names: ['山田 太郎'] },
  ]);
});

test('在籍者の情報を取得できなければ、一覧を作らない（全員を「未登録」にしない）', () => {
  const view = buildEventDetailViewModel(summary, null);
  assert.equal(view.people, null);
  // イベントの内容とリアクションの数は、community だけでわかるので出す
  assert.equal(view.reactionBadges[0].count, 3);

  // 取得できて 0 人だったときは、全員が「未登録」の一覧になる
  assert.deepEqual(buildEventDetailViewModel(summary, []).people?.map((row) => row.member), [null, null, null]);
});
