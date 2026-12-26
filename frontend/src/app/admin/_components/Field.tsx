// 見出しと値の 1 組。dl の中に並べる
export default function Field({ label, children, mono = false }: {
  label: string
  children: React.ReactNode
  mono?: boolean
}) {
  return (
    <div>
      <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">{label}</dt>
      <dd className={`mt-1 break-words text-sm text-slate-900 dark:text-zinc-100 ${mono ? 'font-mono text-xs' : ''}`}>{children || '—'}</dd>
    </div>
  )
}
