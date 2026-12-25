import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Download, ExternalLink, Layers, Printer, ReceiptText, Search, Trash2 } from 'lucide-react'
import { checkinsApi, notesApi, receiptsApi, tasksApi } from '@/api'
import { Button } from '@/components/ui/button'
import { useToast } from '@/components/ui/toast'
import { useTheme } from '@/lib/theme'
import { checkinActiveOn } from '@/lib/utils'
import { projectIdsInScope } from '@/lib/projects'
import { useProjectStore } from '@/store/useProjectStore'
import { useReceiptStore } from '@/store/useReceiptStore'
import { IPC } from '@shared/ipc-channels'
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
import '@/styles/receipt.css'

const STATUS_LABELS: Record<ReceiptStatus, string> = {
  desktop: '桌面中',
  stacked: '小票叠',
  archived: '已归档',
}

export function ReceiptWallPage() {
  const { skin } = useTheme()
  const { addToast } = useToast()
  const projects = useProjectStore((s) => s.projects)
  const selectedScope = useProjectStore((s) => s.selectedScope)
  const {
    receipts, prefs, initialize, refresh, repinToDesktop, moveToStack, gatherDesktopToStack, deleteReceipt,
  } = useReceiptStore()

  const [statusFilter, setStatusFilter] = useState<'all' | ReceiptStatus>('all')
  const [kindFilter, setKindFilter] = useState<'all' | ReceiptKind>('all')
  const [onlyCurrentScope, setOnlyCurrentScope] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [exportingId, setExportingId] = useState<number | null>(null)

  useEffect(() => {
    void initialize()
    const unRec = window.electronAPI.on(IPC.PUSH_RECEIPTS_CHANGED, () => {
      void refresh()
    })
    return () => { unRec() }
  }, [initialize, refresh])

  const scopeProjectIds = useMemo(() => projectIdsInScope(selectedScope, projects), [selectedScope, projects])

  const counts = useMemo(() => {
    let desktop = 0
    let stacked = 0
    let archived = 0
    for (const r of receipts) {
      if (r.status === 'desktop') desktop += 1
      else if (r.status === 'stacked') stacked += 1
      else archived += 1
    }
    return { all: receipts.length, desktop, stacked, archived }
  }, [receipts])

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
    <div className="flex-1 flex flex-col overflow-hidden bg-background">
      {/* 顶部标题与全局动作栏 */}
      <div className="px-6 py-4 border-b border-border-subtle bg-card/70 backdrop-blur-md shrink-0 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 rounded-2xl bg-surface-subtle border border-border-subtle flex items-center justify-center shrink-0">
            <ReceiptText className="h-4.5 w-4.5 text-primary" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-base font-bold tracking-tight text-foreground">小票墙</h1>
              <span className="text-xs px-2 py-0.5 rounded-full bg-surface-subtle border border-border-subtle text-muted-foreground font-medium">
                共 {counts.all} 张 · 桌面 {counts.desktop} · 小票叠 {counts.stacked} · 归档 {counts.archived}
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              集中浏览全部桌面便签与历史归档，支持一键贴回桌面、收进小票叠与 2× 高清 PNG 长图导出；删除小票不影响日历原任务
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {counts.desktop > 0 && (
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs rounded-xl"
              onClick={() => void gatherDesktopToStack()}
            >
              <Layers className="w-3.5 h-3.5 mr-1.5" /> 桌面全部收叠 ({counts.desktop})
            </Button>
          )}
          <Button
            size="sm"
            className="h-8 text-xs rounded-xl"
            onClick={() => void receiptsApi.showPrinter({ mode: 'freeform' })}
          >
            <Printer className="w-3.5 h-3.5 mr-1.5" /> 打开热敏打印机
          </Button>
        </div>
      </div>

      {/* 筛选工具条 */}
      <div className="px-6 py-3 border-b border-border-subtle bg-surface-subtle/40 shrink-0 flex flex-wrap items-center gap-2">
        {(['all', 'desktop', 'stacked', 'archived'] as const).map((st) => {
          const active = statusFilter === st
          const count = st === 'all' ? counts.all : counts[st]
          return (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${
                active
                  ? 'bg-primary text-primary-foreground border-transparent shadow-xs'
                  : 'border-border-subtle bg-card text-muted-foreground hover:text-foreground'
              }`}
            >
              {st === 'all' ? '全部' : STATUS_LABELS[st]}
              <span className="ml-1 opacity-75 font-mono">{count}</span>
            </button>
          )
        })}

        <select
          value={kindFilter}
          onChange={(e) => setKindFilter(e.target.value as 'all' | ReceiptKind)}
          className="control-inset h-8 px-2.5 rounded-xl border border-border-subtle text-xs outline-none"
        >
          <option value="all">全部类型</option>
          <option value="freeform">自由小票</option>
          <option value="linked">日历联动</option>
        </select>

        <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer ml-1 select-none">
          <input type="checkbox" checked={onlyCurrentScope} onChange={(e) => setOnlyCurrentScope(e.target.checked)} />
          仅看当前工作区
        </label>

        <div className="relative ml-auto min-w-[210px]">
          <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索标题、条目或项目…"
            className="w-full h-8 pl-8.5 pr-3 rounded-xl border border-border-subtle bg-card text-xs text-foreground outline-none focus:border-primary"
          />
        </div>
      </div>

      {/* 小票画廊网格 */}
      <div className="flex-1 overflow-y-auto px-6 py-5">
        {filtered.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5 content-start max-w-[1440px] mx-auto">
            {filtered.map((r) => {
              const app = resolveReceiptAppearance(skin, prefs, r)
              const pal = RECEIPT_PAPER_PALETTE[app.paperColor] ?? RECEIPT_PAPER_PALETTE.white
              const projName = projects.find((p) => p.id === r.projectId)?.name ?? '默认项目'
              return (
                <div
                  key={r.id}
                  className="rounded-2xl border border-border-subtle overflow-hidden flex flex-col bg-card shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md"
                >
                  <div
                    className="relative p-4 pb-5 flex-1 font-mono text-xs rn-stack-serrated"
                    style={{ '--rn-mini-bg': pal.bg, background: pal.bg, color: pal.ink } as CSSProperties}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px] opacity-70 mb-2">
                      <span className="truncate">
                        {r.kind === 'linked' ? '日历联动' : '自由小票'} · {RECEIPT_STYLE_LABELS[app.stylePreset]}
                      </span>
                      <span className="shrink-0 px-1.5 py-0.5 rounded-md border border-current/20 font-semibold">
                        {STATUS_LABELS[r.status]}
                      </span>
                    </div>
                    <div className="font-bold text-[14px] leading-snug mb-1 truncate">
                      {r.title || '无标题小票'}
                    </div>
                    <div className="text-[10.5px] opacity-65 pb-2 mb-2.5 border-b border-dashed border-current/20">
                      {projName} · {r.noteDate}
                    </div>
                    {r.kind === 'freeform' ? (
                      <div className="flex flex-col gap-1 text-[11.5px] leading-relaxed">
                        {r.items.slice(0, 5).map((it) => (
                          <div key={it.id} className={`truncate ${it.done ? 'line-through opacity-55' : ''}`}>
                            {it.done ? '☑' : '☐'} {it.text}
                          </div>
                        ))}
                        {r.items.length > 5 && <div className="opacity-60 text-[10.5px]">… 共 {r.items.length} 条</div>}
                      </div>
                    ) : (
                      <div className="space-y-1 text-[11.5px] opacity-85">
                        <div>关联日历任务：{r.linkedTasks.length} 条</div>
                        {r.linkedMeta?.includeBooleanCheckins && (
                          <div className="text-[10.5px] opacity-75">包含当日四类每日打卡同步</div>
                        )}
                      </div>
                    )}
                    {(r.archiveEffect || r.syncedToCalendarAt) && (
                      <div className="mt-3 pt-2 border-t border-dashed border-current/15 flex flex-wrap gap-1.5 text-[10px] opacity-70">
                        {r.archiveEffect && <span>归档特效：{RECEIPT_ARCHIVE_EFFECT_LABELS[r.archiveEffect]}</span>}
                        {r.syncedToCalendarAt && <span>· 已写入日历</span>}
                      </div>
                    )}
                  </div>

                  <div className="px-3 py-2.5 pt-3.5 border-t border-border-subtle bg-card flex items-center justify-end gap-1.5">
                    {r.status === 'desktop' ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-[11px] rounded-lg"
                        onClick={() => void moveToStack(r.id)}
                      >
                        <Layers className="w-3 h-3 mr-1" /> 收进小票叠
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        className="h-7 px-2.5 text-[11px] rounded-lg"
                        onClick={() => void repinToDesktop(r.id)}
                      >
                        <ExternalLink className="w-3 h-3 mr-1" /> 贴回桌面
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-[11px] rounded-lg"
                      disabled={exportingId === r.id}
                      onClick={() => void handleExportPng(r)}
                    >
                      <Download className="w-3 h-3 mr-1" /> {exportingId === r.id ? '导出中…' : 'PNG'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-[11px] rounded-lg text-destructive hover:text-destructive"
                      title={r.kind === 'linked' ? '删除小票（保留日历原任务）' : '彻底删除小票'}
                      onClick={() => {
                        void deleteReceipt(r.id)
                        addToast({ title: r.kind === 'linked' ? '已删除小票（日历原任务保留）' : '已彻底删除小票' })
                      }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <div className="h-full min-h-[300px] flex flex-col items-center justify-center text-center gap-3 text-muted-foreground">
            <div className="h-12 w-12 rounded-2xl bg-surface-subtle border border-border-subtle flex items-center justify-center">
              <ReceiptText className="h-6 w-6 opacity-60" />
            </div>
            <div className="text-sm font-medium text-foreground">暂无匹配的小票</div>
            <p className="text-xs max-w-sm">
              点击右上角「打开热敏打印机」或随时按 <kbd className="px-1.5 py-0.5 rounded bg-surface-inset font-mono text-xs">Alt+R</kbd> 打印你的第一张热敏小票
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
