import { useState, type CSSProperties, type MouseEvent } from 'react'
import { Check, Layers, Pin, Sparkles, Trash2 } from 'lucide-react'
import type { CheckinDefinition, CheckinEntry, Task } from '@shared/types'
import { DateTimeInput } from '@/components/DateTimeInput'
import {
  generateBarcodeBars,
  isFreeformReceiptCompleted,
  RECEIPT_PAPER_PALETTE,
  RECEIPT_STYLE_LABELS,
  receiptPaperInnerWidth,
  type ReceiptFontFamily,
  type ReceiptFontSize,
  type ReceiptNote,
  type ReceiptPaperColor,
  type ReceiptPaperWidth,
  type ReceiptStylePreset,
  type ReceiptTapeStyle,
} from '@/lib/receipts'

export interface ReceiptPaperProps {
  receipt: ReceiptNote
  projectName: string
  stylePreset: ReceiptStylePreset
  paperColor: ReceiptPaperColor
  tapeStyle: ReceiptTapeStyle
  paperWidth: ReceiptPaperWidth
  fontFamily: ReceiptFontFamily
  fontSize: ReceiptFontSize
  preview?: boolean
  // 日历联动水合数据
  linkedTasksData?: Task[]
  missingTasksCount?: number
  checkinDefs?: CheckinDefinition[]
  checkinEntries?: CheckinEntry[]
  dailyNoteContent?: string
  // 交互回调
  onDragMouseDown?: (e: MouseEvent) => void
  onCycleStyle?: () => void
  onTogglePin?: () => void
  onMoveToStack?: () => void
  onArchive?: () => void
  onDelete?: () => void
  onSyncNewTasks?: () => void
  onToggleFreeformItem?: (itemId: string) => void
  onEditFreeformItem?: (itemId: string, text: string) => void
  onAddFreeformItem?: (text: string) => void
  onEditTitle?: (title: string) => void
  onCommitFreeformToCalendar?: () => void
  onToggleLinkedTask?: (task: Task) => void
  onToggleLinkedSubtask?: (subtaskId: number, date: string, nextDone: boolean) => void
  onUpdateLinkedCheckin?: (defId: number, date: string, value: string) => void
}

function TapeBadge({ tape }: { tape: ReceiptTapeStyle }) {
  if (!tape || tape === 'none') return null
  if (tape === 'stamp-red') return <div className="rn-tape rn-tape-stamp-red">印</div>
  if (tape === 'star-gold') return <div className="rn-tape rn-tape-star-gold">★</div>
  return <div className={`rn-tape rn-tape-${tape}`} />
}

function BarcodeFooter({ code }: { code: string }) {
  const { totalWidth, bars } = generateBarcodeBars(code)
  return (
    <div className="mt-2 text-center opacity-80">
      <svg viewBox={`0 0 ${totalWidth} 24`} preserveAspectRatio="none" className="w-full h-6 block">
        {bars.map((b, i) => (
          <rect key={i} x={b.x} y={0} width={b.w} height={24} fill="currentColor" />
        ))}
      </svg>
      <div className="text-[9px] tracking-[2px] opacity-70 mt-0.5">{code}</div>
    </div>
  )
}

function isCheckinValueDone(def: CheckinDefinition, rawValue: string): boolean {
  if (!rawValue || rawValue.trim() === '') return false
  if (def.type === 'boolean') return rawValue === 'true'
  return rawValue !== 'false'
}

