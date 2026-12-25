import { IPC } from '@shared/ipc-channels'
import type {
  Task, CreateTaskPayload, UpdateTaskPayload, SubtaskPatchItem,
  CheckinDefinition, CheckinEntry, CreateCheckinDefPayload, UpsertCheckinEntryPayload,
  DailyNote, CompletionStats, TrendPoint, StreakData, WidgetPrefs, TimeRange,
  Company, Project, ProjectPatch, WorkspaceScope,
} from '@shared/types'
import type {
  TaskExportOptions, TaskExportSnapshot, TaskPdfRequest, TaskPdfResult,
} from '@/lib/task-export-model'
import type {
  CreateReceiptPayload, ReceiptNote, ReceiptPngSaveResult, ReceiptPrefs,
  ReceiptPrinterPresetPayload, UpdateReceiptPayload,
} from '@/lib/receipts'

// 类型化的 invoke 封装
function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  return window.electronAPI.invoke(channel as never, ...args) as Promise<T>
}

// ==================== 工作区 API ====================
export const projectsApi = {
  listCompanies: () => invoke<Company[]>(IPC.COMPANIES_LIST),
  createCompany: (name: string) => invoke<Company>(IPC.COMPANIES_CREATE, name),
  renameCompany: (id: number, name: string) => invoke<Company>(IPC.COMPANIES_RENAME, id, name),
  list: () => invoke<Project[]>(IPC.PROJECTS_LIST),
  create: (name: string, companyId: number) => invoke<Project>(IPC.PROJECTS_CREATE, name, companyId),
  update: (id: number, patch: ProjectPatch) => invoke<Project>(IPC.PROJECTS_UPDATE, id, patch),
  getSelection: () => invoke<WorkspaceScope>(IPC.PROJECTS_GET_SELECTION),
  select: (scope: WorkspaceScope) => invoke<void>(IPC.PROJECTS_SELECT, scope),
}

// ==================== 任务 API ====================
export const tasksApi = {
  list: (start: string, end: string, scope?: WorkspaceScope) =>
    invoke<Task[]>(IPC.TASKS_LIST, { start, end, scope }),
  create: (payload: CreateTaskPayload) =>
    invoke<Task>(IPC.TASKS_CREATE, payload),
  update: (id: number, patch: UpdateTaskPayload) =>
    invoke<Task>(IPC.TASKS_UPDATE, id, patch),
  updateOccurrence: (taskId: number, date: string, patch: { isCompleted?: boolean; isFailed?: boolean }) =>
    invoke<void>(IPC.TASKS_UPDATE_OCCURRENCE, taskId, date, patch),
  delete: (id: number) =>
    invoke<void>(IPC.TASKS_DELETE, id),
  skipOccurrence: (taskId: number, date: string) =>
    invoke<void>(IPC.TASKS_SKIP_OCCURRENCE, taskId, date),
  deleteFromDate: (taskId: number, date: string) =>
    invoke<void>(IPC.TASKS_DELETE_FROM_DATE, taskId, date),
  deleteBeforeDate: (taskId: number, date: string) =>
    invoke<void>(IPC.TASKS_DELETE_BEFORE_DATE, taskId, date),
  detachOccurrence: (taskId: number, date: string, patch: { projectId?: number; title?: string; priority?: string; notes?: string; subtasks?: SubtaskPatchItem[] }) =>
    invoke<Task>(IPC.TASKS_DETACH_OCCURRENCE, taskId, date, patch),
  splitFromDate: (taskId: number, date: string, patch: { projectId?: number; title?: string; priority?: string; notes?: string; recurrenceEnd?: string; subtasks?: SubtaskPatchItem[] }) =>
    invoke<Task>(IPC.TASKS_SPLIT_FROM_DATE, taskId, date, patch),
  toggleSubtask: (subtaskId: number, date: string, isCompleted: boolean) =>
    invoke<void>(IPC.SUBTASKS_TOGGLE, subtaskId, date, isCompleted),
  updateSubtasks: (taskId: number, items: { id?: number; title: string }[]) =>
    invoke<void>(IPC.SUBTASKS_UPDATE, taskId, items),
  listDeleted: (scope?: WorkspaceScope) => invoke<Task[]>(IPC.TASKS_LIST_DELETED, scope),
  restore: (id: number) => invoke<Task>(IPC.TASKS_RESTORE, id),
  purgeTrashed: (id: number) => invoke<void>(IPC.TASKS_PURGE_TRASHED, id),
  emptyTrash: (scope?: WorkspaceScope) => invoke<void>(IPC.TASKS_EMPTY_TRASH, scope),
  /** 全量只读导出快照；参数固定为一个 options 对象。 */
  exportSnapshot: (options: TaskExportOptions) =>
    invoke<TaskExportSnapshot>(IPC.TASKS_EXPORT_SNAPSHOT, options),
}

