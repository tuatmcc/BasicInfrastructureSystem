import type { ReactionPersonRow } from './detailUtils';

// 在籍中の部員か、それ以外（申請中・却下・退部・未申請）かの表示。画面と CSV で同じ言葉を使う
export const registrationLabel = (isRegistered: boolean) => isRegistered ? '在籍' : '未登録';

export type MemberTableFilterOperator = 'contains' | 'equals' | 'is';

export type MemberTableFilterValue = {
  operator: MemberTableFilterOperator;
  value: string;
};

export const matchesMemberTableFilter = (
  rowValue: unknown,
  filterValue: MemberTableFilterValue,
) => {
  const { operator, value } = filterValue;

  if (rowValue === undefined || rowValue === null) return false;

  if (operator === 'contains') {
    if (Array.isArray(rowValue)) {
      return rowValue.some(item => String(item).toLowerCase().includes(value.toLowerCase()));
    }
    return String(rowValue).toLowerCase().includes(value.toLowerCase());
  }

  if (operator === 'equals') {
    return String(rowValue).toLowerCase() === value.toLowerCase();
  }

  if (operator === 'is') {
    const targetBool = value === 'true';
    return Boolean(rowValue) === targetBool;
  }

  return true;
};

const CSV_FORMULA_PREFIX = /^\s*[=+\-@]/u;
const CSV_CONTROL_PREFIX = /^[\t\r\n]/u;

const csvEscape = (value: unknown) => {
  const raw = String(value ?? '');
  // Spreadsheet applications may execute user-controlled cells as formulas,
  // even when the CSV field is quoted. Prefix formula-like values with an
  // apostrophe before applying normal RFC 4180 quote escaping.
  const safe = CSV_FORMULA_PREFIX.test(raw) || CSV_CONTROL_PREFIX.test(raw)
    ? `'${raw}`
    : raw;

  return `"${safe.replace(/"/g, '""')}"`;
};

export const buildReactionMembersCsv = (rows: ReactionPersonRow[]) => {
  const headers = [
    '名前',
    '公開表示名',
    '登録',
    '学年',
    '学籍番号',
    '学生メール',
    '緊急連絡先',
    '保険加入',
    'アレルギー',
    'アレルギー詳細',
    'スキル',
    '興味',
    '現在の活動',
    '自己紹介',
    'Discordニックネーム',
    'Discordロール',
    'Discordユーザー名',
    'DiscordユーザーID',
    'リアクション',
    'メンバーID',
    'ユーザーID',
  ];

  const csvRows = [headers.map(csvEscape).join(',')];
  rows.forEach((row) => {
    // 未登録の人は member が null なので、部員の情報の列はすべて空になる
    const { member } = row;
    csvRows.push([
      row.name,
      member?.displayName,
      registrationLabel(member !== null),
      member?.displayGrade,
      member?.studentId,
      member?.studentEmail,
      member?.emergencyContact,
      member && (member.insurance ? '加入' : '未加入'),
      member && (member.someAllergy ? 'あり' : 'なし'),
      member?.allergyDetails,
      member?.skills.join(' '),
      member?.interests.join(' '),
      member?.currentActivities,
      member?.bio,
      row.discordNickname,
      row.discordRoles.join(' '),
      row.discordGlobalName || row.discordUsername,
      row.discordUserId,
      row.reactions.join(' '),
      member?.memberId,
      member?.userId,
    ].map(csvEscape).join(','));
  });

  return `\ufeff${csvRows.join('\n')}`;
};
