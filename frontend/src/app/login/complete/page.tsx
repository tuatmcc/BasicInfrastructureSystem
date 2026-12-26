import { redirect } from 'next/navigation'
import { getServerClients } from '@/lib/server-clients'
import { getPostLoginPath } from './postLoginPath'

// Discord でのログインが終わると、community がここへ移動させる。
// 部員かどうかや権限は member が知っているので、member に聞いて次のページを決める。
const findNextPath = async () => {
  const { memberClient } = await getServerClients()
  try {
    const response = await memberClient.api.v0.member.me.permission.$get()
    if (!response.ok) return null
    return getPostLoginPath(await response.json())
  } catch (error) {
    console.error('ログイン後の移動先を決められませんでした:', error)
    return null
  }
}

export default async function LoginCompletePage() {
  const nextPath = await findNextPath()
  // redirect は例外を投げて移動するので、上の try の外で呼ぶ
  if (nextPath) redirect(nextPath)

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
      <div className="w-full max-w-md rounded-2xl border border-gray-100 bg-white p-8 text-center shadow-xl">
        <h1 className="text-xl font-bold text-gray-900">部員情報を確認できませんでした</h1>
        <p className="mt-2 text-sm text-gray-600">時間をおいて、もう一度お試しください。</p>
        <div className="mt-6 flex justify-center gap-3">
          {/* 毎回サーバーに確かめ直すため、Link ではなく普通のリンクを使う */}
          <a href="/login/complete" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white">もう一度確認する</a>
          <a href="/logout" className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-semibold text-gray-700">ログアウト</a>
        </div>
      </div>
    </div>
  )
}
