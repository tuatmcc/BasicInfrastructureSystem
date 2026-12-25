import { DrizzleQueryError } from 'drizzle-orm/errors'

// データベースの決まり（制約）に反したエラーを、API が返す 409 の内容に変える。
//
// どの決まりに反したかは、制約の名前で見分ける。エラーメッセージの文面は、
// 言い回しを変えただけで見分けられなくなるので使わない。
// 新しい決まりを扱うときは、この表に 1 行足す。
const conflictsByConstraint: Record<string, { error: string; code: string }> = {
  members_student_id_unique: {
    error: 'Student ID is already registered',
    code: 'student_id_conflict',
  },
  members_student_email_unique: {
    error: 'Student email is already registered',
    code: 'student_email_conflict',
  },
  // check 制約ではなく、トリガー（app_private.keep_a_role_manager）が付ける名前
  member_roles_keep_a_role_manager: {
    error: 'At least one member must keep role.manage',
    code: 'last_role_manager',
  },
}

// PostgreSQL が「一意の決まりに反した（同じ値がすでにある）」ことを表すコード。
// 一覧：https://www.postgresql.org/docs/current/errcodes-appendix.html
const UNIQUE_VIOLATION = '23505'

export const conflictFromDatabase = (error: unknown) => {
  // Drizzle は、データベースのエラーを DrizzleQueryError で包んで投げる。元のエラーは cause に入っている。
  const original = error instanceof DrizzleQueryError ? error.cause : error
  const { code, constraint } = (original ?? {}) as { code?: string; constraint?: string }

  if (constraint && Object.hasOwn(conflictsByConstraint, constraint)) {
    return conflictsByConstraint[constraint]
  }
  // 表にない一意の決まりに反したときは、何と重なったかまでは伝えない
  if (code === UNIQUE_VIOLATION) {
    return { error: 'Application conflicts with an existing record', code: 'application_conflict' }
  }
  return null
}
