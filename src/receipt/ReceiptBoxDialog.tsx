import { useEffect, useMemo, useState } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Download, ExternalLink, Layers, Printer, Search, Trash2, X } from 'lucide-react'
import { checkinsApi, notesApi, receiptsApi, tasksApi } from '@/api'
import { Button } from '@/components/ui/button'
import { useToast } from '@/components/ui/toast'
import { useTheme } from '@/lib/theme'
import { checkinActiveOn } from '@/lib/utils'
import { projectIdsInScope } from '@/lib/projects'
import { useProjectStore } from '@/store/useProjectStore'
import { useReceiptStore } from '@/store/useReceiptStore'
import {
  RECEIPT_ARCHIVE_EFFECT_LABELS,
  RECEIPT_PAPER_PALETTE,
  RECEIPT_STYLE_LABELS,
  resolveReceiptAppearance,
  type ReceiptKind,
  type ReceiptNote,
  type ReceiptStatus,
} from '@/lib/receipts'
import { renderReceiptPngDataUrl } from '@/lib/receipt-png-export'

interface ReceiptBoxDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

const STATUS_LABELS: Record<ReceiptStatus, string> = {
  desktop: '桌面中',
  stacked: '小票叠',
  archived: '已归档',
}

export function ReceiptBoxDialog({ open, onOpenChange }: ReceiptBoxDialogProps) {
  const { skin } = useTheme()
  const { addToast } = useToast()
  const projects = useProjectStore((s) => s.projects)
  const selectedScope = useProjectStore((s) => s.selectedScope)
  const {
    receipts, prefs, initialize, repinToDesktop, gatherDesktopToStack, deleteReceipt,
  } = useReceiptStore()

  const [statusFilter, setStatusFilter] = useState<'all' | ReceiptStatus>('all')
  const [kindFilter, setKindFilter] = useState<'all' | ReceiptKind>('all')
  const [onlyCurrentScope, setOnlyCurrentScope] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [exportingId, setExportingId] = useState<number | null>(null)

  useEffect(() => {
    if (open) void initialize()
  }, [open, initialize])

  const scopeProjectIds = useMemo(() => projectIdsInScope(selectedScope, projects), [selectedScope, projects])

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    return receipts.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false
      if (kindFilter !== 'all' && r.kind !== kindFilter) return false
      if (onlyCurrentScope && scopeProjectIds && !scopeProjectIds.has(r.projectId)) return false
      if (!kw) return true
      const proj = projects.find((p) => p.id === r.projectId)?.name ?? ''
      const hay = [r.title, proj, r.noteDate, ...r.items.map((i) => i.text)].join(' ').toLowerCase()
      return hay.includes(kw)
    })
  }, [receipts, statusFilter, kindFilter, onlyCurrentScope, scopeProjectIds, keyword, projects])

  const handleExportPng = async (r: ReceiptNote) => {
    setExportingId(r.id)
    try {
      const app = resolveReceiptAppearance(skin, prefs, r)
      const projName = projects.find((p) => p.id === r.projectId)?.name ?? '默认项目'
      let lines: string[] = []
      let dailyNote: string | null = null
      if (r.kind === 'freeform') {
        lines = r.items.map((it) => `${it.done ? '[✓] ' : '[ ] '}${it.text}`)
      } else {
        const dates = [r.noteDate, ...r.linkedTasks.map((l) => l.occurrenceDate)].sort()
        const [tasks, note, defs, entries] = await Promise.all([
          tasksApi.list(dates[0], dates[dates.length - 1], { type: 'all' }),
          r.linkedMeta?.includeDailyNote ? notesApi.get(r.noteDate) : Promise.resolve(null),
          r.linkedMeta?.includeBooleanCheckins ? checkinsApi.listDefs() : Promise.resolve([]),
          r.linkedMeta?.includeBooleanCheckins ? checkinsApi.getEntries(r.noteDate, r.noteDate) : Promise.resolve([]),
        ])
        const map = new Map(tasks.map((t) => [`${t.id}:${t.dueDate}`, t]))
        for (const l of r.linkedTasks) {
          const t = map.get(`${l.taskId}:${l.occurrenceDate}`)
          if (!t) continue
          lines.push(`${t.isCompleted ? '[✓] ' : '[ ] '}${t.title}`)
          if (t.subtasks?.length) {
            for (const st of t.subtasks) {
              const d = Boolean(t.isCompleted || st.isCompleted)
              lines.push(`  ${d ? '[✓] ' : '[ ] '}${st.title}`)
            }
          }
        }
        if (r.linkedMeta?.includeBooleanCheckins) {
          const entryMap = new Map(entries.map((e) => [e.definitionId, e.value ?? '']))
          const activeDefs = defs.filter((d) => {
            if (!checkinActiveOn(d, r.noteDate)) return false
            const ids = r.linkedMeta?.checkinDefIds ?? []
            return ids.length === 0 || ids.includes(d.id)
          })
          for (const d of activeDefs) {
            const val = entryMap.get(d.id) ?? ''
            if (d.type === 'boolean') {
              lines.push(`${val === 'true' ? '[✓] ' : '[ ] '}打卡·${d.name}`)
            } else {
              const unit = d.type === 'numeric' && d.unit ? ` ${d.unit}` : ''
              lines.push(`${val ? '[✓] ' : '[ ] '}打卡·${d.name}${val ? `：${val}${unit}` : ''}`)
            }
          }
        }
        dailyNote = note?.content ?? null
      }
      const dataUrl = renderReceiptPngDataUrl({
        receipt: r,
        projectName: projName,
        paperColor: app.paperColor,
        stylePreset: app.stylePreset,
        lines,
        dailyNote,
      })
      const fileName = `小票_${r.noteDate}_${r.id}.png`
      const result = await receiptsApi.savePng(dataUrl, fileName)
      if (result.status === 'saved') {
        addToast({ title: 'PNG 长图已导出', description: result.path })
      }
    } catch (error) {
      addToast({ title: error instanceof Error ? error.message : '导出 PNG 失败', variant: 'destructive' })
    } finally {
      setExportingId(null)
    }
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px]" />
        <DialogPrimitive.Content className="fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 w-[min(980px,94vw)] max-h-[86vh] rounded-3xl border border-border-subtle bg-card text-card-foreground shadow-2xl flex flex-col overflow-hidden outline-none">
          <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-border-subtle bg-surface-subtle/80 shrink-0">
            <div>
              <DialogPrimitive.Title className="text-sm font-bold flex items-center gap-2">
                <span>🧾 小票箱 · 归档与桌面管理</span>
                <span className="text-[11px] font-medium text-muted-foreground">共 {receipts.length} 张</span>
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="text-[11px] text-muted-foreground mt-0.5">
                支持重贴回桌面、2× 高清 PNG 长图导出；删除小票绝不删除日历原任务
              </DialogPrimitive.Description>
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" className="h-8 text-xs rounded-xl" onClick={() => void gatherDesktopToStack()}>
                <Layers className="w-3.5 h-3.5 mr-1" /> 全部收进小票叠
              </Button>
              <Button size="sm" className="h-8 text-xs rounded-xl" onClick={() => { void receiptsApi.showPrinter({ mode: 'freeform' }) }}>
                <Printer className="w-3.5 h-3.5 mr-1" /> 打开打印机
              </Button>
              <DialogPrimitive.Close className="h-8 w-8 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent cursor-pointer">
                <X className="w-4 h-4" />
              </DialogPrimitive.Close>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 px-5 py-2.5 border-b border-border-subtle shrink-0">
            {(['all', 'archived', 'desktop', 'stacked'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${statusFilter === st ? 'bg-primary text-primary-foreground border-transparent' : 'border-border-subtle bg-surface-subtle text-muted-foreground hover:text-foreground'}`}
              >
                {st === 'all' ? '全部' : STATUS_LABELS[st]}
              </button>
            ))}
            <select
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value as 'all' | ReceiptKind)}
              className="control-inset h-7 px-2 rounded-lg border border-border-subtle text-xs outline-none"
            >
              <option value="all">全部类型</option>
              <option value="freeform">自由小票</option>
              <option value="linked">日历联动</option>
            </select>
            <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer ml-1">
              <input type="checkbox" checked={onlyCurrentScope} onChange={(e) => setOnlyCurrentScope(e.target.checked)} />
              仅看当前工作区
            </label>
            <div className="relative ml-auto min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索标题、条目或项目…"
                className="w-full h-7 pl-8 pr-2.5 rounded-lg border border-border-subtle bg-surface-subtle text-xs outline-none focus:border-primary"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 content-start">
            {filtered.map((r) => {
              const app = resolveReceiptAppearance(skin, prefs, r)
              const pal = RECEIPT_PAPER_PALETTE[app.paperColor] ?? RECEIPT_PAPER_PALETTE.white
              const projName = projects.find((p) => p.id === r.projectId)?.name ?? '默认项目'
              return (
                <div key={r.id} className="rounded-2xl border border-border-subtle overflow-hidden flex flex-col bg-surface-subtle shadow-sm">
                  <div className="p-3 flex-1 font-mono text-xs" style={{ background: pal.bg, color: pal.ink }}>
                    <div className="flex justify-between text-[10px] opacity-70 mb-1">
                      <span>{r.kind === 'linked' ? '日历联动' : '自由小票'} · {RECEIPT_STYLE_LABELS[app.stylePreset]}</span>
                      <span>{STATUS_LABELS[r.status]}</span>
                    </div>
                    <div className="font-bold text-[13px] mb-1 truncate">{r.title || '无标题小票'}</div>
                    <div className="text-[10.5px] opacity-65 mb-2">{projName} · {r.noteDate}</div>
                    {r.kind === 'freeform' ? (
                      <div className="flex flex-col gap-0.5 text-[11px]">
                        {r.items.slice(0, 4).map((it) => (
                          <div key={it.id} className={`truncate ${it.done ? 'line-through opacity-55' : ''}`}>
                            {it.done ? '☑' : '☐'} {it.text}
                          </div>
                        ))}
                        {r.items.length > 4 && <div className="opacity-60">… 共 {r.items.length} 条</div>}
                      </div>
                    ) : (
                      <div className="text-[11px] opacity-80">关联日历任务：{r.linkedTasks.length} 条</div>
                    )}
                    <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] opacity-70">
                      {r.archiveEffect && <span>归档特效：{RECEIPT_ARCHIVE_EFFECT_LABELS[r.archiveEffect]}</span>}
                      {r.syncedToCalendarAt && <span>· 已写入日历</span>}
                    </div>
                  </div>
                  <div className="px-2.5 py-2 border-t border-border-subtle bg-card flex items-center justify-end gap-1.5">
                    {r.status !== 'desktop' && (
                      <Button size="sm" className="h-7 px-2 text-[11px] rounded-lg" onClick={() => void repinToDesktop(r.id)}>
                        <ExternalLink className="w-3 h-3 mr-1" /> 贴回桌面
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-[11px] rounded-lg"
                      disabled={exportingId === r.id}
                      onClick={() => void handleExportPng(r)}
                    >
                      <Download className="w-3 h-3 mr-1" /> {exportingId === r.id ? '导出中…' : 'PNG'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-[11px] rounded-lg text-destructive hover:text-destructive"
                      onClick={() => {
                        void deleteReceipt(r.id)
                        addToast({ title: r.kind === 'linked' ? '已删除小票（日历原任务保留）' : '已彻底删除小票' })
                      }}
                    >
                      <Trash2 className="w-3 h-3" />
                    </Button>
                  </div>
                </div>
              )
            })}
            {filtered.length === 0 && (
              <div className="col-span-full py-16 text-center text-sm text-muted-foreground">
                暂无匹配的小票，点右上角「打开打印机」或按 <kbd className="px-1.5 py-0.5 rounded bg-surface-inset font-mono text-xs">Alt+R</kbd> 打印第一张热敏小票吧
              </div>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