export function ReceiptPaper(props: ReceiptPaperProps) {
  const {
    receipt, projectName, stylePreset, paperColor, tapeStyle, paperWidth, fontFamily, fontSize,
    preview = false, linkedTasksData = [], missingTasksCount = 0,
    checkinDefs = [], checkinEntries = [], dailyNoteContent = '',
  } = props

  const [newItemText, setNewItemText] = useState('')
  const [editingItemId, setEditingItemId] = useState<string | null>(null)
  const [editingItemVal, setEditingItemVal] = useState('')
  const [editingTitle, setEditingTitle] = useState(false)
  const [editingTitleVal, setEditingTitleVal] = useState('')
  const [checkinDrafts, setCheckinDrafts] = useState<Record<number, string>>({})

  const palette = RECEIPT_PAPER_PALETTE[paperColor] ?? RECEIPT_PAPER_PALETTE.white
  const widthPx = receiptPaperInnerWidth(paperWidth)
  const barcodeCode = `RN-${receipt.noteDate.replace(/-/g, '')}-${String(receipt.id).padStart(4, '0')}`
  const timeStr = receipt.createdAt ? receipt.createdAt.slice(11, 16) : ''

  const checkinValMap = new Map(checkinEntries.map((e) => [e.definitionId, e.value ?? '']))
  const activeCheckins = receipt.linkedMeta?.includeBooleanCheckins
    ? checkinDefs.filter((d) => {
        const ids = receipt.linkedMeta?.checkinDefIds ?? []
        return ids.length === 0 || ids.includes(d.id)
      })
    : []

  const totalCount = receipt.kind === 'freeform'
    ? receipt.items.length
    : linkedTasksData.length + activeCheckins.length
  const doneCount = receipt.kind === 'freeform'
    ? receipt.items.filter((i) => i.done).length
    : linkedTasksData.filter((t) => t.isCompleted).length
      + activeCheckins.filter((c) => isCheckinValueDone(c, checkinValMap.get(c.id) ?? '')).length
  const ratePct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0

  const allDone = !preview && (
    receipt.kind === 'freeform'
      ? isFreeformReceiptCompleted(receipt)
      : totalCount > 0 && doneCount === totalCount
  )

  const cssVars = {
    '--rn-paper-bg': palette.bg,
    '--rn-paper-ink': palette.ink,
    '--rn-paper-rule': palette.rule,
    width: `${widthPx}px`,
  } as CSSProperties

  const saveEditItem = () => {
    if (editingItemId && editingItemVal.trim()) {
      props.onEditFreeformItem?.(editingItemId, editingItemVal.trim())
    }
    setEditingItemId(null)
  }

  const saveEditTitle = () => {
    props.onEditTitle?.(editingTitleVal.trim())
    setEditingTitle(false)
  }

  const toolbar = preview ? null : (
    <div
      onMouseDown={props.onDragMouseDown}
      className="flex items-center justify-between gap-1 pb-1.5 mb-1.5 border-b border-dashed cursor-grab active:cursor-grabbing"
      style={{ borderColor: palette.rule }}
    >
      <div className="flex items-center gap-1 min-w-0">
        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${receipt.kind === 'linked' ? 'bg-blue-500/15 text-blue-600' : 'bg-black/10'}`}>
          {receipt.kind === 'linked' ? '日历联动' : '自由小票'}
        </span>
        {missingTasksCount > 0 && (
          <button
            type="button"
            onClick={props.onSyncNewTasks}
            className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-primary text-primary-foreground hover:opacity-90 cursor-pointer"
            title="把当天日历新增的待办追加到本张小票"
          >
            +{missingTasksCount} 新增
          </button>
        )}
      </div>
      <div className="flex items-center gap-0.5 opacity-80 hover:opacity-100">
        <button type="button" onClick={props.onCycleStyle} className="p-1 rounded hover:bg-black/10 cursor-pointer" title={`切换版式（当前：${RECEIPT_STYLE_LABELS[stylePreset]}）`}>
          <Sparkles className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={props.onTogglePin}
          className={`p-1 rounded hover:bg-black/10 cursor-pointer ${receipt.alwaysOnTop ? 'bg-orange-500/20 text-orange-600' : ''}`}
          title={receipt.alwaysOnTop ? '取消置顶' : '单张置顶'}
        >
          <Pin className="w-3 h-3" />
        </button>
        <button type="button" onClick={props.onMoveToStack} className="p-1 rounded hover:bg-black/10 cursor-pointer" title="收进小票叠">
          <Layers className="w-3 h-3" />
        </button>
        <button type="button" onClick={props.onArchive} className="p-1 rounded hover:bg-black/10 cursor-pointer" title="播特效归档">
          <Check className="w-3 h-3" />
        </button>
        <button type="button" onClick={props.onDelete} className="p-1 rounded hover:bg-black/10 cursor-pointer" title="删除小票（不删日历原任务）">
          <Trash2 className="w-3 h-3" />
        </button>
      </div>
    </div>
  )

  const titleEl = editingTitle ? (
    <input
      autoFocus
      value={editingTitleVal}
      onChange={(e) => setEditingTitleVal(e.target.value)}
      onBlur={saveEditTitle}
      onKeyDown={(e) => { if (e.key === 'Enter') saveEditTitle(); if (e.key === 'Escape') setEditingTitle(false) }}
      className="w-full bg-transparent border-b border-current outline-none font-bold text-[1.08em] mb-1.5"
    />
  ) : receipt.title ? (
    <div
      onDoubleClick={() => {
        if (preview || receipt.kind !== 'freeform') return
        setEditingTitleVal(receipt.title)
        setEditingTitle(true)
      }}
      className={`font-extrabold text-[1.08em] leading-snug break-words mb-1.5 ${stylePreset === 'retro-pos' ? 'text-center mt-0.5 mb-0' : ''}`}
      title={!preview && receipt.kind === 'freeform' ? '双击修改标题' : undefined}
    >
      {receipt.title}
    </div>
  ) : null

  const headerBlock = stylePreset === 'retro-pos' ? (
    <div className="rn-pos-banner">
      <div className="rn-pos-store">*** CALENDAR POS · NO.{String(receipt.id).padStart(4, '0')} ***</div>
      {titleEl}
    </div>
  ) : titleEl

  const bodyBlock = receipt.kind === 'freeform' ? (
    <div className="flex flex-col gap-1">
      {receipt.items.map((item, idx) => {
        const marker = receipt.listStyle === 'bullet' ? '•'
          : receipt.listStyle === 'dash' ? '–'
          : receipt.listStyle === 'numbered' ? `${idx + 1}.` : ''
        return (
          <div key={item.id} className="rn-item-row flex items-start gap-1.5 leading-snug">
            {receipt.listStyle === 'checklist' ? (
              <button
                type="button"
                disabled={preview}
                onClick={() => props.onToggleFreeformItem?.(item.id)}
                className={`w-3.5 h-3.5 mt-0.5 shrink-0 rounded-[3px] border-[1.5px] flex items-center justify-center cursor-pointer ${item.done ? 'bg-success border-success text-success-foreground' : 'border-current'}`}
              >
                {item.done && <Check className="w-2.5 h-2.5 stroke-[3]" />}
              </button>
            ) : (
              <button
                type="button"
                disabled={preview}
                onClick={() => props.onToggleFreeformItem?.(item.id)}
                className="min-w-[14px] opacity-75 text-left cursor-pointer"
              >
                {marker || '·'}
              </button>
            )}
            {editingItemId === item.id ? (
              <input
                autoFocus
                value={editingItemVal}
                onChange={(e) => setEditingItemVal(e.target.value)}
                onBlur={saveEditItem}
                onKeyDown={(e) => { if (e.key === 'Enter') saveEditItem(); if (e.key === 'Escape') setEditingItemId(null) }}
                className="flex-1 bg-transparent border-b border-current outline-none"
              />
            ) : (
              <span
                onDoubleClick={() => {
                  if (preview) return
                  setEditingItemId(item.id)
                  setEditingItemVal(item.text)
                }}
                className={`flex-1 break-words ${item.done ? 'line-through opacity-50' : ''}`}
                title={!preview ? '双击编辑' : undefined}
              >
                {item.text}
              </span>
            )}
          </div>
        )
      })}
      {!preview && (
        <input
          value={newItemText}
          onChange={(e) => setNewItemText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && newItemText.trim()) {
              props.onAddFreeformItem?.(newItemText.trim())
              setNewItemText('')
            }
          }}
          placeholder="+ 回车追加一条…"
          className="mt-1 w-full bg-transparent border-b border-dashed text-[11px] py-0.5 outline-none placeholder:opacity-50"
          style={{ borderColor: palette.rule }}
        />
      )}
    </div>
  ) : (
    <div className="flex flex-col gap-1.5">
      {linkedTasksData.map((task) => (
        <div key={`${task.id}-${task.dueDate}`} className="rn-item-row">
          <div className="flex items-start gap-1.5 leading-snug">
            <button
              type="button"
              disabled={preview}
              onClick={() => props.onToggleLinkedTask?.(task)}
              className={`w-3.5 h-3.5 mt-0.5 shrink-0 rounded-[3px] border-[1.5px] flex items-center justify-center cursor-pointer ${task.isCompleted ? 'bg-success border-success text-success-foreground' : 'border-current'}`}
            >
              {task.isCompleted && <Check className="w-2.5 h-2.5 stroke-[3]" />}
            </button>
            <span className={`flex-1 break-words ${task.isCompleted ? 'line-through opacity-50' : ''}`}>{task.title}</span>
          </div>
          {task.subtasks && task.subtasks.length > 0 && (
            <div className="ml-5 mt-1 flex flex-col gap-0.5 text-[0.9em] opacity-90">
              {task.subtasks.map((st) => {
                // AGENTS.md 第 11 条：完成母任务展示层联动划掉子任务
                const displayDone = Boolean(task.isCompleted || st.isCompleted)
                return (
                  <div key={st.id} className="flex items-start gap-1.5">
                    <button
                      type="button"
                      disabled={preview}
                      onClick={() => props.onToggleLinkedSubtask?.(st.id, task.dueDate, !st.isCompleted)}
                      className={`w-3 h-3 mt-0.5 shrink-0 rounded-[3px] border flex items-center justify-center cursor-pointer ${displayDone ? 'bg-success border-success text-success-foreground' : 'border-current'}`}
                    >
                      {displayDone && <Check className="w-2 h-2 stroke-[3]" />}
                    </button>
                    <span className={`flex-1 break-words ${displayDone ? 'line-through opacity-50' : ''}`}>{st.title}</span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      ))}
      {linkedTasksData.length === 0 && <div className="opacity-60 text-[11px]">（所选任务已不在当前记录中）</div>}
      {activeCheckins.length > 0 && (
        <div className="pt-1.5 mt-1 border-t border-dashed" style={{ borderColor: palette.rule }}>
          <div className="text-[10px] opacity-65 mb-1">每日打卡</div>
          <div className="flex flex-col gap-1">
            {activeCheckins.map((c) => {
              const savedVal = checkinValMap.get(c.id) ?? ''
              const val = checkinDrafts[c.id] !== undefined ? checkinDrafts[c.id] : savedVal
              const done = isCheckinValueDone(c, savedVal)
              const commitCheckinDraft = (nextVal: string) => {
                setCheckinDrafts((prev) => {
                  const copy = { ...prev }
                  delete copy[c.id]
                  return copy
                })
                if (nextVal !== savedVal) {
                  props.onUpdateLinkedCheckin?.(c.id, receipt.noteDate, nextVal)
                }
              }

              if (c.type === 'boolean') {
                return (
                  <div key={c.id} className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={preview}
                      onClick={() => props.onUpdateLinkedCheckin?.(c.id, receipt.noteDate, done ? 'false' : 'true')}
                      className={`w-3.5 h-3.5 shrink-0 rounded-[3px] border-[1.5px] flex items-center justify-center cursor-pointer ${done ? 'bg-success border-success text-success-foreground' : 'border-current'}`}
                    >
                      {done && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                    </button>
                    <span className={`flex-1 truncate ${done ? 'line-through opacity-50' : ''}`}>{c.name}</span>
                  </div>
                )
              }

              if (c.type === 'numeric') {
                return (
                  <div key={c.id} className="flex items-center justify-between gap-1.5">
                    <span className={`truncate ${done ? 'opacity-75' : ''}`}>· {c.name}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      {preview ? (
                        <span className="opacity-75 tabular-nums">{savedVal || '—'}</span>
                      ) : (
                        <input
                          type="number"
                          min={0}
                          value={val}
                          placeholder="0"
                          onChange={(e) => {
                            if (e.target.value.startsWith('-')) return
                            setCheckinDrafts((prev) => ({ ...prev, [c.id]: e.target.value }))
                          }}
                          onBlur={() => commitCheckinDraft(val)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.currentTarget.blur()
                            }
                          }}
                          className="w-14 bg-transparent border-b border-dashed text-right text-[11px] tabular-nums outline-none"
                          style={{ borderColor: palette.rule }}
                        />
                      )}
                      {c.unit && <span className="text-[10px] opacity-65">{c.unit}</span>}
                    </div>
                  </div>
                )
              }

              if (c.type === 'time') {
                return (
                  <div key={c.id} className="flex items-center justify-between gap-1.5">
                    <span className={`truncate ${done ? 'opacity-75' : ''}`}>· {c.name}</span>
                    {preview ? (
                      <span className="opacity-75 tabular-nums shrink-0">{savedVal || '--:--'}</span>
                    ) : (
                      <DateTimeInput
                        type="time"
                        label={c.name}
                        compact
                        className="w-24 shrink-0 h-6 text-[11px]"
                        value={savedVal}
                        onChange={(e) => props.onUpdateLinkedCheckin?.(c.id, receipt.noteDate, e.target.value)}
                      />
                    )}
                  </div>
                )
              }

              return (
                <div key={c.id} className="flex items-center justify-between gap-1.5">
                  <span className={`truncate max-w-[46%] ${done ? 'opacity-75' : ''}`}>· {c.name}</span>
                  {preview ? (
                    <span className="opacity-75 truncate">{savedVal || '待记录'}</span>
                  ) : (
                    <input
                      type="text"
                      value={val}
                      placeholder="记录…"
                      onChange={(e) => setCheckinDrafts((prev) => ({ ...prev, [c.id]: e.target.value }))}
                      onBlur={() => commitCheckinDraft(val.trim())}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.currentTarget.blur()
                        }
                      }}
                      className="flex-1 min-w-0 bg-transparent border-b border-dashed text-right text-[11px] outline-none placeholder:opacity-45"
                      style={{ borderColor: palette.rule }}
                    />
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
      {receipt.linkedMeta?.includeDailyNote && dailyNoteContent.trim() && (
        <div className="pt-1.5 mt-1 border-t border-dashed text-[0.88em] opacity-80 whitespace-pre-wrap" style={{ borderColor: palette.rule }}>
          📝 {dailyNoteContent}
        </div>
      )}
    </div>
  )

  const styleFooter = stylePreset === 'retro-pos' ? (
    <div className="rn-pos-summary">
      <div className="flex justify-between font-bold">
        <span>ITEMS COMPLETED</span>
        <span>{doneCount} / {totalCount} ({ratePct}%)</span>
      </div>
      <div className="rn-pos-thanks">THANK YOU · HAVE A PRODUCTIVE DAY</div>
    </div>
  ) : stylePreset === 'craft-letterpress' ? (
    <div className="flex items-center justify-between mt-2 pt-1.5 border-t text-[9.5px] tracking-wider opacity-75" style={{ borderColor: palette.rule }}>
      <span>LETTERPRESS · NO.{String(receipt.id).padStart(4, '0')}</span>
      <span className="px-1.5 py-0.5 rounded-full border border-current font-bold">
        {allDone ? 'DONE' : `${doneCount}/${totalCount}`}
      </span>
    </div>
  ) : null

  const completeBanner = allDone ? (
    <div className="mt-2 p-2 rounded-lg bg-emerald-600/15 border border-emerald-600/35 text-[11px] flex flex-col gap-1.5">
      {receipt.kind === 'freeform' && !receipt.syncedToCalendarAt ? (
        <>
          <div>🎉 全部完成！是否写入「<b>{projectName} · {receipt.noteDate}</b>」日历？</div>
          <div className="flex gap-1.5">
            <button type="button" onClick={props.onCommitFreeformToCalendar} className="flex-1 py-1 px-2 rounded bg-success text-success-foreground font-bold cursor-pointer hover:opacity-90">
              写入日历并归档
            </button>
            <button type="button" onClick={props.onArchive} className="flex-1 py-1 px-2 rounded bg-black/10 font-bold cursor-pointer hover:bg-black/15">
              仅归档
            </button>
          </div>
        </>
      ) : (
        <>
          <div>🎉 本张小票已全部完成！</div>
          <button type="button" onClick={props.onArchive} className="w-full py-1 px-2 rounded bg-success text-success-foreground font-bold cursor-pointer hover:opacity-90">
            播特效归档
          </button>
        </>
      )}
    </div>
  ) : null

  const coreInner = (
    <>
      {toolbar}
      {receipt.showTimestamp && (
        <div className="flex justify-between text-[10px] opacity-65 mb-1.5">
          <span className="truncate">{projectName}</span>
          <span className="shrink-0 ml-2">{receipt.noteDate} {timeStr}</span>
        </div>
      )}
      {headerBlock}
      {bodyBlock}
      {styleFooter}
      {completeBanner}
      {receipt.showBarcode && <BarcodeFooter code={barcodeCode} />}
    </>
  )

  return (
    <div
      className={`rn-card rn-style-${stylePreset} rn-font-${fontFamily} rn-size-${fontSize}`}
      style={cssVars}
    >
      {!preview && <TapeBadge tape={tapeStyle} />}
      <span className="rn-edge rn-edge-top" />
      <div className="rn-sheet">
        {stylePreset === 'craft-letterpress' ? (
          <div className="rn-craft-frame">
            <span className="rn-craft-corner top-0.5 left-1">⌜</span>
            <span className="rn-craft-corner top-0.5 right-1">⌝</span>
            <span className="rn-craft-corner bottom-0.5 left-1">⌞</span>
            <span className="rn-craft-corner bottom-0.5 right-1">⌟</span>
            {coreInner}
          </div>
        ) : coreInner}
      </div>
      <span className="rn-edge rn-edge-bottom" />
    </div>
  )
}
