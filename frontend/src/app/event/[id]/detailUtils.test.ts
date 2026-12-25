import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEventDetailViewModel, formatEventDate, EventReactionSummary } from './detailUtils';

const summary: EventReactionSummary = {
  eventMessage: {
    id: 'event-1',
    channelId: '123456789012345678',
    messageId: '223456789012345678',
    content: '参加確認\n集合時間は9時',
    createdBy: 'admin-1',
    createdAt: '2026-07-01T00:00:00Z',
    updatedAt: '2026-07-01T00:00:00Z',
  },
  reactions: [
    {
      emoji: '✅',
      count: 2,
      // バッジには名前だけが入る。非公開の情報は people に 1 人 1 回だけ入る
      users: [
        {
          discordUserId: '323456789012345678',
          discordUsername: 'taro',
          discordGlobalName: 'Taro',
          memberName: '山田 太郎',
          displayName: '太郎',
        },
        {
          discordUserId: '423456789012345678',
          discordUsername: 'hanako',
          discordGlobalName: null,
          memberName: null,
          displayName: null,
        },
      ],
    },
  ],
  people: [
    {
      discordUserId: '323456789012345678',
      discordUsername: 'taro',
      discordGlobalName: 'Taro',
      discordNickname: 'たろう',
      discordRoles: ['Member', 'Developer'],
      reactions: ['✅', '🍱'],
      member: {
        memberId: 'member-1',
        userId: 'user-1',
        name: '山田 太郎',
        displayName: '太郎',
        accountEmail: 'account@example.com',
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
      },
    },
    {
      discordUserId: '423456789012345678',
      discordUsername: 'hanako',
      discordGlobalName: null,
      discordNickname: null,
      discordRoles: [],
      reactions: ['✅'],
      member: null,
    },
  ],
};

test('formatEventDate formats valid dates and preserves invalid values', () => {
  assert.match(formatEventDate('2026-07-01T00:00:00Z'), /2026/);
  assert.equal(formatEventDate('not-a-date'), 'not-a-date');
});

test('buildEventDetailViewModel は、イベントの内容と、リアクションした人の一覧を表示用に整える', () => {
  const viewModel = buildEventDetailViewModel(summary);

  assert.equal(viewModel.eventTitle, 'イベント通知メッセージ (223456789012345678)');
  assert.equal(viewModel.eventContent, '参加確認\n集合時間は9時');
  assert.deepEqual(viewModel.reactionBadges, [{
    emoji: '✅',
    count: 2,
    names: ['山田 太郎', 'hanako'],
  }]);

  // 在籍者は登録氏名、未登録の人は Discord の名前で並ぶ
  assert.deepEqual(viewModel.people, [
    { ...summary.people[0], name: '山田 太郎' },
    { ...summary.people[1], name: 'hanako' },
  ]);
});
