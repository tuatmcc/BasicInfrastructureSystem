import { cookies } from 'next/headers'
import { createCommunityClient, createMemberClient } from './client'

// サーバーで動くページから API を呼ぶときに使う。
// サーバーの fetch には Cookie が自動で付かないので、画面を開いた人の Cookie を引き継ぐ。
// Next.js は cookies() の例外を合図に使うので、try の外で呼ぶ。
export const getServerClients = async () => {
  const token = (await cookies()).get('app-authorization')?.value ?? ''
  const headers = { Cookie: `app-authorization=${token}` }
  const memberClient = createMemberClient(headers)
  return { memberClient, communityClient: createCommunityClient(memberClient, headers) }
}
