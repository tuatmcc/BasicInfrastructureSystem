// 証明書をもらえなかった。権限がない（403）のとは違うので、画面では別の文章を出す。
export class CertificateError extends Error {
  /**
   * @param status 発行する API の応答。届かなかったときは null
   * @param subject 確かめられなかったもの（「権限」など）
   */
  constructor(readonly status: number | null, subject: string) {
    super(status === 401
      ? 'ログイン状態を確認できません。再ログインしてください。'
      : `${subject}を確認できませんでした。時間をおいて、もう一度お試しください。`)
    this.name = 'CertificateError'
  }
}
