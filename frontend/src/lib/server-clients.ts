import { cookies } from 'next/headers'
import { createClients } from './client'

// サーバーで動くページから API を呼ぶときに使う。
// サーバーの fetch には Cookie が自動で付かないので、画面を開いた人の Cookie を引き継ぐ。
// 証明書を他の人のリクエストと混ぜないよう、リクエストのたびに作る。
// Next.js は cookies() の例外を合図に使うので、try の外で呼ぶ。
export const getServerClients = async () => {
  const token = (await cookies()).get('app-authorization')?.value ?? ''
  return createClients({ Cookie: `app-authorization=${token}` })
}