// ==================== 打卡 API ====================
export const checkinsApi = {
  listDefs: () =>
    invoke<CheckinDefinition[]>(IPC.CHECKINS_LIST_DEFS),
  createDef: (payload: CreateCheckinDefPayload) =>
    invoke<CheckinDefinition>(IPC.CHECKINS_CREATE_DEF, payload),
  updateDef: (id: number, patch: Partial<CreateCheckinDefPayload>) =>
    invoke<CheckinDefinition>(IPC.CHECKINS_UPDATE_DEF, id, patch),
  archiveDef: (id: number) =>
    invoke<void>(IPC.CHECKINS_ARCHIVE_DEF, id),
  deleteCheckinDef: (id: number, date: string, scope: 'this' | 'before' | 'future') =>
    invoke<void>(IPC.CHECKINS_DELETE_DEF, id, date, scope),
  reorderDefs: (orderedIds: number[]) =>
    invoke<void>(IPC.CHECKINS_REORDER_DEFS, orderedIds),
  getEntries: (start: string, end: string) =>
    invoke<CheckinEntry[]>(IPC.CHECKINS_GET_ENTRIES, { start, end }),
  upsertEntry: (payload: UpsertCheckinEntryPayload) =>
    invoke<CheckinEntry>(IPC.CHECKINS_UPSERT_ENTRY, payload),
}

// ==================== 备注 API ====================
export const notesApi = {
  get: (date: string) =>
    invoke<DailyNote | null>(IPC.NOTES_GET, date),
  upsert: (date: string, content: string) =>
    invoke<DailyNote>(IPC.NOTES_UPSERT, date, content),
}

// ==================== 统计 API ====================
export const analyticsApi = {
  completion: (range: TimeRange, scope?: WorkspaceScope) =>
    invoke<CompletionStats>(IPC.ANALYTICS_COMPLETION, range, scope),
  numericTrend: (defId: number, range: TimeRange) =>
    invoke<TrendPoint[]>(IPC.ANALYTICS_NUMERIC_TREND, defId, range),
  streakSummary: (scope?: WorkspaceScope) =>
    invoke<StreakData>(IPC.ANALYTICS_STREAK_SUMMARY, scope),
  taskTrend: (range: TimeRange, scope?: WorkspaceScope) =>
    invoke<import('@shared/types').TaskTrendStats[]>(IPC.ANALYTICS_TASK_TREND, range, scope),
}

// ==================== 成就 API ====================
export const achievementsApi = {
  list: () => invoke<Array<{
    id: number; key: string; title: string; description: string; icon: string;
    earned: boolean; earnedAt: string | null
  }>>(IPC.ACHIEVEMENTS_LIST),
}

// ==================== 系统 API ====================
export const systemApi = {
  getWidgetPrefs: () => invoke<WidgetPrefs>(IPC.SYSTEM_GET_WIDGET_PREFS),
  saveWidgetPrefs: (prefs: Partial<WidgetPrefs>) => invoke<void>(IPC.SYSTEM_SAVE_WIDGET_PREFS, prefs),
  setAlwaysOnTop: (v: boolean) => invoke<void>(IPC.SYSTEM_SET_ALWAYS_ON_TOP, v),
  setOpacity: (v: number) => invoke<void>(IPC.SYSTEM_SET_OPACITY, v),
  toggleAutoLaunch: (v: boolean) => invoke<void>(IPC.SYSTEM_TOGGLE_AUTO_LAUNCH, v),
  getAutoLaunch: () => invoke<boolean>(IPC.SYSTEM_GET_AUTO_LAUNCH),
  getAppVersion: () => invoke<string>(IPC.SYSTEM_GET_VERSION),
  getTheme: () => invoke<string>(IPC.SYSTEM_GET_THEME),
  setTheme: (theme: string) => invoke<void>(IPC.SYSTEM_SET_THEME, theme),
  getSkin: () => invoke<string>(IPC.SYSTEM_GET_SKIN),
  setSkin: (skin: string) => invoke<void>(IPC.SYSTEM_SET_SKIN, skin),
  showWidget: () => invoke<void>(IPC.SYSTEM_SHOW_WIDGET),
  hideWidget: () => invoke<void>(IPC.SYSTEM_HIDE_WIDGET),
  minimizeToTray: () => invoke<void>(IPC.SYSTEM_MINIMIZE_TO_TRAY),
  showMainWindow: () => invoke<void>(IPC.SYSTEM_SHOW_MAIN_WINDOW),
  quit: () => invoke<void>(IPC.SYSTEM_QUIT),
  toggleFullscreen: () => invoke<void>(IPC.SYSTEM_TOGGLE_FULLSCREEN),
  zoomIn: () => invoke<void>(IPC.SYSTEM_ZOOM_IN),
  zoomOut: () => invoke<void>(IPC.SYSTEM_ZOOM_OUT),
  zoomReset: () => invoke<void>(IPC.SYSTEM_ZOOM_RESET),
  /** 桌面原生保存 PDF；浏览器环境由 ipc-bridge 返回明确的不可用错误。 */
  exportTaskPdf: (request: TaskPdfRequest) =>
    invoke<TaskPdfResult>(IPC.SYSTEM_EXPORT_TASK_PDF, request),
}

