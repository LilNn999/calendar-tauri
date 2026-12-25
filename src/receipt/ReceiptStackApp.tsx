import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type WheelEvent } from 'react'
import { ChevronDown, ExternalLink, Layers, Maximize2, Printer } from 'lucide-react'
import { receiptsApi } from '@/api'
import { isTauri } from '@/lib/db'
import { receiptAudio } from '@/lib/receipt-audio'
import {
  RECEIPT_HOUSING_PALETTE,
  RECEIPT_PAPER_PALETTE,
  resolveReceiptAppearance,
  type ReceiptNote,
} from '@/lib/receipts'
import { useTheme } from '@/lib/theme'
import { useReceiptStore } from '@/store/useReceiptStore'
import { IPC } from '@shared/ipc-channels'
import '@/styles/receipt.css'

function receiptSummaryLine(r: ReceiptNote): string {
  if (r.kind === 'linked') return `日历联动 · ${r.linkedTasks.length} 条任务`
  const first = r.items.find((it) => !it.done) ?? r.items[0]
  return first ? `${first.done ? '☑' : '☐'} ${first.text}` : '空白自由小票'
}

export default function ReceiptStackApp() {
  const { skin } = useTheme()
  const {
    receipts,
    prefs,
    initialize,
    refresh,
    repinToDesktop,
    scatterStackToDesktop,
    gatherDesktopToStack,
  } = useReceiptStore()

  const [expanded, setExpanded] = useState(false)
  const [topIdx, setTopIdx] = useState(0)
  const [catchSeq, setCatchSeq] = useState(0)
  const [flipSeq, setFlipSeq] = useState(0)
  const [poppingId, setPoppingId] = useState<number | null>(null)

  const clickTimerRef = useRef<number | null>(null)
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null)
  const draggedRef = useRef(false)
  const prevCountRef = useRef<number | null>(null)
  const lastExplicitCatchAtRef = useRef(0)
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs

  const stacked = useMemo(
    () => receipts.filter((r) => r.status === 'stacked'),
    [receipts],
  )
  const desktopCount = useMemo(
    () => receipts.filter((r) => r.status === 'desktop').length,
    [receipts],
  )

  const syncExpanded = useCallback((next: boolean) => {
    setExpanded(next)
    if (isTauri) void receiptsApi.setStackExpanded(next).catch(() => {})
  }, [])

  useEffect(() => {
    document.body.classList.add('receipt-transparent-window')
    void initialize()
    if (isTauri) void receiptsApi.setStackExpanded(false).catch(() => {})

    const unChanged = window.electronAPI.on(IPC.PUSH_RECEIPTS_CHANGED, () => {
      void refresh()
    })
    const unCatch = window.electronAPI.on(IPC.PUSH_RECEIPT_STACK_CATCH, (caughtId: unknown) => {
      const targetId = Number(caughtId)
      void refresh().then(() => {
        const state = useReceiptStore.getState()
        const list = state.receipts.filter((r) => r.status === 'stacked')
        const foundIdx = list.findIndex((r) => r.id === targetId)
        lastExplicitCatchAtRef.current = Date.now()
        setTopIdx(foundIdx >= 0 ? foundIdx : 0)
        setCatchSeq((n) => n + 1)
        if (state.prefs.showDesktopStack) {
          receiptAudio.stackCatch(state.prefs.soundEnabled)
        }
      })
    })
    const onBlur = () => {
      setExpanded((cur) => {
        if (cur && isTauri) void receiptsApi.setStackExpanded(false).catch(() => {})
        return false
      })
    }
    window.addEventListener('blur', onBlur)

    return () => {
      document.body.classList.remove('receipt-transparent-window')
      if (clickTimerRef.current) window.clearTimeout(clickTimerRef.current)
      window.removeEventListener('blur', onBlur)
      unChanged()
      unCatch()
    }
  }, [initialize, refresh])

  // 兜底：外部新增收叠小票且未走显式 catch 事件时补播接住微动效
  useEffect(() => {
    if (
      prevCountRef.current !== null
      && stacked.length > prevCountRef.current
      && Date.now() - lastExplicitCatchAtRef.current > 450
    ) {
      setTopIdx(0)
      setCatchSeq((n) => n + 1)
    }
    prevCountRef.current = stacked.length
  }, [stacked.length])

  // 当用户在设置中隐藏小票叠时立即收起展开态
  useEffect(() => {
    if (!prefs.showDesktopStack && expanded) {
      syncExpanded(false)
    }
  }, [prefs.showDesktopStack, expanded, syncExpanded])

  const skinApp = resolveReceiptAppearance(skin, prefs)
  const housing = RECEIPT_HOUSING_PALETTE[skinApp.housingColor] ?? RECEIPT_HOUSING_PALETTE.silver
  const defaultPaper = RECEIPT_PAPER_PALETTE[skinApp.paperColor] ?? RECEIPT_PAPER_PALETTE.white

  const safeIdx = stacked.length > 0 ? ((topIdx % stacked.length) + stacked.length) % stacked.length : 0
  const activeCard = stacked[safeIdx] ?? null
  const back1 = stacked.length >= 2 ? stacked[(safeIdx + 1) % stacked.length] : null
  const back2 = stacked.length >= 3 ? stacked[(safeIdx + 2) % stacked.length] : null

  const paletteOf = (r: ReceiptNote | null) => {
    if (!r) return defaultPaper
    const app = resolveReceiptAppearance(skin, prefs, r)
    return RECEIPT_PAPER_PALETTE[app.paperColor] ?? defaultPaper
  }

  const handleMouseDown = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('button')) return
    pointerStartRef.current = { x: e.screenX, y: e.screenY }
    draggedRef.current = false
  }

  const handleMouseMove = (e: MouseEvent) => {
    if (!pointerStartRef.current || draggedRef.current) return
    const dx = Math.abs(e.screenX - pointerStartRef.current.x)
    const dy = Math.abs(e.screenY - pointerStartRef.current.y)
    if (dx > 5 || dy > 5) {
      draggedRef.current = true
      pointerStartRef.current = null
      if (isTauri) {
        import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow().startDragging()).catch(() => {})
      }
    }
  }

  const handleMouseUp = () => {
    pointerStartRef.current = null
  }

  const handleFanClick = () => {
    if (draggedRef.current) {
      draggedRef.current = false
      return
    }
    if (clickTimerRef.current) window.clearTimeout(clickTimerRef.current)
    clickTimerRef.current = window.setTimeout(() => {
      syncExpanded(!expanded)
    }, 185)
  }

  const popCardOut = (id: number) => {
    if (poppingId !== null) return
    setPoppingId(id)
    receiptAudio.stackPop(prefsRef.current.soundEnabled)
    window.setTimeout(() => {
      setPoppingId(null)
      void repinToDesktop(id)
    }, 210)
  }

  const handleFanDoubleClick = () => {
    if (clickTimerRef.current) {
      window.clearTimeout(clickTimerRef.current)
      clickTimerRef.current = null
    }
    if (!activeCard) {
      void receiptsApi.showPrinter().catch(() => {})
      return
    }
    popCardOut(activeCard.id)
  }

  const handleWheel = (e: WheelEvent) => {
    if (stacked.length <= 1) return
    e.preventDefault()
    const delta = e.deltaY > 0 ? 1 : -1
    setTopIdx((cur) => (cur + delta + stacked.length) % stacked.length)
    setFlipSeq((n) => n + 1)
    receiptAudio.stackFlip(prefsRef.current.soundEnabled)
  }

  if (!prefs.showDesktopStack) return null

  const palTop = paletteOf(activeCard)
  const palBack1 = paletteOf(back1)
  const palBack2 = paletteOf(back2)
  const showBack1 = Boolean(back1 || !activeCard)
  const showBack2 = Boolean(back2 || !activeCard)
  const badgeStyle: CSSProperties | undefined = prefs.followSkin
    ? undefined
    : { background: housing.bg, color: housing.ink }

  return (
    <div
      className="w-full h-screen flex flex-col justify-end items-end p-2.5 bg-transparent select-none overflow-hidden"
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
    >
      {expanded && (
        <div
          className="rn-stack-drawer-in mb-2.5 w-full rounded-2xl border border-border-subtle border-t-2 bg-card/95 text-card-foreground backdrop-blur-xl p-2.5 shadow-2xl flex flex-col gap-1.5"
          style={{ borderTopColor: housing.bg }}
        >
          <div className="flex items-center justify-between gap-1.5 px-1 pb-1.5 border-b border-border-subtle">
            <span className="text-[11px] font-bold text-muted-foreground truncate">
              小票叠 · 共 {stacked.length} 张
            </span>
            <div className="flex items-center gap-1 shrink-0">
              {desktopCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    syncExpanded(false)
                    void gatherDesktopToStack().then(() => {
                      lastExplicitCatchAtRef.current = Date.now()
                      setTopIdx(0)
                      setCatchSeq((n) => n + 1)
                      receiptAudio.stackCatch(prefsRef.current.soundEnabled)
                    })
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-secondary text-secondary-foreground hover:bg-accent cursor-pointer"
                  title="把当前桌面的小票全部收进小票叠"
                >
                  <Layers className="w-3 h-3" /> 收拢({desktopCount})
                </button>
              )}
              {stacked.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    receiptAudio.stackPop(prefs.soundEnabled)
                    syncExpanded(false)
                    void scatterStackToDesktop()
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-secondary text-secondary-foreground hover:bg-accent cursor-pointer"
                >
                  <Maximize2 className="w-3 h-3" /> 散开
                </button>
              )}
              <button
                type="button"
                aria-label="收起小票叠列表"
                onClick={() => syncExpanded(false)}
                className="inline-flex items-center justify-center w-6 h-5 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent cursor-pointer"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {stacked.length > 0 ? (
            <div className="max-h-56 overflow-y-auto flex flex-col gap-1.5 pr-0.5">
              {stacked.map((r) => {
                const p = paletteOf(r)
                return (
                  <div
                    key={r.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border border-border-subtle text-xs shadow-xs"
                    style={{ background: p.bg, color: p.ink }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-bold truncate text-[12px]">{r.title || '无标题小票'}</div>
                      <div className="text-[10px] opacity-70 truncate">
                        {r.kind === 'linked' ? '日历联动' : '自由小票'} · {r.noteDate}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => popCardOut(r.id)}
                      className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-primary text-primary-foreground text-[11px] font-semibold cursor-pointer hover:opacity-90"
                    >
                      <ExternalLink className="w-3 h-3" /> 抽出
                    </button>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="py-3 px-2 text-center flex flex-col items-center gap-2">
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                当前还没有收叠的小票，按 Alt+R 打印或将桌面小票收进这里。
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    syncExpanded(false)
                    void receiptsApi.showPrinter().catch(() => {})
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-primary text-primary-foreground text-[11px] font-semibold cursor-pointer hover:opacity-90"
                >
                  <Printer className="w-3 h-3" /> 打开打印机
                </button>
              </div>
              <span className="text-[10px] text-muted-foreground/75">
                可在「设置 → 热敏小票」关闭右下角显示
              </span>
            </div>
          )}
        </div>
      )}

      {/* 角落微型扇形小票叠：默认停靠右下角并联动当前日历皮肤，支持滚轮翻票 / 双击抽出或打票 / 单击展开 / 拖拽移位 */}
      <div
        key={`fan-${catchSeq}`}
        onMouseDown={handleMouseDown}
        onClick={handleFanClick}
        onDoubleClick={handleFanDoubleClick}
        onWheel={handleWheel}
        title={
          activeCard
            ? '滚轮翻票 · 双击抽出顶张 · 单击展开列表 · 按住可拖动位置'
            : '双击呼出打印机 · 单击展开收纳菜单 · 按住可拖动位置'
        }
        className={`relative w-[132px] h-[116px] shrink-0 cursor-pointer group ${catchSeq > 0 ? 'rn-stack-fan-catch' : ''}`}
      >
        {showBack2 && (
          <div
            className={`absolute inset-x-2.5 top-3 bottom-2.5 rounded-md border shadow-sm transition-transform duration-200 group-hover:-rotate-12 group-hover:-translate-x-2.5 ${
              activeCard ? '' : 'opacity-65 border-dashed'
            }`}
            style={{
              background: palBack2.bg,
              borderColor: palBack2.rule,
              transform: 'rotate(-9deg) translate(-7px, 3px)',
            }}
          />
        )}
        {showBack1 && (
          <div
            className={`absolute inset-x-2.5 top-2.5 bottom-2.5 rounded-md border shadow-sm transition-transform duration-200 group-hover:rotate-10 group-hover:translate-x-2 ${
              activeCard ? '' : 'opacity-80 border-dashed'
            }`}
            style={{
              background: palBack1.bg,
              borderColor: palBack1.rule,
              transform: 'rotate(7deg) translate(6px, 2px)',
            }}
          />
        )}

        <div
          key={`top-${activeCard?.id ?? 'empty'}-${flipSeq}-${catchSeq}`}
          className={`absolute inset-x-1.5 top-1.5 bottom-2.5 rounded-t-md border border-b-0 shadow-lg rn-stack-serrated flex flex-col justify-between overflow-visible transition-transform duration-200 group-hover:-translate-y-1 ${
            activeCard && poppingId === activeCard.id
              ? 'rn-stack-card-pop'
              : activeCard && catchSeq > 0 && flipSeq === 0
                ? 'rn-stack-card-drop'
                : activeCard && flipSeq > 0
                  ? 'rn-stack-card-flip'
                  : ''
          }`}
          style={{
            '--rn-mini-bg': palTop.bg,
            background: palTop.bg,
            color: palTop.ink,
            borderColor: palTop.rule,
          } as CSSProperties}
        >
          {/* 顶部皮肤联动色条：随日历皮肤（或自定义机身色）同步切换 */}
          <div
            className="flex items-center justify-between gap-1 pl-2 pr-[22px] py-0.5 rounded-t-[5px] text-[9px] font-mono font-semibold"
            style={{ background: housing.bg, color: housing.ink }}
          >
            <span>{activeCard ? `${safeIdx + 1}/${stacked.length}` : '小票叠'}</span>
            <span>{activeCard ? activeCard.noteDate.slice(5) : (desktopCount > 0 ? `桌面 ${desktopCount}` : '0 张')}</span>
          </div>

          <div className="px-2 pt-1 pb-0.5 flex-1 flex flex-col justify-between min-h-0">
            {activeCard ? (
              <>
                <div>
                  <div className="font-bold text-[11.5px] leading-tight truncate">
                    {activeCard.title || '无标题小票'}
                  </div>
                  <div className="text-[10px] opacity-75 truncate mt-0.5">
                    {receiptSummaryLine(activeCard)}
                  </div>
                </div>
                <div className="text-[9px] text-center opacity-55 border-t border-dashed border-current/25 pt-0.5">
                  滚轮翻票 · 双击抽出
                </div>
              </>
            ) : (
              <>
                <div className="my-auto text-center">
                  <div className="font-bold text-[11px] leading-tight opacity-85">
                    {desktopCount > 0 ? `桌面 ${desktopCount} 张待收` : '暂无收叠小票'}
                  </div>
                  <div className="text-[9.5px] opacity-60 mt-0.5 truncate">
                    Alt+R 随时打票
                  </div>
                </div>
                <div className="text-[9px] text-center opacity-55 border-t border-dashed border-current/25 pt-0.5">
                  双击打票 · 单击展开
                </div>
              </>
            )}
          </div>
        </div>

        <span
          key={`badge-${stacked.length}-${catchSeq}`}
          style={badgeStyle}
          className={`absolute -top-0.5 right-0.5 min-w-[15px] h-[15px] px-1 rounded-full text-[9px] leading-none font-bold flex items-center justify-center shadow-sm ring-[1.5px] ring-background ${
            prefs.followSkin ? 'bg-primary text-primary-foreground' : ''
          } ${stacked.length === 0 ? 'opacity-85' : ''} ${
            catchSeq > 0 ? 'rn-stack-badge-pop' : ''
          }`}
        >
          {stacked.length}
        </span>
      </div>
    </div>
  )
}
