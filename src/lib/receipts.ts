import type { CreateTaskPayload, Task } from '@shared/types'
import type { Skin } from '@/lib/skin'

export type ReceiptKind = 'freeform' | 'linked'
export type ReceiptStatus = 'desktop' | 'stacked' | 'archived'
export type ReceiptStylePreset = 'classic' | 'retro-pos' | 'craft-letterpress'
export type ReceiptListStyle = 'checklist' | 'bullet' | 'dash' | 'numbered' | 'plain'
export type ReceiptPaperColor = 'white' | 'cream' | 'sakura' | 'mint' | 'sky' | 'kraft' | 'dark'
export type ReceiptHousingColor = 'silver' | 'slate' | 'walnut' | 'cny' | 'ink' | 'vapor' | 'mint'
export type ReceiptTapeStyle = 'none' | 'washi-cream' | 'washi-grid' | 'washi-neon' | 'stamp-red' | 'star-gold'
export type ReceiptFontFamily = 'mono' | 'sans' | 'hand'
export type ReceiptFontSize = 'sm' | 'md' | 'lg'
export type ReceiptPaperWidth = 'narrow' | 'standard' | 'wide'
export type ReceiptArchiveEffect = 'crumple' | 'tear' | 'fold' | 'fade'

export interface ReceiptItem {
  id: string
  text: string
  done: boolean
  sortOrder: number
}

export interface ReceiptLinkedMeta {
  sourceType: 'today' | 'date' | 'scope' | 'singleTask'
  includeBooleanCheckins: boolean
  checkinDefIds: number[]
  includeDailyNote: boolean
}

export interface ReceiptTaskLink {
  taskId: number
  occurrenceDate: string
  sortOrder: number
}