// ==================== 桌面小票 API ====================
export const receiptsApi = {
  list: () => invoke<ReceiptNote[]>(IPC.RECEIPTS_LIST),
  get: (id: number) => invoke<ReceiptNote | null>(IPC.RECEIPTS_GET, id),
  create: (payload: CreateReceiptPayload) => invoke<ReceiptNote>(IPC.RECEIPTS_CREATE, payload),
  update: (id: number, patch: UpdateReceiptPayload) => invoke<ReceiptNote | null>(IPC.RECEIPTS_UPDATE, id, patch),
  delete: (id: number) => invoke<void>(IPC.RECEIPTS_DELETE, id),
  commitFreeformToCalendar: (id: number) =>
    invoke<{ receipt: ReceiptNote | null; createdCount: number }>(IPC.RECEIPTS_COMMIT_FREEFORM_TO_CALENDAR, id),
  getPrefs: () => invoke<ReceiptPrefs>(IPC.RECEIPTS_GET_PREFS),
  savePrefs: (patch: Partial<ReceiptPrefs>) => invoke<ReceiptPrefs>(IPC.RECEIPTS_SAVE_PREFS, patch),
  togglePrinter: () => invoke<void>(IPC.SYSTEM_RECEIPT_TOGGLE_PRINTER),
  showPrinter: (preset?: ReceiptPrinterPresetPayload) => invoke<void>(IPC.SYSTEM_RECEIPT_SHOW_PRINTER, preset),
  takePrinterPreset: () => invoke<string | null>(IPC.SYSTEM_RECEIPT_TAKE_PRINTER_PRESET),
  hidePrinter: () => invoke<void>(IPC.SYSTEM_RECEIPT_HIDE_PRINTER),
  setPrinterPinned: (pinned: boolean) => invoke<void>(IPC.SYSTEM_RECEIPT_SET_PRINTER_PINNED, pinned),
  openCardWindow: (args: { id: number; width: number; height: number; posX: number | null; posY: number | null; alwaysOnTop: boolean }) =>
    invoke<void>(IPC.SYSTEM_RECEIPT_OPEN_CARD, args),
  closeCardWindow: (id: number) => invoke<void>(IPC.SYSTEM_RECEIPT_CLOSE_CARD, id),
  setCardTop: (id: number, alwaysOnTop: boolean) => invoke<void>(IPC.SYSTEM_RECEIPT_SET_CARD_TOP, id, alwaysOnTop),
  syncStackWindow: (visible: boolean) => invoke<void>(IPC.SYSTEM_RECEIPT_SYNC_STACK, visible),
  setStackExpanded: (expanded: boolean) => invoke<void>(IPC.SYSTEM_RECEIPT_SET_STACK_EXPANDED, expanded),
  animateCardToStack: (id: number) => invoke<void>(IPC.SYSTEM_RECEIPT_ANIMATE_TO_STACK, id),
  notifyStackCatch: (id: number) => invoke<void>(IPC.SYSTEM_RECEIPT_NOTIFY_STACK_CATCH, id),
  toggleAllDesktop: () => invoke<void>(IPC.SYSTEM_RECEIPT_TOGGLE_ALL_DESKTOP),
  savePng: (base64Png: string, defaultFileName: string) =>
    invoke<ReceiptPngSaveResult>(IPC.SYSTEM_RECEIPT_SAVE_PNG, { base64Png, defaultFileName }),
}
