import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react'
import { checkinsApi, notesApi, receiptsApi, tasksApi } from '@/api'
import { isTauri } from '@/lib/db'
import { useTheme } from '@/lib/theme'
import { checkinActiveOn } from '@/lib/utils'
import { IPC } from '@shared/ipc-channels'
import type { CheckinDefinition, CheckinEntry, Task } from '@shared/types'
import { useProjectStore } from '@/store/useProjectStore'
import { useReceiptStore } from '@/store/useReceiptStore'
import { receiptAudio } from '@/lib/receipt-audio'
import {
  findMissingLinkedTasks,
  RECEIPT_PAPER_PALETTE,
  RECEIPT_STYLE_ORDER,
  receiptCardOuterWidth,
  resolveReceiptAppearance,
  type ReceiptArchiveEffect,
  type ReceiptNote,
} from '@/lib/receipts'
import { ReceiptPaper } from './ReceiptPaper'
import { ReceiptArchiveStage } from './ReceiptArchiveStage'
import '@/styles/receipt.css'

export default function ReceiptCardApp({ receiptId }: { receiptId: number }) {
  const { skin } = useTheme()
  const projects = useProjectStore((s) => s.projects)
  const { prefs, initialize, updateReceipt, archiveReceipt, moveToStack, deleteReceipt, commitFreeformToCalendar } = useReceiptStore()

  const [receipt, setReceipt] = useState<ReceiptNote | null>(null)
  const [linkedTasks, setLinkedTasks] = useState<Task[]>([])
  const [missingTasks, setMissingTasks] = useState<Task[]>([])
  const [checkinDefs, setCheckinDefs] = useState<CheckinDefinition[]>([])
  const [entries, setEntries] = useState<CheckinEntry[]>([])
  const [dailyNote, setDailyNote] = useState('')
  const [archivingEffect, setArchivingEffect] = useState<ReceiptArchiveEffect | null>(null)
  const [stackingOut, setStackingOut] = useState(false)

  const wrapRef = useRef<HTMLDivElement>(null)
  const archivingRef = useRef(false)
  const stackingTimerRef = useRef<number | null>(null)
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs
  archivingRef.current = Boolean(archivingEffect || stackingOut)

  const hydrate = useCallback(async () => {
    if (archivingRef.current) return
    const rec = await receiptsApi.get(receiptId)
    if (!rec) {
      if (isTauri) void receiptsApi.closeCardWindow(receiptId)
      return
    }
    setReceipt(rec)
    if (rec.kind === 'linked') {
      const dates = new Set<string>([rec.noteDate, ...rec.linkedTasks.map((l) => l.occurrenceDate)])
      const sortedDates = [...dates].sort()
      const start = sortedDates[0]
      const end = sortedDates[sortedDates.length - 1]
      const [allRangeTasks, defs, dayEntries, note] = await Promise.all([
        tasksApi.list(start, end, { type: 'all' }),
        checkinsApi.listDefs(),
        checkinsApi.getEntries(rec.noteDate, rec.noteDate),
        notesApi.get(rec.noteDate),
      ])
      const taskMap = new Map(allRangeTasks.map((t) => [`${t.id}:${t.dueDate}`, t]))
      const resolved = rec.linkedTasks
        .map((l) => taskMap.get(`${l.taskId}:${l.occurrenceDate}`))
        .filter((t): t is Task => Boolean(t))
      const sameDayTasks = allRangeTasks.filter((t) => t.dueDate === rec.noteDate)
      setLinkedTasks(resolved)
      setMissingTasks(findMissingLinkedTasks(rec, sameDayTasks))
      setCheckinDefs(defs.filter((d) => checkinActiveOn(d, rec.noteDate)))
      setEntries(dayEntries)
      setDailyNote(note?.content ?? '')
    }
  }, [receiptId])

  useEffect(() => {
    document.body.classList.add('receipt-transparent-window')
    void initialize().then(() => hydrate())
    const unData = window.electronAPI.on(IPC.PUSH_WIDGET_DATA_REFRESH, () => { void hydrate() })
    const unRec = window.electronAPI.on(IPC.PUSH_RECEIPTS_CHANGED, () => { void hydrate() })
    const unToStack = window.electronAPI.on(IPC.PUSH_RECEIPT_CARD_TO_STACK, (targetId: unknown) => {
      if (Number(targetId) !== receiptId) return
      setStackingOut((prev) => {
        if (!prev) receiptAudio.stackSlideIn(prefsRef.current.soundEnabled)
        return true
      })
    })
    return () => {
      document.body.classList.remove('receipt-transparent-window')
      if (stackingTimerRef.current) window.clearTimeout(stackingTimerRef.current)
      unData()
      unRec()
      unToStack()
    }
  }, [initialize, hydrate, receiptId])

  // 自动跟随票面高度微调透明窗口尺寸，为归档物理动画预留透明缓冲防止裁边
  useEffect(() => {
    if (!isTauri || !wrapRef.current || !receipt) return
    const width = receiptCardOuterWidth(receipt.paperWidth ?? prefs.paperWidth) + 24
    const obs = new ResizeObserver(() => {
      if (archivingRef.current) return
      const h = Math.min(760, Math.max(250, Math.ceil((wrapRef.current?.scrollHeight ?? 320) + 74)))
      import('@tauri-apps/api/window').then(async ({ getCurrentWindow }) => {
        const { LogicalSize } = await import('@tauri-apps/api/dpi')
        await getCurrentWindow().setSize(new LogicalSize(width, h))
      }).catch(() => {})
    })
    obs.observe(wrapRef.current)
    return () => obs.disconnect()
  }, [receipt?.paperWidth, prefs.paperWidth, receipt?.id])

  // 拖动窗口后持久化桌面位置，重启自动恢复
  useEffect(() => {
    if (!isTauri) return
    let unMoved: (() => void) | undefined
    let timer: ReturnType<typeof setTimeout> | null = null
    let cancelled = false
    import('@tauri-apps/api/window').then(async ({ getCurrentWindow }) => {
      if (cancelled) return
      unMoved = await getCurrentWindow().onMoved(({ payload }) => {
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => {
          void receiptsApi.update(receiptId, { posX: payload.x, posY: payload.y })
        }, 260)
      })
    }).catch(() => {})
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
      unMoved?.()
    }
  }, [receiptId])

  if (!receipt) return null
  const app = resolveReceiptAppearance(skin, prefs, receipt)
  const paperPalette = RECEIPT_PAPER_PALETTE[app.paperColor] ?? RECEIPT_PAPER_PALETTE.white
  const projectName = projects.find((p) => p.id === receipt.projectId)?.name ?? '默认项目'

  const runArchiveWithEffect = () => {
    if (archivingEffect) return
    const eff = prefsRef.current.archiveEffect || 'crumple'
    setArchivingEffect(eff)
  }

  const handleDragMouseDown = (e: MouseEvent) => {
    if (!isTauri) return
    if ((e.target as HTMLElement).closest('button, input')) return
    import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow().startDragging()).catch(() => {})
  }

  const paperNode = (
    <ReceiptPaper
      receipt={receipt}
      projectName={projectName}
      stylePreset={app.stylePreset}
      paperColor={app.paperColor}
      tapeStyle={app.tapeStyle}
      paperWidth={app.paperWidth}
      fontFamily={app.fontFamily}
      fontSize={app.fontSize}
      linkedTasksData={linkedTasks}
      missingTasksCount={missingTasks.length}
      checkinDefs={checkinDefs}
      checkinEntries={entries}
      dailyNoteContent={dailyNote}
      onDragMouseDown={handleDragMouseDown}
      onCycleStyle={() => {
        const curIdx = RECEIPT_STYLE_ORDER.indexOf(app.stylePreset)
        const nextStyle = RECEIPT_STYLE_ORDER[(curIdx + 1) % RECEIPT_STYLE_ORDER.length]
        receiptAudio.tick(prefs.soundEnabled)
        void updateReceipt(receipt.id, { stylePreset: nextStyle }).then(() => hydrate())
      }}
      onTogglePin={() => {
        void updateReceipt(receipt.id, { alwaysOnTop: !receipt.alwaysOnTop }).then(() => hydrate())
      }}
      onMoveToStack={() => {
        if (stackingOut || archivingEffect) return
        setStackingOut(true)
        receiptAudio.stackSlideIn(prefsRef.current.soundEnabled)
        stackingTimerRef.current = window.setTimeout(() => {
          void moveToStack(receipt.id, { skipCardAnim: true })
        }, 300)
      }}
      onArchive={runArchiveWithEffect}
      onDelete={() => { void deleteReceipt(receipt.id) }}
      onSyncNewTasks={() => {
        if (!missingTasks.length) return
        const nextLinks = [
          ...receipt.linkedTasks,
          ...missingTasks.map((t, idx) => ({ taskId: t.id, occurrenceDate: t.dueDate, sortOrder: receipt.linkedTasks.length + idx })),
        ]
        receiptAudio.stepPulse(prefs.soundEnabled, 0)
        void updateReceipt(receipt.id, { linkedTasks: nextLinks }).then(() => hydrate())
      }}
      onToggleFreeformItem={(itemId) => {
        receiptAudio.tick(prefs.soundEnabled)
        const nextItems = receipt.items.map((it) => it.id === itemId ? { ...it, done: !it.done } : it)
        setReceipt({ ...receipt, items: nextItems })
        void updateReceipt(receipt.id, { items: nextItems })
      }}
      onEditFreeformItem={(itemId, text) => {
        const nextItems = receipt.items.map((it) => it.id === itemId ? { ...it, text } : it)
        setReceipt({ ...receipt, items: nextItems })
        void updateReceipt(receipt.id, { items: nextItems })
      }}
      onAddFreeformItem={(text) => {
        receiptAudio.tick(prefs.soundEnabled)
        const nextItems = [...receipt.items, { id: `it_${Date.now()}`, text, done: false, sortOrder: receipt.items.length }]
        setReceipt({ ...receipt, items: nextItems })
        void updateReceipt(receipt.id, { items: nextItems })
      }}
      onEditTitle={(title) => {
        setReceipt({ ...receipt, title })
        void updateReceipt(receipt.id, { title })
      }}
      onCommitFreeformToCalendar={async () => {
        await commitFreeformToCalendar(receipt.id)
        runArchiveWithEffect()
      }}
      onToggleLinkedTask={async (task) => {
        const nextDone = !task.isCompleted
        receiptAudio.tick(prefs.soundEnabled)
        if (task.isRecurring) {
          await tasksApi.updateOccurrence(task.id, task.dueDate, { isCompleted: nextDone, isFailed: nextDone ? false : undefined })
        } else {
          await tasksApi.update(task.id, { isCompleted: nextDone, isFailed: nextDone ? false : undefined })
        }
        await hydrate()
      }}
      onToggleLinkedSubtask={async (subtaskId, date, nextDone) => {
        receiptAudio.tick(prefs.soundEnabled)
        await tasksApi.toggleSubtask(subtaskId, date, nextDone)
        await hydrate()
      }}
      onUpdateLinkedCheckin={async (defId, date, value) => {
        receiptAudio.tick(prefs.soundEnabled)
        await checkinsApi.upsertEntry({ definitionId: defId, entryDate: date, value })
        await hydrate()
      }}
    />
  )

  return (
    <div className="w-full min-h-screen flex items-start justify-center pt-6 px-6 pb-10 bg-transparent">
      <div ref={wrapRef} className={`relative ${stackingOut ? 'rn-card-to-stack' : 'rn-card-appear'}`}>
        <ReceiptArchiveStage
          effect={archivingEffect}
          paperBg={paperPalette.bg}
          paperInk={paperPalette.ink}
          soundEnabled={prefs.soundEnabled}
          onComplete={() => {
            if (archivingEffect) void archiveReceipt(receipt.id, archivingEffect)
          }}
        >
          {paperNode}
        </ReceiptArchiveStage>
      </div>
    </div>
  )
}