export interface ReceiptNote {
  id: number
  kind: ReceiptKind
  projectId: number
  noteDate: string
  title: string
  listStyle: ReceiptListStyle
  items: ReceiptItem[]
  linkedMeta: ReceiptLinkedMeta | null
  linkedTasks: ReceiptTaskLink[]
  status: ReceiptStatus
  stackOrder: number
  alwaysOnTop: boolean
  posX: number | null
  posY: number | null
  stylePreset: ReceiptStylePreset | null
  paperColor: ReceiptPaperColor | null
  tapeStyle: ReceiptTapeStyle | null
  paperWidth: ReceiptPaperWidth | null
  fontFamily: ReceiptFontFamily | null
  fontSize: ReceiptFontSize | null
  showTimestamp: boolean
  showBarcode: boolean
  archiveEffect: ReceiptArchiveEffect | null
  syncedToCalendarAt: string | null
  archivedAt: string | null
  deletedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface ReceiptPrefs {
  printerPinnedToDesktop: boolean
  showDesktopStack: boolean
  printerPosX: number | null
  printerPosY: number | null
  followSkin: boolean
  housingColor: ReceiptHousingColor
  paperColor: ReceiptPaperColor
  stylePreset: ReceiptStylePreset
  fontFamily: ReceiptFontFamily
  fontSize: ReceiptFontSize
  paperWidth: ReceiptPaperWidth
  defaultTape: ReceiptTapeStyle
  showTimestamp: boolean
  showBarcode: boolean
  archiveEffect: ReceiptArchiveEffect
  soundEnabled: boolean
  maxOpenDesktopReceipts: number
}

export interface CreateReceiptPayload {
  kind: ReceiptKind
  projectId: number
  noteDate: string
  title: string
  listStyle?: ReceiptListStyle
  items?: ReceiptItem[]
  linkedMeta?: ReceiptLinkedMeta | null
  linkedTasks?: ReceiptTaskLink[]
  stylePreset?: ReceiptStylePreset | null
  paperColor?: ReceiptPaperColor | null
  tapeStyle?: ReceiptTapeStyle | null
  paperWidth?: ReceiptPaperWidth | null
  fontFamily?: ReceiptFontFamily | null
  fontSize?: ReceiptFontSize | null
  showTimestamp?: boolean
  showBarcode?: boolean
  posX?: number | null
  posY?: number | null
  alwaysOnTop?: boolean
}

export interface UpdateReceiptPayload {
  title?: string
  projectId?: number
  noteDate?: string
  listStyle?: ReceiptListStyle
  items?: ReceiptItem[]
  linkedMeta?: ReceiptLinkedMeta | null
  linkedTasks?: ReceiptTaskLink[]
  status?: ReceiptStatus
  stackOrder?: number
  alwaysOnTop?: boolean
  posX?: number | null
  posY?: number | null
  stylePreset?: ReceiptStylePreset | null
  paperColor?: ReceiptPaperColor | null
  tapeStyle?: ReceiptTapeStyle | null
  paperWidth?: ReceiptPaperWidth | null
  fontFamily?: ReceiptFontFamily | null
  fontSize?: ReceiptFontSize | null
  showTimestamp?: boolean
  showBarcode?: boolean
  archiveEffect?: ReceiptArchiveEffect | null
  syncedToCalendarAt?: string | null
  archivedAt?: string | null
}

export interface ReceiptPrinterPresetPayload {
  mode?: ReceiptKind
  sourceType?: 'today' | 'date' | 'scope' | 'singleTask'
  date?: string
  taskId?: number
}

export type ReceiptPngSaveResult =
  | { status: 'saved'; path: string }
  | { status: 'cancelled' }

export const RECEIPT_PREFS_KEY = 'receiptPrefs'

export const DEFAULT_RECEIPT_PREFS: ReceiptPrefs = {
  printerPinnedToDesktop: false,
  showDesktopStack: true,
  printerPosX: null,
  printerPosY: null,
  followSkin: true,
  housingColor: 'silver',
  paperColor: 'white',
  stylePreset: 'retro-pos',
  fontFamily: 'mono',
  fontSize: 'md',
  paperWidth: 'standard',
  defaultTape: 'washi-cream',
  showTimestamp: true,
  showBarcode: true,
  archiveEffect: 'crumple',
  soundEnabled: true,
  maxOpenDesktopReceipts: 8,
}

export const RECEIPT_STYLE_ORDER: ReceiptStylePreset[] = ['classic', 'retro-pos', 'craft-letterpress']

export const RECEIPT_STYLE_LABELS: Record<ReceiptStylePreset, string> = {
  classic: '经典极简',
  'retro-pos': '复古热敏',
  'craft-letterpress': '棉纸活版',
}

export const RECEIPT_ARCHIVE_EFFECT_LABELS: Record<ReceiptArchiveEffect, string> = {
  crumple: '揉成纸团',
  tear: '撕裂',
  fold: '折叠收起',
  fade: '极简淡出',
}

export const RECEIPT_HOUSING_PALETTE: Record<ReceiptHousingColor, { label: string; bg: string; ink: string }> = {
  silver: { label: '哑光白', bg: '#e8ecf2', ink: '#1d2430' },
  slate:  { label: '雾蓝灰', bg: '#cfd9e8', ink: '#1a2740' },
  walnut: { label: '胡桃木', bg: '#68462c', ink: '#fdf4e7' },
  cny:    { label: '朱砂红', bg: '#a3282c', ink: '#fff5e4' },
  ink:    { label: '铅字黑', bg: '#262522', ink: '#f2eee4' },
  vapor:  { label: '赛博紫', bg: '#3c1b68', ink: '#fff0fb' },
  mint:   { label: '复古薄荷', bg: '#b8dfd0', ink: '#16382c' },
}

export const RECEIPT_PAPER_PALETTE: Record<ReceiptPaperColor, { label: string; bg: string; ink: string; rule: string }> = {
  white:  { label: '经典白', bg: '#ffffff', ink: '#1c1d21', rule: 'rgba(28,29,33,0.22)' },
  cream:  { label: '复古米黄', bg: '#fbf3e0', ink: '#322618', rule: 'rgba(50,38,24,0.24)' },
  sakura: { label: '樱花粉', bg: '#fff0f6', ink: '#3d1c2b', rule: 'rgba(61,28,43,0.22)' },
  mint:   { label: '薄荷绿', bg: '#eefaf3', ink: '#173526', rule: 'rgba(23,53,38,0.22)' },
  sky:    { label: '淡天蓝', bg: '#eef6ff', ink: '#172c48', rule: 'rgba(23,44,72,0.22)' },
  kraft:  { label: '牛皮纸', bg: '#e8d5b5', ink: '#362614', rule: 'rgba(54,38,20,0.28)' },
  dark:   { label: '暗夜墨', bg: '#1e2027', ink: '#edf1f7', rule: 'rgba(237,241,247,0.24)' },
}

export const RECEIPT_TAPE_LABELS: Record<ReceiptTapeStyle, string> = {
  'washi-cream': '米白和纸胶带',
  'washi-grid': '浅蓝格纹胶带',
  'washi-neon': '霓虹渐变胶带',
  'stamp-red': '朱砂印章贴纸',
  'star-gold': '金色星星贴纸',
  none: '无装饰',
}

export const RECEIPT_SKIN_PRESETS: Record<Skin, {
  housingColor: ReceiptHousingColor
  paperColor: ReceiptPaperColor
  defaultTape: ReceiptTapeStyle
  stylePreset: ReceiptStylePreset
}> = {
  minimal:     { housingColor: 'silver', paperColor: 'white',  defaultTape: 'washi-cream', stylePreset: 'classic' },
  neu:         { housingColor: 'slate',  paperColor: 'sky',    defaultTape: 'washi-grid',  stylePreset: 'classic' },
  'warm-wood': { housingColor: 'walnut', paperColor: 'cream',  defaultTape: 'washi-cream', stylePreset: 'craft-letterpress' },
  cny:         { housingColor: 'cny',    paperColor: 'cream',  defaultTape: 'stamp-red',   stylePreset: 'craft-letterpress' },
  press:       { housingColor: 'ink',    paperColor: 'kraft',  defaultTape: 'none',        stylePreset: 'retro-pos' },
  vapor:       { housingColor: 'vapor',  paperColor: 'sakura', defaultTape: 'washi-neon',  stylePreset: 'retro-pos' },
}

export function normalizeReceiptPrefs(raw: Partial<ReceiptPrefs> | null | undefined): ReceiptPrefs {
  const merged = { ...DEFAULT_RECEIPT_PREFS, ...(raw ?? {}) }
  merged.showDesktopStack = raw?.showDesktopStack === undefined ? true : Boolean(raw.showDesktopStack)
  merged.followSkin = raw?.followSkin === undefined ? true : Boolean(raw.followSkin)
  merged.maxOpenDesktopReceipts = Math.min(12, Math.max(4, Math.round(Number(merged.maxOpenDesktopReceipts) || 8)))
  return merged
}

export function resolveReceiptAppearance(skin: Skin, prefs: ReceiptPrefs, receipt?: Partial<ReceiptNote>) {
  const skinPreset = RECEIPT_SKIN_PRESETS[skin] ?? RECEIPT_SKIN_PRESETS.minimal
  const housingColor = prefs.followSkin ? skinPreset.housingColor : prefs.housingColor
  const basePaper = prefs.followSkin ? skinPreset.paperColor : prefs.paperColor
  const baseTape = prefs.followSkin ? skinPreset.defaultTape : prefs.defaultTape
  const baseStyle = prefs.followSkin ? skinPreset.stylePreset : prefs.stylePreset
  return {
    housingColor,
    paperColor: receipt?.paperColor ?? basePaper,
    tapeStyle: receipt?.tapeStyle ?? baseTape,
    stylePreset: receipt?.stylePreset ?? baseStyle,
    paperWidth: receipt?.paperWidth ?? prefs.paperWidth,
    fontFamily: receipt?.fontFamily ?? prefs.fontFamily,
    fontSize: receipt?.fontSize ?? prefs.fontSize,
  }
}

export function receiptCardOuterWidth(width: ReceiptPaperWidth): number {
  if (width === 'narrow') return 284
  if (width === 'wide') return 366
  return 324
}

export function receiptPaperInnerWidth(width: ReceiptPaperWidth): number {
  if (width === 'narrow') return 236
  if (width === 'wide') return 318
  return 276
}

/** 自由小票全部完成后写入对应项目与日期的日历任务映射（纯函数，便于单测） */
export function buildFreeformCalendarPayloads(receipt: ReceiptNote): CreateTaskPayload[] {
  const doneItems = receipt.items.filter((i) => i.done && i.text.trim())
  const title = receipt.title.trim()
  if (title && doneItems.length > 0) {
    return [{
      projectId: receipt.projectId,
      title,
      dueDate: receipt.noteDate,
      priority: 'none',
      subtasks: doneItems.map((i) => i.text.trim()),
    }]
  }
  if (doneItems.length > 0) {
    return doneItems.map((i) => ({
      projectId: receipt.projectId,
      title: i.text.trim(),
      dueDate: receipt.noteDate,
      priority: 'none',
    }))
  }
  if (title) {
    return [{
      projectId: receipt.projectId,
      title,
      dueDate: receipt.noteDate,
      priority: 'none',
    }]
  }
  return []
}

/** 超出桌面同屏上限时挑选需自动收进小票叠的最早小票（优先挑未置顶） */
export function selectDesktopOverflowVictim(desktopReceipts: ReceiptNote[], maxOpen: number): ReceiptNote | null {
  if (desktopReceipts.length < maxOpen) return null
  const sorted = [...desktopReceipts].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  return sorted.find((r) => !r.alwaysOnTop) ?? sorted[0] ?? null
}

/** 生成确定性条形码柱条数组 */
export function generateBarcodeBars(code: string): { totalWidth: number; bars: Array<{ x: number; w: number }> } {
  let x = 2
  const bars: Array<{ x: number; w: number }> = []
  for (let i = 0; i < code.length; i++) {
    const v = code.charCodeAt(i)
    const w1 = (v % 3) + 1
    const g1 = ((v >> 2) % 2) + 1
    const w2 = ((v >> 3) % 2) + 1
    bars.push({ x, w: w1 })
    x += w1 + g1
    bars.push({ x, w: w2 })
    x += w2 + 1.5
  }
  return { totalWidth: Math.max(x + 2, 120), bars }
}

export function isFreeformReceiptCompleted(receipt: ReceiptNote): boolean {
  return receipt.kind === 'freeform' && receipt.items.length > 0 && receipt.items.every((i) => i.done)
}

export function findMissingLinkedTasks(receipt: ReceiptNote, dayTasks: Task[]): Task[] {
  if (receipt.kind !== 'linked') return []
  const linkedSet = new Set(receipt.linkedTasks.map((l) => `${l.taskId}:${l.occurrenceDate}`))
  return dayTasks.filter((t) => !t.isCompleted && !t.isFailed && !linkedSet.has(`${t.id}:${t.dueDate}`))
}

export interface ReceiptCardCloseFlowDeps {
  isDesktopRuntime: boolean
  showDesktopStack: boolean
  animateCardToStack: (id: number) => Promise<void>
  waitMs: (ms: number) => Promise<void>
  updateReceipt: (id: number, patch: UpdateReceiptPayload) => Promise<unknown>
  deleteReceipt: (id: number) => Promise<void>
  syncStackWindow: (visible: boolean) => Promise<void>
  notifyStackCatch: (id: number) => Promise<void>
  refresh: () => Promise<void>
  closeCardWindow: (id: number) => Promise<void>
}

/**
 * 收进小票叠的严格时序：必须先写库并向小票叠/主窗广播完通知，最后才能关闭卡片窗。
 * 否则当卡片窗自身发起收拢时，提前 closeCardWindow 会直接销毁当前 WebView，导致写库与广播被截断。
 */
export async function runMoveToStackFlow(
  id: number,
  opts: { skipCardAnim?: boolean } | undefined,
  deps: ReceiptCardCloseFlowDeps,
): Promise<void> {
  if (deps.isDesktopRuntime && !opts?.skipCardAnim) {
    await deps.animateCardToStack(id).catch(() => {})
    await deps.waitMs(300)
  }
  await deps.updateReceipt(id, { status: 'stacked', alwaysOnTop: false })
  if (deps.isDesktopRuntime) {
    await deps.syncStackWindow(deps.showDesktopStack).catch(() => {})
    if (deps.showDesktopStack) {
      await deps.notifyStackCatch(id).catch(() => {})
    }
  }
  await deps.refresh()
  if (deps.isDesktopRuntime) {
    await deps.closeCardWindow(id).catch(() => {})
  }
}

/** 归档小票的严格时序：先落库与广播，最后再关闭卡片窗（避免卡片窗自毁截断写库/推送） */
export async function runArchiveReceiptFlow(
  id: number,
  effect: ReceiptArchiveEffect,
  archivedAt: string,
  deps: ReceiptCardCloseFlowDeps,
): Promise<void> {
  await deps.updateReceipt(id, {
    status: 'archived',
    alwaysOnTop: false,
    archiveEffect: effect,
    archivedAt,
  })
  if (deps.isDesktopRuntime) {
    await deps.syncStackWindow(deps.showDesktopStack).catch(() => {})
  }
  await deps.refresh()
  if (deps.isDesktopRuntime) {
    await deps.closeCardWindow(id).catch(() => {})
  }
}

/** 删除小票的严格时序：先删库与广播，最后再关闭卡片窗 */
export async function runDeleteReceiptFlow(
  id: number,
  deps: ReceiptCardCloseFlowDeps,
): Promise<void> {
  await deps.deleteReceipt(id)
  if (deps.isDesktopRuntime) {
    await deps.syncStackWindow(deps.showDesktopStack).catch(() => {})
  }
  await deps.refresh()
  if (deps.isDesktopRuntime) {
    await deps.closeCardWindow(id).catch(() => {})
  }
}
