import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createTable,
  getCoreRowModel,
  getSortedRowModel,
} from '@tanstack/table-core';
import {
  buildReactionMembersCsv,
  matchesMemberTableFilter,
} from './memberTableUtils';
import type { ReactionPersonRow } from './detailUtils';

const taro: ReactionPersonRow = {
  name: '山田 太郎',
  discordUserId: '123456789012345678',
  discordUsername: 'taro',
  discordGlobalName: 'Taro Yamada',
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
};

const hanako: ReactionPersonRow = {
  name: '佐藤 "花子"',
  discordUserId: '223456789012345678',
  discordUsername: 'hanako',
  discordGlobalName: null,
  discordNickname: null,
  discordRoles: ['Member'],
  reactions: ['❌'],
  member: {
    memberId: 'member-2',
    userId: 'user-2',
    name: '佐藤 "花子"',
    displayName: '花子',
    accountEmail: 'hanako-account@example.com',
    displayGrade: 'M1',
    studentId: 'S002',
    studentEmail: 'hanako@example.edu',
    emergencyContact: '080-0000-0000',
    insurance: false,
    someAllergy: true,
    allergyDetails: 'Peanuts',
    skills: ['Design'],
    interests: ['UI'],
    currentActivities: 'Website redesign',
    bio: 'Designer',
  },
};

const unregistered: ReactionPersonRow = {
  name: 'jiro',
  discordUserId: '323456789012345678',
  discordUsername: 'jiro',
  discordGlobalName: null,
  discordNickname: null,
  discordRoles: [],
  reactions: ['✅'],
  member: null,
};

const rows = [taro, hanako];

test('matchesMemberTableFilter supports text, array, exact, and boolean filters', () => {
  assert.equal(matchesMemberTableFilter(rows[0].name, { operator: 'contains', value: '山田' }), true);
  assert.equal(matchesMemberTableFilter(taro.member?.displayGrade, { operator: 'equals', value: 'b2' }), true);
  assert.equal(matchesMemberTableFilter(rows[0].reactions, { operator: 'contains', value: '🍱' }), true);
  assert.equal(matchesMemberTableFilter(taro.member?.insurance, { operator: 'is', value: 'true' }), true);
  assert.equal(matchesMemberTableFilter(hanako.member?.insurance, { operator: 'is', value: 'true' }), false);
  assert.equal(matchesMemberTableFilter(null, { operator: 'contains', value: 'x' }), false);
});

test('buildReactionMembersCsv exports visible reaction members with personal fields', () => {
  const csv = buildReactionMembersCsv(rows);

  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.match(csv, /"名前","公開表示名","登録","学年","学籍番号","学生メール"/);
  assert.match(csv, /"山田 太郎","太郎","在籍","B2","S001"/);
  assert.match(csv, /"TypeScript","Robotics","Robot controller","Embedded developer","たろう","Member Developer"/);
  assert.match(csv, /"佐藤 ""花子""","花子","在籍","M1","S002"/);
  assert.match(csv, /"Peanuts","Design","UI","Website redesign","Designer"/);
});

test('未登録の人も CSV に並び、部員の情報の列は空になる', () => {
  const [, line] = buildReactionMembersCsv([unregistered]).split('\n');
  const empty = (count: number) => Array(count).fill('""').join(',');

  assert.equal(
    line,
    `"jiro","","未登録",${empty(11)},"","","jiro","323456789012345678","✅","",""`,
  );
});

test('buildReactionMembersCsv neutralizes spreadsheet formulas in user-controlled fields', () => {
  const dangerousRow: ReactionPersonRow = {
    ...taro,
    name: '=HYPERLINK("https://example.invalid","click")',
    discordNickname: '-2+3',
    member: { ...taro.member!, skills: ['  +SUM(1,1)'], bio: '\t@malicious' },
  };

  const csv = buildReactionMembersCsv([dangerousRow]);

  assert.match(csv, /"'=HYPERLINK\(""https:\/\/example\.invalid"",""click""\)"/);
  assert.match(csv, /"'  \+SUM\(1,1\)"/);
  assert.match(csv, /"'\t@malicious"/);
  assert.match(csv, /"'-2\+3"/);
  assert.doesNotMatch(csv, /(?:^|,)"\s*[=+\-@]/m);
});

test('TanStack sorting orders reaction member rows by configured table columns', () => {
  const table = createTable({
    data: rows,
    columns: [
      { id: 'displayGrade', accessorFn: person => person.member?.displayGrade },
      { accessorKey: 'name' },
    ],
    state: {
      sorting: [{ id: 'displayGrade', desc: true }],
    },
    onStateChange: () => {},
    renderFallbackValue: null,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  assert.deepEqual(
    table.getRowModel().rows.map(row => row.original.member?.displayGrade),
    ['M1', 'B2'],
  );
});
