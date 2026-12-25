import { useEffect, useState, type MouseEvent } from 'react'
import { Layers, Maximize2, ExternalLink } from 'lucide-react'
import { isTauri } from '@/lib/db'
import { useReceiptStore } from '@/store/useReceiptStore'
import '@/styles/receipt.css'

export default function ReceiptStackApp() {
  const { receipts, initialize, repinToDesktop, scatterStackToDesktop } = useReceiptStore()
  const [expanded, setExpanded] = useState(true)

  useEffect(() => {
    document.body.classList.add('receipt-transparent-window')
    void initialize()
    return () => document.body.classList.remove('receipt-transparent-window')
  }, [initialize])

  const stacked = receipts.filter((r) => r.status === 'stacked')

  const startDrag = (e: MouseEvent) => {
    if (!isTauri) return
    if ((e.target as HTMLElement).closest('button')) return
    import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow().startDragging()).catch(() => {})
  }

  return (
    <div className="w-full h-screen flex flex-col justify-end p-3 bg-transparent">
      {expanded && stacked.length > 0 && (
        <div className="mb-2 max-h-72 overflow-y-auto rounded-2xl border border-border-subtle bg-card/95 backdrop-blur-md p-2.5 shadow-xl flex flex-col gap-1.5">
          <div className="flex items-center justify-between px-1 pb-1 border-b border-border-subtle">
            <span className="text-[11px] font-bold text-muted-foreground">已收拢 {stacked.length} 张小票</span>
            <button
              type="button"
              onClick={() => void scatterStackToDesktop()}
              className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-secondary hover:bg-accent cursor-pointer"
            >
              <Maximize2 className="w-3 h-3" /> 全部散开
            </button>
          </div>
          {stacked.map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-surface-subtle border border-border-subtle text-xs">
              <div className="min-w-0 flex-1">
                <div className="font-semibold truncate">{r.title || '无标题小票'}</div>
                <div className="text-[10.5px] text-muted-foreground">{r.kind === 'linked' ? '日历联动' : '自由小票'} · {r.noteDate}</div>
              </div>
              <button
                type="button"
                onClick={() => void repinToDesktop(r.id)}
                className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-primary text-primary-foreground text-[11px] font-semibold cursor-pointer"
              >
                <ExternalLink className="w-3 h-3" /> 抽出
              </button>
            </div>
          ))}
        </div>
      )}

      <div
        onMouseDown={startDrag}
        onClick={() => setExpanded((v) => !v)}
        className="relative rounded-2xl border border-border-subtle bg-card/95 backdrop-blur-md px-3.5 py-2.5 shadow-xl cursor-grab active:cursor-grabbing"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 font-bold text-xs">
            <Layers className="w-4 h-4 text-primary" />
            <span>小票叠 (Stack)</span>
          </div>
          <span className="px-2 py-0.5 rounded-full bg-primary text-primary-foreground text-[10px] font-bold">
            {stacked.length}
          </span>
        </div>
        <div className="text-[10.5px] text-muted-foreground mt-1">
          点击展开/收起 · 按住可拖动位置
        </div>
      </div>
    </div>
  )
}
