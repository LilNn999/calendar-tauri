import { useEffect, useRef, useState, useCallback, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react'
import { addDays, subDays } from 'date-fns'
import { Palette, Pin, Volume2, VolumeX, X } from 'lucide-react'
import { checkinsApi, notesApi, receiptsApi, tasksApi } from '@/api'
import { isTauri } from '@/lib/db'
import { useTheme } from '@/lib/theme'
import { checkinActiveOn, toDateString } from '@/lib/utils'
import { IPC } from '@shared/ipc-channels'
import type { CheckinDefinition, CheckinEntry, Task } from '@shared/types'
import { useProjectStore } from '@/store/useProjectStore'
import { useReceiptStore } from '@/store/useReceiptStore'
import { defaultTaskProjectId } from '@/components/projects/TaskProjectField'
import { DateTimeInput } from '@/components/DateTimeInput'
import { receiptAudio, stepSpring, type SpringVal } from '@/lib/receipt-audio'
import {
  RECEIPT_HOUSING_PALETTE,
  RECEIPT_PAPER_PALETTE,
  RECEIPT_STYLE_LABELS,
  RECEIPT_TAPE_LABELS,
  resolveReceiptAppearance,
  type CreateReceiptPayload,
  type ReceiptFontFamily,
  type ReceiptHousingColor,
  type ReceiptKind,
  type ReceiptListStyle,
  type ReceiptNote,
  type ReceiptPaperColor,
  type ReceiptPaperWidth,
  type ReceiptPrinterPresetPayload,
  type ReceiptStylePreset,
  type ReceiptTapeStyle,
} from '@/lib/receipts'
import { ReceiptPaper } from './ReceiptPaper'
import '@/styles/receipt.css'

interface PendingPrint {
  payload: CreateReceiptPayload
  previewNote: ReceiptNote
  linkedTasksData: Task[]
  checkins: CheckinDefinition[]
  entries: CheckinEntry[]
  dailyNote: string
}

export default function ReceiptPrinterApp() {
  const { skin } = useTheme()
  const projects = useProjectStore((s) => s.projects)
  const selectedScope = useProjectStore((s) => s.selectedScope)
  const { prefs, initialize, savePrefs, createAndOpenReceipt } = useReceiptStore()

  const [mode, setMode] = useState<ReceiptKind>('freeform')
  const [ffDate, setFfDate] = useState(() => toDateString(new Date()))
  const [ffProjectId, setFfProjectId] = useState<number>(() => defaultTaskProjectId())
  const [ffTitle, setFfTitle] = useState('')
  const [ffListStyle, setFfListStyle] = useState<ReceiptListStyle>('checklist')
  const [ffBody, setFfBody] = useState('')

  const [lkSource, setLkSource] = useState<'today' | 'date' | 'scope' | 'singleTask'>('today')
  const [lkDate, setLkDate] = useState(() => toDateString(new Date()))
  const [lkTasks, setLkTasks] = useState<Task[]>([])
  const [lkSelectedIds, setLkSelectedIds] = useState<number[]>([])
  const [lkSingleTaskId, setLkSingleTaskId] = useState<number | null>(null)
  const [lkIncCheckins, setLkIncCheckins] = useState(false)
  const [lkIncNote, setLkIncNote] = useState(false)
  const [dayCheckinDefs, setDayCheckinDefs] = useState<CheckinDefinition[]>([])
  const [dayEntries, setDayEntries] = useState<CheckinEntry[]>([])
  const [dayNote, setDayNote] = useState('')

  const [phase, setPhase] = useState<'idle' | 'feeding' | 'ready' | 'sweeping'>('idle')
  const [pending, setPending] = useState<PendingPrint | null>(null)

  const bodyBoxRef = useRef<HTMLDivElement>(null)
  const feedRef = useRef<HTMLDivElement>(null)
  const cutterRef = useRef<HTMLDivElement>(null)
  const knobRef = useRef<HTMLDivElement>(null)
  const fillRef = useRef<HTMLDivElement>(null)
  const seamRef = useRef<HTMLDivElement>(null)
  const sheenRef = useRef<HTMLDivElement>(null)
  const pendingRef = useRef<PendingPrint | null>(null)
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs
  pendingRef.current = pending

  const animRef = useRef({
    phase: 'idle' as 'idle' | 'feeding' | 'ready' | 'sweeping',
    rafId: 0,
    lastTs: 0,
    targetCut: 0,
    targetPullY: 0,
    targetPullX: 0,
    blade: { val: 0, vel: 0 } as SpringVal,
    angle: { val: 0, vel: 0 } as SpringVal,
    sag: { val: 0, vel: 0 } as SpringVal,
    curl: { val: 0, vel: 0 } as SpringVal,
    sweepStartTs: 0,
    sweepFrom: 0,
    sweepDur: 340,
    lastGrainP: 0,
  })

  useEffect(() => {
    document.body.classList.add('receipt-transparent-window')
    void initialize()
    return () => document.body.classList.remove('receipt-transparent-window')
  }, [initialize])

  const loadLinkedData = useCallback(async (targetDate: string, src: 'today' | 'date' | 'scope' | 'singleTask', preferredTaskId?: number) => {
    const scope = useProjectStore.getState().selectedScope
    const now = new Date()
    const scopeStart = toDateString(subDays(now, 30))
    const scopeEnd = toDateString(addDays(now, 30))
    const [tasks, defs, entries, note] = await Promise.all([
      src === 'scope'
        ? tasksApi.list(scopeStart, scopeEnd, scope)
        : tasksApi.list(targetDate, targetDate, scope),
      checkinsApi.listDefs(),
      checkinsApi.getEntries(targetDate, targetDate),
      notesApi.get(targetDate),
    ])
    let filtered = tasks
    if (src === 'scope') {
      // 按任务 id 去重，避免循环任务展开多天刷屏
      const seen = new Set<number>()
      filtered = tasks.filter((t) => {
        if (t.isCompleted || t.isFailed || seen.has(t.id)) return false
        seen.add(t.id)
        return true
      }).slice(0, 20)
    }
    setLkTasks(filtered)
    setLkSelectedIds(filtered.filter((t) => !t.isCompleted).map((t) => t.id))
    setLkSingleTaskId(preferredTaskId ?? filtered[0]?.id ?? null)
    // 与前端「每日打卡」保持一致，支持全部生效打卡（开关/数值/文字/时间）
    setDayCheckinDefs(defs.filter((d) => checkinActiveOn(d, targetDate)))
    setDayEntries(entries)
    setDayNote(note?.content ?? '')
  }, [])

  const applyPreset = useCallback((raw: unknown) => {
    try {
      const p: ReceiptPrinterPresetPayload | null = typeof raw === 'string' ? JSON.parse(raw) : (raw as ReceiptPrinterPresetPayload | null)
      if (!p) return
      if (p.mode) setMode(p.mode)
      const nextSrc = p.sourceType ?? 'today'
      setLkSource(nextSrc)
      const nextDate = p.date ?? toDateString(new Date())
      setLkDate(nextDate)
      setFfDate(nextDate)
      setFfProjectId(defaultTaskProjectId())
      void loadLinkedData(nextDate, nextSrc, p.taskId)
    } catch {
      /* 忽略无效预设 */
    }
  }, [loadLinkedData])

  useEffect(() => {
    const target = lkSource === 'today' ? toDateString(new Date()) : lkDate
    void loadLinkedData(target, lkSource)
  }, [lkSource, lkDate, selectedScope, loadLinkedData])

  useEffect(() => {
    void receiptsApi.takePrinterPreset().then((raw) => {
      if (raw) applyPreset(raw)
    }).catch(() => {})
  }, [applyPreset])

  useEffect(() => {
    const unPreset = window.electronAPI.on(IPC.PUSH_RECEIPT_PRINTER_PRESET, (raw: unknown) => {
      applyPreset(raw)
    })
    const unData = window.electronAPI.on(IPC.PUSH_WIDGET_DATA_REFRESH, () => {
      const target = lkSource === 'today' ? toDateString(new Date()) : lkDate
      void loadLinkedData(target, lkSource)
    })
    return () => { unPreset(); unData() }
  }, [lkSource, lkDate, loadLinkedData, applyPreset])

  // 动态贴合透明窗口高度：空闲时仅包住机身，防止透明区遮挡主窗点击；出纸时自动展开
  useEffect(() => {
    if (!isTauri) return
    const syncWindowSize = () => {
      const bodyH = Math.ceil(bodyBoxRef.current?.offsetHeight ?? 420)
      const paperH = pending ? Math.max(260, Math.ceil(feedRef.current?.scrollHeight ?? 320) + 46) : 0
      const maxAvail = Math.max(540, Math.min(820, (window.screen?.availHeight ?? 900) - 48))
      const targetH = pending
        ? Math.min(maxAvail, Math.max(bodyH + 280, bodyH + paperH + 24))
        : Math.min(540, Math.max(390, bodyH + 26))
      import('@tauri-apps/api/window').then(async ({ getCurrentWindow }) => {
        const { LogicalSize } = await import('@tauri-apps/api/dpi')
        await getCurrentWindow().setSize(new LogicalSize(376, targetH))
      }).catch(() => {})
    }
    syncWindowSize()
    const obs = new ResizeObserver(syncWindowSize)
    if (bodyBoxRef.current) obs.observe(bodyBoxRef.current)
    if (feedRef.current) obs.observe(feedRef.current)
    return () => obs.disconnect()
  }, [pending, mode, phase])

  // Esc 快捷隐藏打印机（打印过程中不打断）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && animRef.current.phase !== 'feeding' && animRef.current.phase !== 'sweeping') {
        e.preventDefault()
        void receiptsApi.hidePrinter()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const appearance = resolveReceiptAppearance(skin, prefs)
  const housing = RECEIPT_HOUSING_PALETTE[appearance.housingColor] ?? RECEIPT_HOUSING_PALETTE.silver
  const paperPalette = RECEIPT_PAPER_PALETTE[appearance.paperColor] ?? RECEIPT_PAPER_PALETTE.white

  const resetChute = useCallback(() => {
    const a = animRef.current
    if (a.rafId) { cancelAnimationFrame(a.rafId); a.rafId = 0 }
    a.phase = 'idle'
    a.targetCut = 0; a.targetPullY = 0; a.targetPullX = 0
    a.blade = { val: 0, vel: 0 }; a.angle = { val: 0, vel: 0 }
    a.sag = { val: 0, vel: 0 }; a.curl = { val: 0, vel: 0 }
    a.lastGrainP = 0
    if (knobRef.current) knobRef.current.style.transform = 'translate3d(0,0,0)'
    if (fillRef.current) fillRef.current.style.width = '0%'
    if (feedRef.current) { feedRef.current.style.transform = ''; feedRef.current.style.filter = '' }
    setPhase('idle')
    setPending(null)
  }, [])

  const finishTear = useCallback(async () => {
    const cur = pendingRef.current
    if (!cur) return
    receiptAudio.tear(prefsRef.current.soundEnabled)
    resetChute()
    if (cur.payload.kind === 'freeform') {
      setFfTitle('')
      setFfBody('')
    }
    await createAndOpenReceipt(cur.payload)
    if (!prefsRef.current.printerPinnedToDesktop && isTauri) {
      window.setTimeout(() => {
        if (!pendingRef.current && !prefsRef.current.printerPinnedToDesktop) {
          void receiptsApi.hidePrinter()
        }
      }, 220)
    }
  }, [createAndOpenReceipt, resetChute])

  const startPhysicsLoop = useCallback(() => {
    const a = animRef.current
    if (a.rafId) return
    a.lastTs = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(Math.max((now - a.lastTs) / 1000, 0.004), 0.032)
      a.lastTs = now

      if (a.phase === 'sweeping') {
        const u = Math.min((now - a.sweepStartTs) / a.sweepDur, 1)
        const eased = u * (0.28 + 0.72 * u)
        a.targetCut = Math.min(1, a.sweepFrom + (1 - a.sweepFrom) * eased)
        a.targetPullY = 0
        a.targetPullX = 0
      }

      const prevB = a.blade.val
      stepSpring(a.blade, a.targetCut, 320, 29, dt)
      const p = Math.min(Math.max(a.blade.val, 0), 1)
      if (p - a.lastGrainP > 0.022) {
        receiptAudio.tearGrain(prefsRef.current.soundEnabled, Math.min(Math.abs(p - prevB) / dt * 0.55, 2), p)
        a.lastGrainP = p
      }

      const tAngle = -(p * 10.5 + a.targetPullY * 0.075 - a.targetPullX * 0.11)
      const tSag = p * 14 + a.targetPullY * 0.34
      const tCurl = p * 6.2 + a.targetPullY * 0.045
      stepSpring(a.angle, tAngle, 118, 10.5, dt)
      stepSpring(a.sag, tSag, 142, 12.8, dt)
      stepSpring(a.curl, tCurl, 150, 14, dt)

      const travel = Math.max((cutterRef.current?.clientWidth ?? 300) - 40, 120)
      if (knobRef.current) knobRef.current.style.transform = `translate3d(${(p * travel).toFixed(2)}px, 0, 0)`
      if (fillRef.current) fillRef.current.style.width = `${(p * 100).toFixed(1)}%`
      if (seamRef.current) {
        seamRef.current.style.width = `${(p * 100).toFixed(1)}%`
        seamRef.current.style.opacity = p > 0.01 ? String(Math.min(1, p * 4)) : '0'
      }
      if (sheenRef.current) {
        sheenRef.current.style.opacity = String(Math.min(0.65, Math.abs(a.curl.val) * 0.065))
      }
      if (feedRef.current) {
        const shiftX = -p * 5 + a.targetPullX * 0.14
        feedRef.current.style.transform =
          `perspective(880px) translate3d(${shiftX.toFixed(2)}px, ${a.sag.val.toFixed(2)}px, 0) ` +
          `rotateZ(${a.angle.val.toFixed(2)}deg) rotateX(${a.curl.val.toFixed(2)}deg) rotateY(${(p * 6.5).toFixed(2)}deg)`
      }

      if (a.phase === 'sweeping' && p >= 0.975) {
        a.rafId = 0
        void finishTear()
        return
      }

      const settled = a.phase === 'ready'
        && Math.abs(a.blade.val - a.targetCut) < 0.001
        && Math.abs(a.blade.vel) < 0.005
        && Math.abs(a.angle.val - tAngle) < 0.04
        && Math.abs(a.angle.vel) < 0.08
        && Math.abs(a.sag.val - tSag) < 0.05
      if (settled) {
        a.rafId = 0
      } else {
        a.rafId = requestAnimationFrame(tick)
      }
    }
    a.rafId = requestAnimationFrame(tick)
  }, [finishTear])

  const triggerAutoSweep = useCallback((fromP = 0, durationMs = 340) => {
    const a = animRef.current
    if (!pendingRef.current || a.phase === 'sweeping' || a.phase === 'feeding') return
    a.phase = 'sweeping'
    a.sweepFrom = Math.max(fromP, a.blade.val)
    a.sweepDur = Math.max(95, durationMs)
    a.sweepStartTs = performance.now()
    setPhase('sweeping')
    startPhysicsLoop()
  }, [startPhysicsLoop])

  const handlePrint = () => {
    if (animRef.current.phase === 'feeding' || animRef.current.phase === 'sweeping') return
    const now = new Date().toISOString()
    let payload: CreateReceiptPayload
    let linkedData: Task[] = []
    if (mode === 'freeform') {
      const lines = ffBody.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
      if (!lines.length) return
      payload = {
        kind: 'freeform',
        projectId: ffProjectId || defaultTaskProjectId(),
        noteDate: ffDate || toDateString(new Date()),
        title: ffTitle.trim(),
        listStyle: ffListStyle,
        items: lines.map((text, idx) => ({ id: `it_${Date.now()}_${idx}`, text, done: false, sortOrder: idx })),
        stylePreset: prefs.followSkin ? null : appearance.stylePreset,
        paperColor: prefs.followSkin ? null : appearance.paperColor,
        tapeStyle: prefs.followSkin ? null : appearance.tapeStyle,
        paperWidth: appearance.paperWidth,
        fontFamily: appearance.fontFamily,
        fontSize: appearance.fontSize,
        showTimestamp: prefs.showTimestamp,
        showBarcode: prefs.showBarcode,
      }
    } else {
      const ids = lkSource === 'singleTask'
        ? (lkSingleTaskId ? [lkSingleTaskId] : [])
        : lkSelectedIds
      linkedData = ids.map((id) => lkTasks.find((t) => t.id === id)).filter((t): t is Task => Boolean(t))
      if (!linkedData.length) return
      const targetDate = lkSource === 'today' ? toDateString(new Date()) : lkDate
      payload = {
        kind: 'linked',
        projectId: linkedData[0].projectId || defaultTaskProjectId(),
        noteDate: targetDate,
        title: lkSource === 'singleTask' ? linkedData[0].title : (lkSource === 'scope' ? '工作区行动小票' : '今日行动小票'),
        linkedMeta: {
          sourceType: lkSource,
          includeBooleanCheckins: lkIncCheckins,
          checkinDefIds: lkIncCheckins ? dayCheckinDefs.map((d) => d.id) : [],
          includeDailyNote: lkIncNote,
        },
        linkedTasks: linkedData.map((t, idx) => ({ taskId: t.id, occurrenceDate: t.dueDate, sortOrder: idx })),
        stylePreset: prefs.followSkin ? null : appearance.stylePreset,
        paperColor: prefs.followSkin ? null : appearance.paperColor,
        tapeStyle: prefs.followSkin ? null : appearance.tapeStyle,
        paperWidth: appearance.paperWidth,
        fontFamily: appearance.fontFamily,
        fontSize: appearance.fontSize,
        showTimestamp: prefs.showTimestamp,
        showBarcode: prefs.showBarcode,
      }
    }

    const previewNote: ReceiptNote = {
      id: 0,
      kind: payload.kind,
      projectId: payload.projectId,
      noteDate: payload.noteDate,
      title: payload.title,
      listStyle: payload.listStyle ?? 'checklist',
      items: payload.items ?? [],
      linkedMeta: payload.linkedMeta ?? null,
      linkedTasks: payload.linkedTasks ?? [],
      status: 'desktop',
      stackOrder: 0,
      alwaysOnTop: false,
      posX: null,
      posY: null,
      stylePreset: payload.stylePreset ?? null,
      paperColor: payload.paperColor ?? null,
      tapeStyle: payload.tapeStyle ?? null,
      paperWidth: payload.paperWidth ?? null,
      fontFamily: payload.fontFamily ?? null,
      fontSize: payload.fontSize ?? null,
      showTimestamp: payload.showTimestamp !== false,
      showBarcode: payload.showBarcode !== false,
      archiveEffect: null,
      syncedToCalendarAt: null,
      archivedAt: null,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    }

    resetChute()
    const nextPending: PendingPrint = {
      payload, previewNote, linkedTasksData: linkedData,
      checkins: dayCheckinDefs, entries: dayEntries, dailyNote: dayNote,
    }
    setPending(nextPending)
    pendingRef.current = nextPending
    animRef.current.phase = 'feeding'
    setPhase('feeding')
    receiptAudio.clutch(prefs.soundEnabled)

    requestAnimationFrame(() => {
      const el = feedRef.current
      if (!el) return
      const paperH = Math.max(el.scrollHeight, 160)
      el.style.transform = `perspective(920px) translate3d(0, -${paperH + 8}px, 0) rotateX(10deg)`
      const warmupMs = 80
      const feedMs = Math.min(1240, Math.max(740, paperH * 2.8))
      const pulses = Math.max(7, Math.round(paperH / 26))
      let lastPulse = -1
      const t0 = performance.now()

      const stepFeed = (nowTs: number) => {
        const elapsed = nowTs - t0
        if (elapsed < warmupMs) {
          animRef.current.rafId = requestAnimationFrame(stepFeed)
          return
        }
        const u = Math.min((elapsed - warmupMs) / feedMs, 1)
        const rawArea = u < 0.14
          ? (u * u) / (2 * 0.14)
          : u < 0.84
            ? 0.07 + (u - 0.14)
            : 0.77 + (u - 0.84) - Math.pow(u - 0.84, 2) / (2 * 0.16)
        const eased = Math.min(1, rawArea / 0.85)
        const bell = Math.sin(u * Math.PI)
        const ripple = Math.sin(eased * pulses * Math.PI * 2) * 0.85 * bell
        const y = -(1 - eased) * (paperH + 4) + ripple
        const curlX = (1 - eased) * 8.5 + bell * 3.4
        const swayZ = Math.sin(u * Math.PI * 2.6) * 0.65 * bell
        el.style.transform = `perspective(920px) translate3d(0, ${y.toFixed(2)}px, 0) rotateX(${curlX.toFixed(2)}deg) rotateZ(${swayZ.toFixed(2)}deg)`
        if (sheenRef.current) sheenRef.current.style.opacity = (bell * 0.78).toFixed(2)

        const curPulse = Math.floor(eased * pulses)
        if (curPulse > lastPulse && curPulse < pulses) {
          lastPulse = curPulse
          receiptAudio.stepPulse(prefsRef.current.soundEnabled, curPulse)
        }
        if (u < 1) {
          animRef.current.rafId = requestAnimationFrame(stepFeed)
        } else {
          animRef.current.rafId = 0
          animRef.current.phase = 'ready'
          animRef.current.sag = { val: 0, vel: 60 }
          animRef.current.angle = { val: swayZ, vel: -22 }
          animRef.current.curl = { val: 2, vel: -8 }
          setPhase('ready')
          startPhysicsLoop()
        }
      }
      animRef.current.rafId = requestAnimationFrame(stepFeed)
    })
  }

  const startWindowDrag = (e: ReactMouseEvent) => {
    if (!isTauri) return
    if ((e.target as HTMLElement).closest('button, input, select, textarea')) return
    import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow().startDragging()).catch(() => {})
  }

  const projName = (pid: number) => projects.find((p) => p.id === pid)?.name ?? '默认项目'

  return (
    <div className="w-full h-screen flex flex-col items-center pt-2 px-3 bg-transparent">
      <div
        ref={bodyBoxRef}
        className={`rn-printer-body w-[348px] ${phase === 'feeding' ? 'rn-printing' : ''}`}
        style={{ '--rn-housing-bg': housing.bg, '--rn-housing-ink': housing.ink } as CSSProperties}
      >
        <div onMouseDown={startWindowDrag} className="flex items-center justify-between mb-2 cursor-grab active:cursor-grabbing">
          <div className="flex items-center gap-1.5 text-[11.5px] font-extrabold tracking-wider">
            <span className={`w-2 h-2 rounded-full ${phase === 'feeding' ? 'bg-amber-400 animate-pulse' : phase === 'ready' ? 'bg-sky-400 animate-pulse' : 'bg-emerald-500'}`} />
            <span>RECEIPT PRINTER</span>
          </div>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => void savePrefs({ soundEnabled: !prefs.soundEnabled })} className="p-1 rounded-md bg-black/10 hover:bg-black/20 cursor-pointer" title={prefs.soundEnabled ? '静音' : '开启音效'}>
              {prefs.soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5 opacity-60" />}
            </button>
            <button type="button" onClick={() => void savePrefs({ followSkin: !prefs.followSkin })} className={`p-1 rounded-md cursor-pointer ${prefs.followSkin ? 'bg-black/20' : 'bg-black/10 opacity-60'}`} title="跟随日历皮肤默认配色">
              <Palette className="w-3.5 h-3.5" />
            </button>
            <button type="button" onClick={() => void savePrefs({ printerPinnedToDesktop: !prefs.printerPinnedToDesktop })} className={`p-1 rounded-md cursor-pointer ${prefs.printerPinnedToDesktop ? 'bg-amber-500/30' : 'bg-black/10 opacity-75'}`} title={prefs.printerPinnedToDesktop ? '已设为常驻桌面' : '设为常驻桌面'}>
              <Pin className="w-3.5 h-3.5" />
            </button>
            <button type="button" onClick={() => { void receiptsApi.hidePrinter() }} className="p-1 rounded-md bg-black/10 hover:bg-black/20 cursor-pointer" title="隐藏打印机（Esc）">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-black/10 mb-2 text-xs font-bold">
          <button type="button" onClick={() => setMode('freeform')} className={`py-1 rounded-lg cursor-pointer ${mode === 'freeform' ? 'bg-white text-neutral-900 shadow-sm' : 'opacity-75'}`}>自由小票</button>
          <button type="button" onClick={() => setMode('linked')} className={`py-1 rounded-lg cursor-pointer ${mode === 'linked' ? 'bg-white text-neutral-900 shadow-sm' : 'opacity-75'}`}>日历联动</button>
        </div>

        {mode === 'freeform' ? (
          <div className="bg-white/92 text-neutral-900 rounded-xl p-2 flex flex-col gap-1.5 text-xs">
            <div className="flex gap-1.5">
              <DateTimeInput type="date" label="小票日期" value={ffDate} onChange={(e) => setFfDate(e.target.value)} className="flex-1 h-7 text-xs" />
              <select value={ffProjectId} onChange={(e) => setFfProjectId(Number(e.target.value))} className="control-inset flex-1 h-7 px-1.5 rounded-md border border-border text-xs">
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <div className="flex gap-1.5">
              <input value={ffTitle} onChange={(e) => setFfTitle(e.target.value)} placeholder="小票标题（可选）" className="flex-1 h-7 px-2 rounded-md border border-neutral-300 bg-white text-xs" />
              <select value={ffListStyle} onChange={(e) => setFfListStyle(e.target.value as ReceiptListStyle)} className="control-inset w-20 h-7 px-1 rounded-md border border-border text-xs">
                <option value="checklist">☑ 清单</option>
                <option value="bullet">• 圆点</option>
                <option value="dash">– 短横</option>
                <option value="numbered">1. 编号</option>
              </select>
            </div>
            <textarea
              value={ffBody}
              onChange={(e) => setFfBody(e.target.value)}
              onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); handlePrint() } }}
              placeholder="每行一条内容（Ctrl+Enter 直接出纸）…"
              className="w-full h-20 p-2 rounded-md border border-neutral-300 bg-white text-xs rn-font-mono resize-none outline-none"
            />
          </div>
        ) : (
          <div className="bg-white/92 text-neutral-900 rounded-xl p-2 flex flex-col gap-1.5 text-xs max-h-44 overflow-y-auto">
            <div className="flex gap-1.5">
              <select value={lkSource} onChange={(e) => setLkSource(e.target.value as 'today' | 'date' | 'scope' | 'singleTask')} className="control-inset flex-1 h-7 px-1.5 rounded-md border border-border text-xs">
                <option value="today">今日待办</option>
                <option value="date">指定日期</option>
                <option value="scope">当前工作区未完成</option>
                <option value="singleTask">单条含子任务母任务</option>
              </select>
              {lkSource === 'date' && (
                <DateTimeInput type="date" label="联动日期" value={lkDate} onChange={(e) => setLkDate(e.target.value)} className="w-32 h-7 text-xs" />
              )}
            </div>
            {lkSource === 'singleTask' ? (
              <select value={lkSingleTaskId ?? ''} onChange={(e) => setLkSingleTaskId(Number(e.target.value))} className="control-inset h-7 px-1.5 rounded-md border border-border text-xs">
                {lkTasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
              </select>
            ) : (
              <div className="flex flex-col gap-1 max-h-20 overflow-y-auto">
                {lkTasks.map((t) => (
                  <label key={`${t.id}-${t.dueDate}`} className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={lkSelectedIds.includes(t.id)}
                      onChange={(e) => setLkSelectedIds((prev) => e.target.checked ? [...prev, t.id] : prev.filter((id) => id !== t.id))}
                    />
                    <span className={`truncate ${t.isCompleted ? 'line-through opacity-50' : ''}`}>{t.title}</span>
                  </label>
                ))}
                {lkTasks.length === 0 && <span className="opacity-60">该范围暂无待办任务</span>}
              </div>
            )}
            <div className="flex gap-3 pt-1 border-t border-dashed border-neutral-300 text-[11px]">
              <label className="flex items-center gap-1 cursor-pointer" title="附带当日全部生效的打卡任务（支持开关/数值/文字/时间，与日历双向同步）">
                <input
                  type="checkbox"
                  checked={lkIncCheckins}
                  disabled={dayCheckinDefs.length === 0}
                  onChange={(e) => setLkIncCheckins(e.target.checked)}
                />
                <span className={dayCheckinDefs.length === 0 ? 'opacity-50' : ''}>
                  {lkSource === 'date' ? '当日打卡' : '今日打卡'}
                  {dayCheckinDefs.length > 0 ? ` (${dayCheckinDefs.length})` : '（无）'}
                </span>
              </label>
              <label className="flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={lkIncNote} onChange={(e) => setLkIncNote(e.target.checked)} /> 每日备注
              </label>
            </div>
          </div>
        )}

        <div className="flex items-center gap-1.5 mt-2 px-2 py-1 rounded-lg bg-black/10 text-[10.5px]">
          <span>机身</span>
          {(Object.keys(RECEIPT_HOUSING_PALETTE) as ReceiptHousingColor[]).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => void savePrefs({ followSkin: false, housingColor: k })}
              className={`w-3.5 h-3.5 rounded-full border border-black/25 cursor-pointer ${appearance.housingColor === k ? 'ring-2 ring-white scale-110' : ''}`}
              style={{ background: RECEIPT_HOUSING_PALETTE[k].bg }}
              title={RECEIPT_HOUSING_PALETTE[k].label}
            />
          ))}
          <span className="ml-1">纸色</span>
          {(Object.keys(RECEIPT_PAPER_PALETTE) as ReceiptPaperColor[]).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => void savePrefs({ followSkin: false, paperColor: k })}
              className={`w-3.5 h-3.5 rounded-full border border-black/25 cursor-pointer ${appearance.paperColor === k ? 'ring-2 ring-white scale-110' : ''}`}
              style={{ background: RECEIPT_PAPER_PALETTE[k].bg }}
              title={RECEIPT_PAPER_PALETTE[k].label}
            />
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 mt-1.5 px-2 py-1 rounded-lg bg-black/10 text-[11px]">
          <select value={appearance.stylePreset} onChange={(e) => void savePrefs({ followSkin: false, stylePreset: e.target.value as ReceiptStylePreset })} className="control-inset rounded px-1 py-0.5 font-semibold outline-none cursor-pointer text-[11px]">
            {(Object.keys(RECEIPT_STYLE_LABELS) as ReceiptStylePreset[]).map((k) => <option key={k} value={k}>版式:{RECEIPT_STYLE_LABELS[k]}</option>)}
          </select>
          <select value={appearance.tapeStyle} onChange={(e) => void savePrefs({ followSkin: false, defaultTape: e.target.value as ReceiptTapeStyle })} className="control-inset rounded px-1 py-0.5 font-semibold outline-none cursor-pointer text-[11px]">
            {(Object.keys(RECEIPT_TAPE_LABELS) as ReceiptTapeStyle[]).map((k) => <option key={k} value={k}>{RECEIPT_TAPE_LABELS[k]}</option>)}
          </select>
          <select value={appearance.fontFamily} onChange={(e) => void savePrefs({ fontFamily: e.target.value as ReceiptFontFamily })} className="control-inset rounded px-1 py-0.5 font-semibold outline-none cursor-pointer text-[11px]">
            <option value="mono">等宽</option>
            <option value="sans">无衬线</option>
            <option value="hand">手写</option>
          </select>
          <select value={appearance.paperWidth} onChange={(e) => void savePrefs({ paperWidth: e.target.value as ReceiptPaperWidth })} className="control-inset rounded px-1 py-0.5 font-semibold outline-none cursor-pointer text-[11px]">
            <option value="narrow">窄</option>
            <option value="standard">标</option>
            <option value="wide">宽</option>
          </select>
        </div>

        <button
          type="button"
          disabled={phase === 'feeding' || phase === 'sweeping'}
          onClick={handlePrint}
          className="mt-2 w-full h-8 rounded-xl bg-primary text-primary-foreground text-xs font-extrabold tracking-wide shadow hover:brightness-110 disabled:opacity-60 cursor-pointer"
        >
          {phase === 'feeding' ? '热敏走纸中…' : phase === 'ready' ? '重新打印' : '🖨️ 打印出纸'}
        </button>

        {/* 拟真出纸凹槽 + 拉丝金属切刀总成 */}
        <div className="relative mt-2.5 -mx-1">
          <div className="rn-chute-bezel">
            <div className="rn-paper-slot">
              <div className="rn-thermal-glow" />
              <div className="absolute left-1/2 -translate-x-1/2 -bottom-0.5 w-60 h-1.5 rounded-t-sm opacity-90" style={{ background: paperPalette.bg }} />
            </div>
            <div
              ref={cutterRef}
              className={`rn-cutter-bar ${phase === 'ready' ? 'rn-ready' : ''}`}
              title="向右滑动切刀、单击自动一刀切，或直接下拉小票撕断"
              onPointerDown={(e) => {
                if (animRef.current.phase !== 'ready') return
                const bar = cutterRef.current!
                bar.setPointerCapture(e.pointerId)
                const startX = e.clientX
                let moved = false
                const onMove = (ev: PointerEvent) => {
                  const rect = bar.getBoundingClientRect()
                  const ratio = Math.min(Math.max((ev.clientX - rect.left) / rect.width, 0), 1)
                  if (Math.abs(ev.clientX - startX) > 6) moved = true
                  if (ratio > animRef.current.targetCut) {
                    animRef.current.targetCut = ratio
                    startPhysicsLoop()
                  }
                  if (animRef.current.targetCut >= 0.72) {
                    cleanup()
                    triggerAutoSweep(animRef.current.blade.val, 145)
                  }
                }
                const onUp = () => {
                  cleanup()
                  if (!moved) triggerAutoSweep(animRef.current.blade.val, 340)
                  else if (animRef.current.targetCut >= 0.52) triggerAutoSweep(animRef.current.blade.val, 175)
                }
                const cleanup = () => {
                  bar.removeEventListener('pointermove', onMove)
                  bar.removeEventListener('pointerup', onUp)
                  bar.removeEventListener('pointercancel', cleanup)
                }
                bar.addEventListener('pointermove', onMove)
                bar.addEventListener('pointerup', onUp)
                bar.addEventListener('pointercancel', cleanup)
              }}
            >
              <div className="absolute left-2.5 right-2.5 top-1/2 -mt-0.5 h-1 rounded-full bg-slate-900/20">
                <div ref={fillRef} className="h-full w-0 rounded-full bg-gradient-to-r from-slate-800 to-sky-400" />
              </div>
              <div ref={knobRef} className="rn-cutter-knob">✂</div>
              {phase === 'ready' && (
                <span className="absolute inset-0 flex items-center justify-center text-[10px] font-bold text-slate-700 pointer-events-none">
                  滑刀 · 单击切纸 · 或下拉撕票 →
                </span>
              )}
              <div className="rn-metal-teeth" />
            </div>
          </div>
        </div>
      </div>

      {/* 下方透明吐纸与悬挂撕票舞台 */}
      {pending && (
        <div className={`relative w-full flex justify-center pt-0.5 ${phase === 'feeding' ? 'overflow-hidden' : 'overflow-visible'}`}>
          <div
            ref={feedRef}
            className={`relative origin-[96%_0%] will-change-transform ${phase === 'ready' ? 'cursor-grab active:cursor-grabbing' : ''}`}
            onPointerDown={(e) => {
              if (animRef.current.phase !== 'ready') return
              const el = feedRef.current!
              el.setPointerCapture(e.pointerId)
              const startY = e.clientY, startX = e.clientX
              const onMove = (ev: PointerEvent) => {
                const dy = Math.max(0, ev.clientY - startY)
                const dx = ev.clientX - startX
                const p = Math.min(Math.max((dy + Math.abs(dx) * 0.42 - 8) / 72, animRef.current.targetCut), 1)
                animRef.current.targetCut = p
                animRef.current.targetPullY = Math.min(dy, 85)
                animRef.current.targetPullX = Math.min(Math.max(dx, -26), 26)
                startPhysicsLoop()
                if (p >= 0.74) {
                  cleanup()
                  triggerAutoSweep(animRef.current.blade.val, 130)
                }
              }
              const onUp = () => {
                cleanup()
                animRef.current.targetPullY = 0
                animRef.current.targetPullX = 0
                if (animRef.current.targetCut >= 0.5) triggerAutoSweep(animRef.current.blade.val, 175)
                else startPhysicsLoop()
              }
              const cleanup = () => {
                el.removeEventListener('pointermove', onMove)
                el.removeEventListener('pointerup', onUp)
                el.removeEventListener('pointercancel', cleanup)
              }
              el.addEventListener('pointermove', onMove)
              el.addEventListener('pointerup', onUp)
              el.addEventListener('pointercancel', cleanup)
            }}
          >
            <div className="absolute left-0 right-0 top-0 h-5 z-10 pointer-events-none bg-gradient-to-b from-black/30 to-transparent" />
            <div ref={sheenRef} className="absolute inset-0 z-10 pointer-events-none opacity-0 bg-gradient-to-b from-black/5 via-white/20 to-black/5" />
            <div ref={seamRef} className="absolute left-0 top-0 h-1.5 w-0 opacity-0 z-20 pointer-events-none bg-gradient-to-b from-slate-900/35 via-white/90 to-transparent" />
            <ReceiptPaper
              receipt={pending.previewNote}
              projectName={projName(pending.previewNote.projectId)}
              stylePreset={appearance.stylePreset}
              paperColor={appearance.paperColor}
              tapeStyle={appearance.tapeStyle}
              paperWidth={appearance.paperWidth}
              fontFamily={appearance.fontFamily}
              fontSize={appearance.fontSize}
              preview
              linkedTasksData={pending.linkedTasksData}
              checkinDefs={pending.checkins}
              checkinEntries={pending.entries}
              dailyNoteContent={pending.dailyNote}
            />
          </div>
        </div>
      )}
    </div>
  )
}
