// 本物の migration を流したデータベースで確かめるテストの、共通の準備処理。
import { readdir, readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// ここで使うのは exec だけ。PGlite そのものの型を使うと、share が各ワークスペースの依存に縛られる。
type TestDatabase = { exec: (sql: string) => Promise<unknown> }

const migrationsDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '../../supabase/migrations')

// すべての migration を、本番と同じくファイル名の順に流す。
export const applyMigrations = async (client: TestDatabase) => {
  const files = (await readdir(migrationsDirectory)).filter((name) => name.endsWith('.sql')).sort()
  for (const file of files) {
    await client.exec(await readFile(join(migrationsDirectory, file), 'utf8'))
  }
}

// ログインしたことのない人が、ログインして入部を申請したところまで進める（申請中の部員ができる）。
export const applyAsNewUser = async (
  client: TestDatabase,
  { userId, memberId }: { userId: string; memberId: string },
) => {
  await client.exec(`
    insert into app_auth."user" (id, name, email, email_verified, created_at, updated_at)
    values ('${userId}', '${userId}', '${userId}@example.test', true, now(), now());
    insert into member.app_accounts (user_id) values ('${userId}');

    select set_config('app.current_user_id', '${userId}', false);
    insert into member.members (
      member_id, registered_name, grade_id, emergency_contact, student_id, student_email
    ) values (
      '${memberId}', '${userId}', 1, 'contact', upper('${userId}'), '${userId}@student.example'
    );
    update member.app_accounts set member_id = '${memberId}' where user_id = '${userId}';
  `)
}

// 最初の管理者を作る。承認には管理者が要るので、最初の 1 人だけは運用手順と同じく直接ロールを付ける
// （supabase/runbooks/promote_initial_admin.sql）。申請を済ませた人に使う。
export const promoteToAdmin = (client: TestDatabase, userId: string) =>
  client.exec(`
    select set_config('app.current_user_id', '', false);
    insert into member.member_roles (member_id, role_key, granted_by_user_id)
    select member_id, 'admin', 'operator:test' from member.app_accounts where user_id = '${userId}';
  `)

// 管理者が申請を承認する。基本ロール「部員」はデータベースが付ける。
export const approveMember = (client: TestDatabase, adminUserId: string, memberId: string) =>
  client.exec(`
    select set_config('app.current_user_id', '${adminUserId}', false);
    update member.members
    set member_status = 'active',
        reviewed_at = now(),
        reviewed_by_user_id = '${adminUserId}',
        application_version = application_version + 1
    where member_id = '${memberId}';
  `)
