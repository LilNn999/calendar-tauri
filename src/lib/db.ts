import Database from "@tauri-apps/plugin-sql";
import { invoke as invokeCore } from "@tauri-apps/api/core";
import {
  ALL_WORKSPACE_SCOPE, DEFAULT_COMPANY_ID, DEFAULT_COMPANY_NAME, DEFAULT_PROJECT_ID, DEFAULT_PROJECT_NAME,
  PROJECT_SELECTION_KEY, WORKSPACE_SCOPE_KEY, isEntityId, isWorkspaceScope, nameKey,
  normalizeCompanyName, normalizeProjectName, projectIdsInScope, requireWorkspaceScope, taskScopeSql,
} from "@/lib/projects";
import { migrateCompanies, migrateProjects } from "@/lib/project-migration";
import rebuildProjects from "./projects-v4-rebuild.sql?raw";
import finalizeCompanies from "./projects-v4-finalize.sql?raw";
import { matchesRecurrence } from "@/lib/task-recurrence";
import {
  addDays, eachDayOfInterval, format, isAfter, isBefore,
  parseISO, subDays,
} from "date-fns";
import type {
  CheckinDefinition, CheckinEntry, CreateCheckinDefPayload, CreateTaskPayload,
  DailyNote, Priority, RecurrenceType, StreakData, Subtask, SubtaskPatchItem, Task,
  TimeRange, TrendPoint, UpdateTaskPayload, UpsertCheckinEntryPayload,
  Company, Project, ProjectPatch, WorkspaceScope,
} from "@/shared/types";
import {
  buildTaskExportSnapshot,
  resolveTaskExportScope,
  type TaskExportOptions,
  type TaskExportSnapshot,
} from "@/lib/task-export-model";
import { readTaskExportRaw } from "@/lib/task-export-query";
import { migrateReceiptsV5 } from "@/lib/receipt-migration";
import {
  buildFreeformCalendarPayloads,
  type CreateReceiptPayload,
  type ReceiptNote,
  type UpdateReceiptPayload,
} from "@/lib/receipts";
import {
  sqliteCreateReceipt,
  sqliteDeleteReceipt,
  sqliteGetReceipt,
  sqliteListReceipts,
  sqliteUpdateReceipt,
} from "@/lib/receipt-db";

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export interface TaskListItem extends Task {
  isRecurring?: boolean;
  subtasks: (Subtask & { isCompleted: boolean })[];
}

export interface TaskOccurrenceRow {
  id: number;
  taskId: number;
  date: string;
  isCompleted: boolean;
  isFailed: boolean;
  isSkipped: boolean;
}

export interface SubtaskOccurrenceRow {
  id: number;
  subtaskId: number;
  date: string;
  isCompleted: boolean;
}

export interface TaskListRaw {
  tasks: Task[];
  occurrences: TaskOccurrenceRow[];
  subtasks: Subtask[];
  subtaskOccurrences: SubtaskOccurrenceRow[];
}

function nowIso(): string {
  return new Date().toISOString();
}

function todayStr(): string {
  return format(new Date(), "yyyy-MM-dd");
}

// 循环匹配规则已提取到 task-recurrence.ts，这里重新导出以保持既有导入入口不变。
export { matchesRecurrence } from "@/lib/task-recurrence";

function expandRecurringTasks(
  tasks: Task[],
  occurrenceMap: Map<string, { isCompleted: boolean; isFailed: boolean; isSkipped: boolean }>,
  rangeStart: string,
  rangeEnd: string,
): Task[] {
  const result: Task[] = [];
  const today = todayStr();
  for (const task of tasks) {
    if (!task.recurrenceType) {
      result.push(task);
      continue;
    }
    const start = parseISO(task.dueDate);
    const end = task.recurrenceEnd ? parseISO(task.recurrenceEnd) : null;
    const rangeFrom = parseISO(rangeStart);
    const rangeTo = parseISO(rangeEnd);
    const expandFrom = isAfter(start, rangeFrom) ? start : rangeFrom;
    const expandTo = end && isBefore(end, rangeTo) ? end : rangeTo;
    if (isAfter(expandFrom, expandTo)) continue;
    for (const day of eachDayOfInterval({ start: expandFrom, end: expandTo })) {
      if (!matchesRecurrence(day, start, task.recurrenceType)) continue;
      const dateStr = format(day, "yyyy-MM-dd");
      const occ = occurrenceMap.get(`${task.id}:${dateStr}`);
      if (occ?.isSkipped) continue;
      result.push({
        ...task,
        dueDate: dateStr,
        isCompleted: occ?.isCompleted ?? false,
        isFailed: occ?.isFailed ?? (dateStr < today && !occ?.isCompleted),
        isRecurring: true,
      });
    }
  }
  return result;
}
function buildTaskList(raw: TaskListRaw, rangeStart: string, rangeEnd: string): TaskListItem[] {
  const occurrenceMap = new Map(raw.occurrences.map((o) => [`${o.taskId}:${o.date}`, { isCompleted: o.isCompleted, isFailed: o.isFailed, isSkipped: o.isSkipped }]));
  const subtasksByTask = new Map<number, Subtask[]>();
  for (const s of raw.subtasks) {
    const list = subtasksByTask.get(s.taskId) ?? [];
    list.push(s);
    subtasksByTask.set(s.taskId, list);
  }
  const subtaskOccMap = new Map(raw.subtaskOccurrences.map((o) => [`${o.subtaskId}:${o.date}`, o.isCompleted]));
  return expandRecurringTasks(raw.tasks, occurrenceMap, rangeStart, rangeEnd).map((t) => ({
    ...t,
    // 完成母任务时只联动展示；刷新/切换项目也保持一致，取消完成后仍读取子任务真实记录。
    subtasks: (subtasksByTask.get(t.id) ?? []).map((s) => ({ ...s, isCompleted: t.isCompleted || (subtaskOccMap.get(`${s.id}:${t.dueDate}`) ?? false) })),
  }));
}

export function getDateRange(range: TimeRange): { start: string; end: string } {
  const now = new Date();
  const today = format(now, "yyyy-MM-dd");
  switch (range) {
    case "week": {
      const dow = now.getDay();
      const daysSinceMon = dow === 0 ? 6 : dow - 1;
      const monday = new Date(now);
      monday.setDate(now.getDate() - daysSinceMon);
      return { start: format(monday, "yyyy-MM-dd"), end: today };
    }
    case "month": {
      const first = new Date(now.getFullYear(), now.getMonth(), 1);
      return { start: format(first, "yyyy-MM-dd"), end: today };
    }
    case "quarter": {
      const m = now.getMonth() - 2;
      const y = now.getFullYear() + (m < 0 ? -1 : 0);
      const first = new Date(y, ((m % 12) + 12) % 12, 1);
      return { start: format(first, "yyyy-MM-dd"), end: today };
    }
    case "year": {
      const first = new Date(now.getFullYear(), 0, 1);
      return { start: format(first, "yyyy-MM-dd"), end: today };
    }
  }
}

function expandRecurringStats(
  task: { id: number; dueDate: string; recurrenceType: string | null; recurrenceEnd: string | null },
  occMap: Map<string, { isCompleted: boolean; isFailed: boolean; isSkipped: boolean }>,
  rangeStart: string,
  rangeEnd: string,
  today: string,
): Array<{ date: string; isCompleted: boolean; isFailed: boolean }> {
  const result: Array<{ date: string; isCompleted: boolean; isFailed: boolean }> = [];
  if (!task.recurrenceType) return result;
  const taskStart = parseISO(task.dueDate);
  const taskEnd = task.recurrenceEnd ? parseISO(task.recurrenceEnd) : null;
  const from = parseISO(rangeStart);
  const to = parseISO(rangeEnd);
  const expandFrom = isAfter(taskStart, from) ? taskStart : from;
  const expandTo = taskEnd && isBefore(taskEnd, to) ? taskEnd : to;
  if (isAfter(expandFrom, expandTo)) return result;
  for (const day of eachDayOfInterval({ start: expandFrom, end: expandTo })) {
    if (!matchesRecurrence(day, taskStart, task.recurrenceType)) continue;
    const dateStr = format(day, "yyyy-MM-dd");
    const occ = occMap.get(`${task.id}:${dateStr}`);
    if (occ?.isSkipped) continue;
    const isCompleted = occ?.isCompleted ?? false;
    const isFailed = occ?.isFailed ?? (dateStr < today && !isCompleted);
    result.push({ date: dateStr, isCompleted, isFailed });
  }
  return result;
}

export interface Db {
  listCompanies(): Promise<Company[]>;
  createCompany(name: string): Promise<Company>;
  renameCompany(id: number, name: string): Promise<Company>;
  listProjects(): Promise<Project[]>;
  createProject(name: string, companyId?: number): Promise<Project>;
  updateProject(id: number, patch: ProjectPatch): Promise<Project>;
  getWorkspaceScope(): Promise<WorkspaceScope>;
  setWorkspaceScope(scope: WorkspaceScope): Promise<void>;
  listTasks(start: string, end: string, scope?: WorkspaceScope): Promise<TaskListItem[]>;
  /** 只读导出快照：按工作区范围筛选各月份的未完成任务。 */
  getTaskExportSnapshot(options: TaskExportOptions): Promise<TaskExportSnapshot>;
  createTask(payload: CreateTaskPayload): Promise<Task>;
  updateTask(id: number, patch: UpdateTaskPayload): Promise<Task>;
  updateOccurrence(taskId: number, date: string, patch: { isCompleted?: boolean; isFailed?: boolean }): Promise<void>;
  deleteTask(id: number): Promise<void>;
  markFailed(ids: number[]): Promise<void>;
  skipOccurrence(taskId: number, date: string): Promise<void>;
  deleteFromDate(taskId: number, date: string): Promise<void>;
  deleteBeforeDate(taskId: number, date: string): Promise<void>;
  detachOccurrence(taskId: number, date: string, patch: { projectId?: number; title?: string; priority?: Priority; notes?: string; subtasks?: SubtaskPatchItem[] }): Promise<Task | null>;
  splitFromDate(taskId: number, date: string, patch: { projectId?: number; title?: string; priority?: Priority; notes?: string; recurrenceEnd?: string; subtasks?: SubtaskPatchItem[] }): Promise<Task | null>;
  toggleSubtask(subtaskId: number, date: string, isCompleted: boolean): Promise<void>;
  updateSubtasks(taskId: number, items: { id?: number; title: string }[]): Promise<void>;
  listDeleted(scope?: WorkspaceScope): Promise<Task[]>;
  restore(id: number): Promise<Task>;
  purgeTrashed(id: number): Promise<void>;
  emptyTrash(scope?: WorkspaceScope): Promise<void>;
  listCheckinDefs(): Promise<CheckinDefinition[]>;
  createCheckinDef(payload: CreateCheckinDefPayload): Promise<CheckinDefinition>;
  updateCheckinDef(id: number, patch: Partial<CreateCheckinDefPayload>): Promise<CheckinDefinition>;
  archiveCheckinDef(id: number): Promise<void>;
  /** 循环打卡按范围删除：this=仅跳过该日，before=该日及此前（startDate 前移，覆盖为空则归档），future=该日及之后（endDate 前移，覆盖为空则归档） */
  deleteCheckinDef(id: number, date: string, scope: "this" | "before" | "future"): Promise<void>;
  reorderCheckinDefs(orderedIds: number[]): Promise<void>;
  getCheckinEntries(start: string, end: string): Promise<CheckinEntry[]>;
  upsertCheckinEntry(payload: UpsertCheckinEntryPayload): Promise<CheckinEntry>;
  getNote(date: string): Promise<DailyNote | null>;
  upsertNote(date: string, content: string): Promise<DailyNote>;
  completion(range: TimeRange, scope?: WorkspaceScope): Promise<import("@/shared/types").CompletionStats>;
  numericTrend(defId: number, range: TimeRange): Promise<TrendPoint[]>;
  streakSummary(scope?: WorkspaceScope): Promise<StreakData>;
  taskTrend(range: TimeRange, scope?: WorkspaceScope): Promise<import("@/shared/types").TaskTrendStats[]>;
  listAchievements(): Promise<Array<{ id: number; key: string; title: string; description: string; icon: string; earned: boolean; earnedAt: string | null }>>;
  checkAndUnlockAchievements(): Promise<Array<{ id: number; key: string; title: string; description: string; icon: string; earned: boolean; earnedAt: string | null }>>;
  listReceipts(): Promise<ReceiptNote[]>;
  getReceipt(id: number): Promise<ReceiptNote | null>;
  createReceipt(payload: CreateReceiptPayload): Promise<ReceiptNote>;
  updateReceipt(id: number, patch: UpdateReceiptPayload): Promise<ReceiptNote | null>;
  deleteReceipt(id: number): Promise<void>;
  commitFreeformReceiptToCalendar(id: number): Promise<{ receipt: ReceiptNote | null; createdCount: number }>;
  getSetting<T>(key: string, fallback: T): Promise<T>;
  setSetting(key: string, value: unknown): Promise<void>;
  dbInfo(): string;
}

type SqlRow = Record<string, unknown>;

function mapTask(r: SqlRow): Task {
  return {
    id: r.id as number,
    projectId: r.projectId as number,
    title: r.title as string,
    priority: r.priority as Priority,
    dueDate: r.dueDate as string,
    isCompleted: Boolean(r.isCompleted),
    isFailed: Boolean(r.isFailed),
    completedAt: (r.completedAt as string) ?? null,
    notes: (r.notes as string) ?? null,
    recurrenceType: (r.recurrenceType as RecurrenceType) ?? null,
    recurrenceEnd: (r.recurrenceEnd as string) ?? null,
    deletedAt: (r.deletedAt as string) ?? null,
    createdAt: r.createdAt as string,
    updatedAt: r.updatedAt as string,
  };
}

function mapDef(r: SqlRow): CheckinDefinition {
  let skipDates: string[] | undefined;
  try {
    const parsed = r.skipDates ? JSON.parse(r.skipDates as string) : null;
    if (Array.isArray(parsed)) skipDates = parsed;
  } catch {
    skipDates = undefined;
  }
  return {
    id: r.id as number,
    name: r.name as string,
    type: r.type as CheckinDefinition["type"],
    unit: (r.unit as string) ?? null,
    sortOrder: r.sortOrder as number,
    archivedAt: (r.archivedAt as string) ?? null,
    startDate: (r.startDate as string) ?? null,
    endDate: (r.endDate as string) ?? null,
    frequency: (r.frequency as CheckinDefinition["frequency"]) ?? null,
    skipDates,
    createdAt: r.createdAt as string,
  };
}

function mapEntry(r: SqlRow): CheckinEntry {
  return { id: r.id as number, definitionId: r.definitionId as number, entryDate: r.entryDate as string, value: r.value as string, updatedAt: r.updatedAt as string };
}

function mapNote(r: SqlRow): DailyNote {
  return { id: r.id as number, noteDate: r.noteDate as string, content: (r.content as string) ?? "", updatedAt: r.updatedAt as string };
}

function mapSubtaskRow(r: SqlRow): Subtask {
  return { id: r.id as number, taskId: r.taskId as number, title: r.title as string, sortOrder: r.sortOrder as number, createdAt: r.createdAt as string, updatedAt: r.updatedAt as string };
}

function computeStreakFrom(tasks: Pick<Task, "dueDate" | "isCompleted" | "isFailed">[]): StreakData {
  if (tasks.length === 0) return { currentStreak: 0, longestStreak: 0, lastCheckDate: null };
  const byDate: Record<string, { total: number; completed: number }> = {};
  for (const t of tasks) {
    if (!byDate[t.dueDate]) byDate[t.dueDate] = { total: 0, completed: 0 };
    byDate[t.dueDate].total++;
    if (t.isCompleted) byDate[t.dueDate].completed++;
  }
  const perfectDays = new Set(Object.entries(byDate).filter(([, v]) => v.total > 0 && v.completed === v.total).map(([d]) => d));
  let currentStreak = 0;
  let checkDate = todayStr();
  while (perfectDays.has(checkDate)) {
    currentStreak++;
    checkDate = format(subDays(parseISO(checkDate), 1), "yyyy-MM-dd");
  }
  const sortedDays = [...perfectDays].sort();
  let longestStreak = 0;
  let runLength = 0;
  let prevDate: string | null = null;
  for (const d of sortedDays) {
    if (prevDate && format(subDays(parseISO(d), 1), "yyyy-MM-dd") === prevDate) runLength++;
    else runLength = 1;
    longestStreak = Math.max(longestStreak, runLength);
    prevDate = d;
  }
  return { currentStreak, longestStreak, lastCheckDate: sortedDays[sortedDays.length - 1] ?? null };
}

const COMPANY_EXISTS_ERROR = '公司不存在，请重新选择';
const PROJECT_EXISTS_ERROR = '项目不存在，请重新选择';
const DUPLICATE_COMPANY_ERROR = '已存在同名公司，请换一个名称';
const DUPLICATE_PROJECT_ERROR = '该公司已存在同名项目，请换一个名称';

async function readWorkspaceScope(db: Db): Promise<WorkspaceScope> {
  let value = await db.getSetting<unknown>(WORKSPACE_SCOPE_KEY, undefined);
  if (value === undefined) {
    const legacy = await db.getSetting<unknown>(PROJECT_SELECTION_KEY, undefined);
    if (legacy === null) return ALL_WORKSPACE_SCOPE;
    if (isEntityId(legacy)) value = { type: 'project', projectId: legacy };
  }
  const scope = isWorkspaceScope(value) ? value : null;
  if (scope?.type === 'all') return ALL_WORKSPACE_SCOPE;
  if (scope?.type === 'company' && (await db.listCompanies()).some((company) => company.id === scope.companyId)) {
    return { type: 'company', companyId: scope.companyId };
  }
  const projects = await db.listProjects();
  if (scope?.type === 'project' && projects.some((project) => project.id === scope.projectId)) {
    return { type: 'project', projectId: scope.projectId };
  }
  const fallback = projects.find((project) => project.id === DEFAULT_PROJECT_ID) ?? projects[0];
  return fallback ? { type: 'project', projectId: fallback.id } : ALL_WORKSPACE_SCOPE;
}

async function writeWorkspaceScope(db: Db, scope: WorkspaceScope): Promise<void> {
  requireWorkspaceScope(scope);
  if (scope.type === 'company' && !(await db.listCompanies()).some((company) => company.id === scope.companyId)) {
    throw new Error(COMPANY_EXISTS_ERROR);
  }
  if (scope.type === 'project' && !(await db.listProjects()).some((project) => project.id === scope.projectId)) {
    throw new Error(PROJECT_EXISTS_ERROR);
  }
  try {
    await db.setSetting(WORKSPACE_SCOPE_KEY, scope);
  } catch (error) {
    console.error('保存工作区范围失败:', error);
    throw new Error('切换工作区失败，请稍后重试');
  }
}

export class SqliteDb implements Db {
  private db!: Database;
  private inited = false;

  async connect(onTestDataSeeded?: () => void) {
    if (this.inited) return;
    const testMode = await this.isTestDataMode();
    const database = testMode ? 'sqlite:test-calendar.db' : 'sqlite:calendar.db';
    const initialize = async () => {
      if (this.inited) return;
      this.db = await Database.load(database);
      await this.db.execute('PRAGMA busy_timeout = 5000');
      await this.migrate();
      if (testMode && await this.isMainWindow()) { // 只由主窗口写入示例数据
        try {
          if (await this.seedTestData()) onTestDataSeeded?.();
        } catch (error) {
          console.error('写入测试示例失败:', error);
        }
      } else if (!testMode) {
        try {
          await this.cleanupLegacyTestData();
        } catch (error) {
          console.error('清理旧测试数据失败:', error);
        }
      }
      this.inited = true;
    };
    // 同源窗口按库名顺序初始化，已发布的 v1–v3 迁移照常执行。
    const locks = globalThis.navigator?.locks;
    if (locks) await locks.request(`calendar-init:${database}`, initialize);
    else await initialize();
  }

  private async migrate() {
    const rows = await this.db.select<{ user_version: number }[]>("PRAGMA user_version");
    const version = rows[0]?.user_version ?? 0;
    if (version >= 5) return;
    if (version < 1) {
    const sql = `
      CREATE TABLE IF NOT EXISTS tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        priority TEXT NOT NULL DEFAULT 'none',
        dueDate TEXT NOT NULL,
        isCompleted INTEGER NOT NULL DEFAULT 0,
        isFailed INTEGER NOT NULL DEFAULT 0,
        completedAt TEXT,
        notes TEXT,
        recurrenceType TEXT,
        recurrenceEnd TEXT,
        deletedAt TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tasks_dueDate ON tasks(dueDate);
      CREATE TABLE IF NOT EXISTS task_occurrences (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        taskId INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        date TEXT NOT NULL,
        isCompleted INTEGER NOT NULL DEFAULT 0,
        isFailed INTEGER NOT NULL DEFAULT 0,
        isSkipped INTEGER NOT NULL DEFAULT 0,
        UNIQUE(taskId, date)
      );
      CREATE TABLE IF NOT EXISTS subtasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        taskId INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        sortOrder INTEGER NOT NULL DEFAULT 0,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_subtasks_taskId ON subtasks(taskId);
      CREATE TABLE IF NOT EXISTS subtask_occurrences (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        subtaskId INTEGER NOT NULL REFERENCES subtasks(id) ON DELETE CASCADE,
        date TEXT NOT NULL,
        isCompleted INTEGER NOT NULL DEFAULT 0,
        UNIQUE(subtaskId, date)
      );
      CREATE TABLE IF NOT EXISTS checkin_definitions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'boolean',
        unit TEXT,
        sortOrder INTEGER NOT NULL DEFAULT 0,
        archivedAt TEXT,
        startDate TEXT,
        endDate TEXT,
        frequency TEXT DEFAULT 'daily',
        createdAt TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS checkin_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        definitionId INTEGER NOT NULL REFERENCES checkin_definitions(id) ON DELETE CASCADE,
        entryDate TEXT NOT NULL,
        value TEXT NOT NULL DEFAULT '',
        updatedAt TEXT NOT NULL,
        UNIQUE(definitionId, entryDate)
      );
      CREATE TABLE IF NOT EXISTS daily_notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        noteDate TEXT NOT NULL UNIQUE,
        content TEXT NOT NULL DEFAULT '',
        updatedAt TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS achievement_definitions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        icon TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS earned_achievements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        definitionId INTEGER NOT NULL UNIQUE REFERENCES achievement_definitions(id) ON DELETE CASCADE,
        earnedAt TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `;
    await this.db.execute(sql);
    await this.db.execute("PRAGMA user_version = 1");
    await this.seedAchievements();
    }
    if (version < 2) {
      // v2：打卡定义新增 skipDates（循环打卡范围删除「仅此日程」）
      await this.db.execute("ALTER TABLE checkin_definitions ADD COLUMN skipDates TEXT");
      await this.db.execute("PRAGMA user_version = 2");
    }
    if (version < 3) await migrateProjects(this.db);
    if (version < 4) await migrateCompanies(this.db, { rebuild: rebuildProjects, finalize: finalizeCompanies },
      isTauri ? () => invokeCore<void>('migrate_companies') : undefined);
    if (version < 5) await migrateReceiptsV5(this.db);
  }

  async listCompanies(): Promise<Company[]> {
    try {
      return await this.db.select<Company[]>('SELECT * FROM companies ORDER BY id ASC');
    } catch (error) {
      console.error('读取公司失败:', error);
      throw new Error('无法读取公司，请稍后重试');
    }
  }

  async createCompany(name: string): Promise<Company> {
    const normalized = normalizeCompanyName(name);
    const createdAt = nowIso();
    try {
      const result = await this.db.execute('INSERT INTO companies (name, createdAt) VALUES (?, ?)', [normalized, createdAt]);
      return { id: result.lastInsertId!, name: normalized, createdAt };
    } catch (error) {
      if (String(error).includes('UNIQUE constraint failed: companies.name')) throw new Error(DUPLICATE_COMPANY_ERROR);
      console.error('新建公司失败:', error);
      throw new Error('新建公司失败，请稍后重试');
    }
  }

  async renameCompany(id: number, name: string): Promise<Company> {
    const normalized = normalizeCompanyName(name);
    if (!isEntityId(id)) throw new Error(COMPANY_EXISTS_ERROR);
    let company: Company | undefined;
    try {
      [company] = await this.db.select<Company[]>('UPDATE companies SET name = ? WHERE id = ? RETURNING *', [normalized, id]);
    } catch (error) {
      if (String(error).includes('UNIQUE constraint failed: companies.name')) throw new Error(DUPLICATE_COMPANY_ERROR);
      console.error('重命名公司失败:', error);
      throw new Error('重命名公司失败，请稍后重试');
    }
    if (!company) throw new Error(COMPANY_EXISTS_ERROR);
    return company;
  }

  async listProjects(): Promise<Project[]> {
    try {
      return await this.db.select<Project[]>('SELECT * FROM projects ORDER BY id ASC');
    } catch (error) {
      console.error('读取项目失败:', error);
      throw new Error('无法读取项目，请稍后重试');
    }
  }

  private async requireProject(projectId: number): Promise<void> {
    const projects = await this.listProjects();
    if (!projects.some((project) => project.id === projectId)) throw new Error(PROJECT_EXISTS_ERROR);
  }

  async createProject(name: string, companyId = DEFAULT_COMPANY_ID): Promise<Project> {
    const normalized = normalizeProjectName(name);
    if (!isEntityId(companyId)) throw new Error(COMPANY_EXISTS_ERROR);
    const createdAt = nowIso();
    try {
      const result = await this.db.execute('INSERT INTO projects (companyId, name, createdAt) VALUES (?, ?, ?)', [companyId, normalized, createdAt]);
      return { id: result.lastInsertId!, companyId, name: normalized, createdAt };
    } catch (error) {
      if (String(error).includes('项目所属公司不存在')) throw new Error(COMPANY_EXISTS_ERROR);
      if (String(error).includes('UNIQUE constraint failed: projects.companyId, projects.name')) throw new Error(DUPLICATE_PROJECT_ERROR);
      console.error('新建项目失败:', error);
      throw new Error('新建项目失败，请稍后重试');
    }
  }

  async updateProject(id: number, patch: ProjectPatch): Promise<Project> {
    const name = patch.name === undefined ? null : normalizeProjectName(patch.name);
    if (!isEntityId(id)) throw new Error(PROJECT_EXISTS_ERROR);
    if (patch.companyId !== undefined && !isEntityId(patch.companyId)) throw new Error(COMPANY_EXISTS_ERROR);
    let project: Project | undefined;
    try {
      // 在同一条 SQL 中更新并返回项目，保留主键和任务完成记录，也保留未修改的字段。
      [project] = await this.db.select<Project[]>(`UPDATE projects
        SET name = COALESCE(?, name), companyId = COALESCE(?, companyId) WHERE id = ? RETURNING *`,
        [name, patch.companyId ?? null, id]);
    } catch (error) {
      if (String(error).includes('项目所属公司不存在')) throw new Error(COMPANY_EXISTS_ERROR);
      if (String(error).includes('UNIQUE constraint failed: projects.companyId, projects.name')) throw new Error(DUPLICATE_PROJECT_ERROR);
      console.error('保存项目失败:', error);
      throw new Error('保存项目失败，请稍后重试');
    }
    if (!project) throw new Error(PROJECT_EXISTS_ERROR);
    return project;
  }

  async getWorkspaceScope(): Promise<WorkspaceScope> {
    try {
      return await readWorkspaceScope(this);
    } catch (error) {
      console.error('读取工作区范围失败:', error);
      throw new Error('无法读取工作区范围，请稍后重试');
    }
  }

  async setWorkspaceScope(scope: WorkspaceScope): Promise<void> {
    await writeWorkspaceScope(this, scope);
  }

  private async seedAchievements() {
    const { ACHIEVEMENT_SEEDS } = await import("@/shared/constants");
    for (const seed of ACHIEVEMENT_SEEDS) {
      await this.db.execute(
        "INSERT OR IGNORE INTO achievement_definitions (key, title, description, icon) VALUES (?, ?, ?, ?)",
        [seed.key, seed.title, seed.description, seed.icon],
      );
    }
  }

  private async isTestDataMode(): Promise<boolean> {
    if (!isTauri) return false;
    try {
      return await invokeCore<boolean>("is_test_mode");
    } catch {
      return false;
    }
  }

  private async isMainWindow(): Promise<boolean> {
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      return getCurrentWindow().label === "main";
    } catch {
      return false;
    }
  }

  private async cleanupLegacyTestData(): Promise<void> {
    const marker = await this.getSetting<string | null>("testDataSeededAt", null);
    if (!marker) return;
    const startMs = Date.parse(marker);
    if (!Number.isFinite(startMs)) return;
    const end = new Date(startMs + 5000).toISOString();
    const ph = (count: number) => Array.from({ length: count }, () => "?").join(",");

    const taskIds = (await this.db.select<{ id: number }[]>(
      "SELECT id FROM tasks WHERE createdAt >= ? AND createdAt < ?",
      [marker, end],
    )).map((r) => r.id);
    if (taskIds.length) {
      const taskSql = ph(taskIds.length);
      const subtaskIds = (await this.db.select<{ id: number }[]>(
        `SELECT id FROM subtasks WHERE taskId IN (${taskSql})`,
        taskIds,
      )).map((r) => r.id);

      await this.db.execute(`DELETE FROM task_occurrences WHERE taskId IN (${taskSql})`, taskIds);
      if (subtaskIds.length) {
        const subSql = ph(subtaskIds.length);
        await this.db.execute(`DELETE FROM subtask_occurrences WHERE subtaskId IN (${subSql})`, subtaskIds);
        await this.db.execute(`DELETE FROM subtasks WHERE id IN (${subSql})`, subtaskIds);
      }
      await this.db.execute(`DELETE FROM tasks WHERE id IN (${taskSql})`, taskIds);
    }

    const definitionIds = (await this.db.select<{ id: number }[]>(
      "SELECT id FROM checkin_definitions WHERE createdAt >= ? AND createdAt < ?",
      [marker, end],
    )).map((r) => r.id);
    if (definitionIds.length) {
      const defSql = ph(definitionIds.length);
      await this.db.execute(`DELETE FROM checkin_entries WHERE definitionId IN (${defSql})`, definitionIds);
      await this.db.execute(`DELETE FROM checkin_definitions WHERE id IN (${defSql})`, definitionIds);
    }

    await this.db.execute("DELETE FROM daily_notes WHERE updatedAt >= ? AND updatedAt < ?", [marker, end]);
    await this.db.execute("DELETE FROM earned_achievements WHERE earnedAt >= ? AND earnedAt < ?", [marker, end]);
    await this.db.execute("DELETE FROM settings WHERE key = 'testDataSeededAt'");
  }
  private async seedTestData(): Promise<boolean> {
    // 先登记一次性初始化，即使写入中断，再启动也不会重复填充样例。
    const claim = await this.db.execute(`INSERT OR IGNORE INTO settings (key, value)
      SELECT ?, ? WHERE NOT EXISTS (
        SELECT 1 FROM tasks
        UNION ALL SELECT 1 FROM checkin_definitions
        UNION ALL SELECT 1 FROM daily_notes
        UNION ALL SELECT 1 FROM companies WHERE id <> ? OR name <> ?
        UNION ALL SELECT 1 FROM projects WHERE id <> ? OR companyId <> ? OR name <> ?
      )`, ['testDataSeededAt', JSON.stringify(nowIso()), DEFAULT_COMPANY_ID, DEFAULT_COMPANY_NAME,
        DEFAULT_PROJECT_ID, DEFAULT_COMPANY_ID, DEFAULT_PROJECT_NAME]);
    if (!claim.rowsAffected) return false;

    const company = await this.createCompany('合众伟奇');
    const coordination = await this.createProject('数字化专业集约管控平台', company.id);
    const monitoring = await this.createProject('配网线损态势监测系统', company.id);
    const study = await this.createProject('资料整理', DEFAULT_COMPANY_ID);

    const today = todayStr();
    const baseDate = parseISO(today);
    const dateAt = (offset: number) => format(addDays(baseDate, offset), "yyyy-MM-dd");

    const createTask = async (input: {
      title: string;
      projectId?: number;
      priority: Priority;
      dueDate: string;
      notes?: string;
      recurrenceType?: RecurrenceType;
      recurrenceEnd?: string;
      subtasks?: string[];
      completed?: boolean;
      failed?: boolean;
      occurrence?: { date: string; completed: boolean }[];
      completedSubtaskCount?: number;
    }): Promise<Task> => {
      const task = await this.createTask({
        title: input.title,
        projectId: input.projectId,
        priority: input.priority,
        dueDate: input.dueDate,
        notes: input.notes,
        recurrenceType: input.recurrenceType,
        recurrenceEnd: input.recurrenceEnd,
        subtasks: input.subtasks,
      });

      if (input.completed || input.failed) {
        await this.updateTask(task.id, {
          isCompleted: Boolean(input.completed),
          isFailed: Boolean(input.failed),
        });
      }

      if (input.completed && input.completedSubtaskCount) {
        const rows = await this.db.select<{ id: number }[]>(
          "SELECT id FROM subtasks WHERE taskId = ? ORDER BY sortOrder ASC",
          [task.id],
        );
        for (const row of rows.slice(0, input.completedSubtaskCount)) {
          await this.toggleSubtask(row.id, input.dueDate, true);
        }
      }

      for (const occurrence of input.occurrence ?? []) {
        await this.updateOccurrence(task.id, occurrence.date, {
          isCompleted: occurrence.completed,
          isFailed: false,
        });
        if (occurrence.completed && input.completedSubtaskCount) {
          const rows = await this.db.select<{ id: number }[]>(
            "SELECT id FROM subtasks WHERE taskId = ? ORDER BY sortOrder ASC",
            [task.id],
          );
          for (const row of rows.slice(0, input.completedSubtaskCount)) {
            await this.toggleSubtask(row.id, occurrence.date, true);
          }
        }
      }
      return task;
    };

    await createTask({
      title: "高优先级：完成发布前测试",
      projectId: coordination.id,
      priority: "high",
      dueDate: dateAt(0),
      notes: "重点验证主题切换、悬浮窗透明度与数据统计链路。",
      subtasks: ["更新数据库迁移", "验证悬浮窗透明度", "生成安装包"],
    });
    await createTask({
      title: "整理本周会议纪要",
      projectId: monitoring.id,
      priority: "medium",
      dueDate: dateAt(0),
      notes: "会后 24 小时内同步给项目组。",
      subtasks: ["汇总待办", "发送评审结论"],
    });
    await createTask({
      title: "浏览皮肤参考稿",
      projectId: study.id,
      priority: "low",
      dueDate: dateAt(0),
    });
    await createTask({
      title: "完成每日代码审查",
      priority: "none",
      dueDate: dateAt(0),
      completed: true,
      completedSubtaskCount: 2,
      subtasks: ["检查格式", "确认测试通过"],
    });
    await createTask({
      title: "修复旧数据导入交互",
      projectId: coordination.id,
      priority: "medium",
      dueDate: dateAt(-1),
      failed: true,
    });
    await createTask({
      title: "准备产品评审材料",
      projectId: monitoring.id,
      priority: "high",
      dueDate: dateAt(1),
      notes: "包含原型链接、里程碑与风险清单。",
    });
    await createTask({
      title: "补充统计图测试数据",
      priority: "low",
      dueDate: dateAt(3),
    });
    await createTask({
      title: "回归验证任务列表",
      priority: "none",
      dueDate: dateAt(-2),
      completed: true,
    });
    await createTask({
      title: "验证周视图交互",
      priority: "low",
      dueDate: dateAt(-5),
      completed: true,
    });
    await createTask({
      title: "验证打卡组件",
      priority: "medium",
      dueDate: dateAt(-8),
      completed: true,
    });
    await createTask({
      title: "验证回收站恢复",
      projectId: study.id,
      priority: "none",
      dueDate: dateAt(-12),
      failed: true,
    });
    await createTask({
      title: "迁移 0.1.0 历史数据",
      priority: "high",
      dueDate: dateAt(-20),
      completed: true,
    });

    await createTask({
      title: "每日站会",
      projectId: coordination.id,
      priority: "medium",
      dueDate: dateAt(0),
      recurrenceType: "daily",
      recurrenceEnd: dateAt(30),
      subtasks: ["同步进度", "确认阻塞项"],
      occurrence: [
        { date: dateAt(-1), completed: true },
        { date: dateAt(0), completed: true },
      ],
      completedSubtaskCount: 2,
    });
    await createTask({
      title: "每日散步 30 分钟",
      priority: "low",
      dueDate: dateAt(0),
      recurrenceType: "daily",
      recurrenceEnd: dateAt(30),
    });
    await createTask({
      title: "每周项目复盘",
      priority: "high",
      dueDate: dateAt(0),
      recurrenceType: "weekly",
      recurrenceEnd: dateAt(60),
      notes: "记录本周成果、风险和下周计划。",
    });
    await createTask({
      title: "月度账单整理",
      priority: "medium",
      dueDate: dateAt(0),
      recurrenceType: "monthly",
      recurrenceEnd: dateAt(180),
    });

    const water = await this.createCheckinDef({
      name: "每日喝水",
      type: "boolean",
      startDate: dateAt(-30),
      endDate: dateAt(60),
      frequency: "daily",
    });
    const exercise = await this.createCheckinDef({
      name: "运动时长",
      type: "numeric",
      unit: "分钟",
      startDate: dateAt(-30),
      endDate: dateAt(60),
      frequency: "daily",
    });
    const mood = await this.createCheckinDef({
      name: "心情记录",
      type: "text",
      startDate: dateAt(-30),
      endDate: dateAt(60),
      frequency: "daily",
    });
    const wakeTime = await this.createCheckinDef({
      name: "起床时间",
      type: "time",
      startDate: dateAt(-30),
      endDate: dateAt(60),
      frequency: "daily",
    });
    await this.createCheckinDef({
      name: "每周总结",
      type: "text",
      startDate: dateAt(-14),
      endDate: dateAt(60),
      frequency: "weekly",
    });
    await this.createCheckinDef({
      name: "月度复盘",
      type: "numeric",
      unit: "次",
      startDate: dateAt(0),
      endDate: dateAt(180),
      frequency: "monthly",
    });

    for (let offset = -13; offset <= 0; offset++) {
      const date = dateAt(offset);
      await this.upsertCheckinEntry({
        definitionId: water.id,
        entryDate: date,
        value: offset === 0 ? "true" : offset % 4 === 0 ? "false" : "true",
      });
      await this.upsertCheckinEntry({
        definitionId: exercise.id,
        entryDate: date,
        value: offset === 0 ? "30" : String(20 + ((offset + 13) % 6) * 5),
      });
      await this.upsertCheckinEntry({
        definitionId: mood.id,
        entryDate: date,
        value: offset === 0 ? "" : offset % 3 === 0 ? "一般" : "良好",
      });
      await this.upsertCheckinEntry({
        definitionId: wakeTime.id,
        entryDate: date,
        value: offset === 0 ? "" : `07:${String(20 + ((offset + 13) % 6) * 5).padStart(2, "0")}`,
      });
    }

    await this.upsertNote(dateAt(0), "今日备注：测试日历、任务、子任务、打卡、备注与统计的完整链路。");
    await this.upsertNote(dateAt(-1), "昨日备注：已完成深色主题与悬浮窗实机验收，剩余项记录在待办中。");
    await this.upsertNote(dateAt(2), "未来备注：用于验证日历中的备注提示与周视图展示。");
    return true;
  }

  private async listRaw(start: string, end: string, scope: WorkspaceScope): Promise<TaskListRaw> {
    const { where, params } = taskScopeSql(scope);
    const taskRows = await this.db.select<SqlRow[]>(
      `SELECT * FROM tasks
       WHERE deletedAt IS NULL AND (
         (recurrenceType IS NULL AND dueDate >= ? AND dueDate <= ?)
         OR (recurrenceType IS NOT NULL AND dueDate <= ? AND (recurrenceEnd IS NULL OR recurrenceEnd >= ?))
       ) AND ${where}
       ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 WHEN 'low' THEN 2 ELSE 3 END, createdAt ASC`,
      [start, end, end, start, ...params],
    );
    const tasks = taskRows.map(mapTask);
    const recurringIds = tasks.filter((t) => t.recurrenceType).map((t) => t.id);
    let occurrences: TaskOccurrenceRow[] = [];
    if (recurringIds.length) {
      const ph = recurringIds.map(() => "?").join(",");
      const occRows = await this.db.select<SqlRow[]>(
        `SELECT * FROM task_occurrences WHERE taskId IN (${ph}) AND date >= ? AND date <= ?`,
        [...recurringIds, start, end],
      );
      occurrences = occRows.map((r) => ({ id: r.id as number, taskId: r.taskId as number, date: r.date as string, isCompleted: Boolean(r.isCompleted), isFailed: Boolean(r.isFailed), isSkipped: Boolean(r.isSkipped) }));
    }
    let subtasks: Subtask[] = [];
    let subtaskOccurrences: SubtaskOccurrenceRow[] = [];
    if (tasks.length) {
      const ph = tasks.map(() => "?").join(",");
      const stRows = await this.db.select<SqlRow[]>(`SELECT * FROM subtasks WHERE taskId IN (${ph}) ORDER BY sortOrder ASC`, tasks.map((t) => t.id));
      subtasks = stRows.map(mapSubtaskRow);
      const stIds = subtasks.map((s) => s.id);
      if (stIds.length) {
        const ph2 = stIds.map(() => "?").join(",");
        const soRows = await this.db.select<SqlRow[]>(`SELECT * FROM subtask_occurrences WHERE subtaskId IN (${ph2}) AND date >= ? AND date <= ?`, [...stIds, start, end]);
        subtaskOccurrences = soRows.map((r) => ({ id: r.id as number, subtaskId: r.subtaskId as number, date: r.date as string, isCompleted: Boolean(r.isCompleted) }));
      }
    }
    return { tasks, occurrences, subtasks, subtaskOccurrences };
  }

  private async checkAndMarkFailed() {
    const last = await this.getSetting("lastFailedCheckDate", "");
    const today = todayStr();
    if (last === today) return;
    await this.db.execute(`UPDATE tasks SET isFailed = 1, updatedAt = ? WHERE dueDate < ? AND isCompleted = 0 AND isFailed = 0`, [nowIso(), today]);
    await this.setSetting("lastFailedCheckDate", today);
  }

  async listTasks(start: string, end: string, scope = ALL_WORKSPACE_SCOPE): Promise<TaskListItem[]> {
    await this.checkAndMarkFailed();
    const raw = await this.listRaw(start, end, scope);
    return buildTaskList(raw, start, end);
  }

  /**
   * 导出快照：走独立的只读查询，不调用 checkAndMarkFailed，
   * 不受当前月份影响，按导出选项筛选项目。捕获一次时间作为 capturedAt/today。
   */
  async getTaskExportSnapshot(options: TaskExportOptions): Promise<TaskExportSnapshot> {
    if (!this.inited) await this.connect();
    const capturedAt = new Date();
    const raw = await readTaskExportRaw(
      { select: <T>(query: string, values?: unknown[]) => this.db.select<T>(query, values) },
      options,
      capturedAt,
    );
    return buildTaskExportSnapshot(raw, options);
  }

  async createTask(payload: CreateTaskPayload): Promise<Task> {
    const projectId = payload.projectId ?? DEFAULT_PROJECT_ID;
    await this.requireProject(projectId);
    const ts = nowIso();
    const today = todayStr();
    const isHistoricalFailed = !payload.recurrenceType && payload.dueDate < today;
    const result = await this.db.execute(
      `INSERT INTO tasks (title, projectId, priority, dueDate, notes, recurrenceType, recurrenceEnd, isCompleted, isFailed, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
      [payload.title, projectId, payload.priority ?? "none", payload.dueDate, payload.notes ?? null, payload.recurrenceType ?? null, payload.recurrenceEnd ?? null, isHistoricalFailed ? 1 : 0, ts, ts],
    );
    const id = result.lastInsertId!;
    if (payload.subtasks?.length) {
      for (let i = 0; i < payload.subtasks.length; i++) {
        await this.db.execute(`INSERT INTO subtasks (taskId, title, sortOrder, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)`, [id, payload.subtasks[i], i, ts, ts]);
      }
    }
    const task = (await this.getTaskById(id))!;
    if (payload.subtasks?.length) {
      // 返回值必须带上子任务：store 会直接使用该对象渲染，否则新建任务的子任务在下次整体刷新前不显示
      const rows = await this.db.select<SqlRow[]>(`SELECT * FROM subtasks WHERE taskId = ? ORDER BY sortOrder ASC`, [id]);
      task.subtasks = rows.map(mapSubtaskRow);
    }
    return task;
  }

  private async getTaskById(id: number): Promise<Task | null> {
    const rows = await this.db.select<SqlRow[]>("SELECT * FROM tasks WHERE id = ?", [id]);
    return rows.length ? mapTask(rows[0]) : null;
  }

  async updateTask(id: number, patch: UpdateTaskPayload): Promise<Task> {
    if (patch.projectId !== undefined) await this.requireProject(patch.projectId);
    const { occurrenceDate: _occ, ...rest } = patch;
    if (rest.recurrenceEnd !== undefined) {
      const existing = await this.getTaskById(id);
      if (existing?.recurrenceType && rest.recurrenceEnd) {
        await this.db.execute(`DELETE FROM task_occurrences WHERE taskId = ? AND date > ?`, [id, rest.recurrenceEnd]);
      }
    }
    // 非循环任务改期：子任务完成记录按（子任务，日期）存储，需随任务迁移到新日期，否则完成状态会被重置
    if (rest.dueDate !== undefined) {
      const existing = await this.getTaskById(id);
      if (existing && !existing.recurrenceType && rest.dueDate !== existing.dueDate) {
        await this.db.execute(
          `INSERT INTO subtask_occurrences (subtaskId, date, isCompleted)
           SELECT subtaskId, ?, isCompleted FROM subtask_occurrences
           WHERE subtaskId IN (SELECT id FROM subtasks WHERE taskId = ?) AND date = ?
           ON CONFLICT(subtaskId, date) DO UPDATE SET isCompleted = excluded.isCompleted`,
          [rest.dueDate, id, existing.dueDate],
        );
        await this.db.execute(
          `DELETE FROM subtask_occurrences WHERE subtaskId IN (SELECT id FROM subtasks WHERE taskId = ?) AND date = ?`,
          [id, existing.dueDate],
        );
      }
    }
    const sets: string[] = [];
    const params: unknown[] = [];
    type TaskPatchKey = Exclude<keyof UpdateTaskPayload, "occurrenceDate">;
    const allow: TaskPatchKey[] = ["title", "projectId", "priority", "dueDate", "isCompleted", "isFailed", "notes", "recurrenceType", "recurrenceEnd"];
    for (const key of allow) {
      if (rest[key] !== undefined) {
        sets.push(`${key} = ?`);
        params.push(typeof rest[key] === "boolean" ? (rest[key] ? 1 : 0) : rest[key]);
      }
    }
    if (rest.isCompleted) {
      sets.push("completedAt = ?");
      params.push(nowIso());
    }
    sets.push("updatedAt = ?");
    params.push(nowIso());
    params.push(id);
    await this.db.execute(`UPDATE tasks SET ${sets.join(", ")} WHERE id = ?`, params);
    const task = (await this.getTaskById(id))!;
    // 返回值必须带上子任务（含当日完成状态）：store 会直接使用该对象渲染，
    // 否则完成任务/编辑保存后子任务会整体消失（主窗口不会因自身操作触发整体刷新）
    task.subtasks = await this.loadSubtasksWithState(id, task.dueDate);
    return task;
  }

  /** 读取某任务子任务并按指定日期注入完成状态（与 list 组装口径一致） */
  private async loadSubtasksWithState(taskId: number, date: string): Promise<Subtask[]> {
    const rows = await this.db.select<SqlRow[]>(`SELECT * FROM subtasks WHERE taskId = ? ORDER BY sortOrder ASC`, [taskId]);
    const subs = rows.map(mapSubtaskRow);
    if (!subs.length) return subs;
    const ph = subs.map(() => "?").join(",");
    const occ = await this.db.select<{ subtaskId: number; isCompleted: number }[]>(
      `SELECT subtaskId, isCompleted FROM subtask_occurrences WHERE subtaskId IN (${ph}) AND date = ?`,
      [...subs.map((s) => s.id), date],
    );
    const occMap = new Map(occ.map((o) => [o.subtaskId, Boolean(o.isCompleted)]));
    return subs.map((s) => ({ ...s, isCompleted: occMap.get(s.id) ?? false }));
  }

  async updateOccurrence(taskId: number, date: string, patch: { isCompleted?: boolean; isFailed?: boolean }): Promise<void> {
    await this.db.execute(
      `INSERT INTO task_occurrences (taskId, date, isCompleted, isFailed, isSkipped) VALUES (?, ?, ?, ?, 0)
       ON CONFLICT(taskId, date) DO UPDATE SET isCompleted = COALESCE(?, isCompleted), isFailed = COALESCE(?, isFailed)`,
      [taskId, date, patch.isCompleted ? 1 : 0, patch.isFailed ? 1 : 0, patch.isCompleted === undefined ? null : (patch.isCompleted ? 1 : 0), patch.isFailed === undefined ? null : (patch.isFailed ? 1 : 0)],
    );
  }

  async deleteTask(id: number): Promise<void> {
    await this.db.execute(`UPDATE tasks SET deletedAt = ?, updatedAt = ? WHERE id = ?`, [nowIso(), nowIso(), id]);
  }

  async markFailed(ids: number[]): Promise<void> {
    if (!ids.length) return;
    const ph = ids.map(() => "?").join(",");
    await this.db.execute(`UPDATE tasks SET isFailed = 1, updatedAt = ? WHERE id IN (${ph})`, [nowIso(), ...ids]);
  }

  async skipOccurrence(taskId: number, date: string): Promise<void> {
    await this.db.execute(
      `INSERT INTO task_occurrences (taskId, date, isCompleted, isFailed, isSkipped) VALUES (?, ?, 0, 0, 1)
       ON CONFLICT(taskId, date) DO UPDATE SET isSkipped = 1`,
      [taskId, date],
    );
  }

  async deleteFromDate(taskId: number, date: string): Promise<void> {
    const task = await this.getTaskById(taskId);
    if (!task) return;
    const prevDay = format(subDays(parseISO(date), 1), "yyyy-MM-dd");
    if (date <= task.dueDate) {
      await this.deleteTask(taskId);
    } else {
      await this.db.execute(`UPDATE tasks SET recurrenceEnd = ?, updatedAt = ? WHERE id = ?`, [prevDay, nowIso(), taskId]);
      await this.db.execute(`DELETE FROM task_occurrences WHERE taskId = ? AND date >= ?`, [taskId, date]);
    }
  }

  async deleteBeforeDate(taskId: number, date: string): Promise<void> {
    const task = await this.getTaskById(taskId);
    if (!task || !task.recurrenceType) return;
    // 所选日期已覆盖序列末尾：整条任务移入回收站
    if (task.recurrenceEnd && date >= task.recurrenceEnd) {
      await this.deleteTask(taskId);
      return;
    }
    if (date < task.dueDate) return;
    // 循环规则以 dueDate 为锚点（weekly/monthly 依赖锚日），不能前移序列起点；
    // 改为把该日期（含）之前的循环日批量标记跳过，展开与统计时不再生成
    const start = parseISO(task.dueDate);
    const until = parseISO(date);
    for (let day = start; !isAfter(day, until); day = addDays(day, 1)) {
      if (!matchesRecurrence(day, start, task.recurrenceType)) continue;
      await this.db.execute(
        `INSERT INTO task_occurrences (taskId, date, isCompleted, isFailed, isSkipped) VALUES (?, ?, 0, 0, 1)
         ON CONFLICT(taskId, date) DO UPDATE SET isSkipped = 1`,
        [taskId, format(day, "yyyy-MM-dd")],
      );
    }
  }

  /** 按序号把弹窗里的勾选状态落到新任务的子任务上（detach/split 拆出的新子任务，序号与提交项一一对应） */
  private async applySubtaskCompletion(newSubtasks: Subtask[], items: SubtaskPatchItem[], date: string): Promise<void> {
    for (let i = 0; i < items.length && i < newSubtasks.length; i++) {
      const done = items[i].isCompleted;
      if (done === undefined) continue;
      await this.db.execute(
        `INSERT INTO subtask_occurrences (subtaskId, date, isCompleted) VALUES (?, ?, ?)
         ON CONFLICT(subtaskId, date) DO UPDATE SET isCompleted = ?`,
        [newSubtasks[i].id, date, done ? 1 : 0, done ? 1 : 0],
      );
    }
  }

  async detachOccurrence(taskId: number, date: string, patch: { projectId?: number; title?: string; priority?: Priority; notes?: string; subtasks?: SubtaskPatchItem[] }): Promise<Task | null> {
    const task = await this.getTaskById(taskId);
    if (!task) return null;
    if (patch.projectId !== undefined) await this.requireProject(patch.projectId);
    await this.skipOccurrence(taskId, date);
    const titles = patch.subtasks?.map((s) => s.title.trim()).filter(Boolean);
    const newTask = await this.createTask({
      projectId: patch.projectId ?? task.projectId,
      title: patch.title ?? task.title,
      priority: patch.priority ?? task.priority,
      dueDate: date,
      notes: patch.notes !== undefined ? patch.notes || undefined : task.notes ?? undefined,
      subtasks: titles?.length ? titles : undefined,
    });
    if (patch.subtasks?.length && newTask.subtasks?.length) {
      await this.applySubtaskCompletion(newTask.subtasks, patch.subtasks, date);
    }
    return newTask;
  }

  async splitFromDate(taskId: number, date: string, patch: { projectId?: number; title?: string; priority?: Priority; notes?: string; recurrenceEnd?: string; subtasks?: SubtaskPatchItem[] }): Promise<Task | null> {
    const task = await this.getTaskById(taskId);
    if (!task) return null;
    if (patch.projectId !== undefined) await this.requireProject(patch.projectId);
    const prevDay = format(subDays(parseISO(date), 1), "yyyy-MM-dd");
    if (date <= task.dueDate) {
      const updated = await this.updateTask(taskId, {
        projectId: patch.projectId ?? task.projectId,
        title: patch.title ?? task.title,
        priority: patch.priority ?? task.priority,
        notes: patch.notes !== undefined ? patch.notes || undefined : task.notes ?? undefined,
        recurrenceEnd: patch.recurrenceEnd !== undefined ? patch.recurrenceEnd || null : task.recurrenceEnd,
      });
      // 同一序列原地更新：子任务按 id 保留（完成记录不丢），再按提交状态落当天的勾选
      if (patch.subtasks) {
        await this.updateSubtasks(
          taskId,
          patch.subtasks
            .map((s) => ({ id: s.id, title: s.title.trim() }))
            .filter((s) => s.title.length > 0),
        );
        for (const s of patch.subtasks) {
          if (!s.id || s.isCompleted === undefined || !s.title.trim()) continue;
          await this.db.execute(
            `INSERT INTO subtask_occurrences (subtaskId, date, isCompleted) VALUES (?, ?, ?)
             ON CONFLICT(subtaskId, date) DO UPDATE SET isCompleted = ?`,
            [s.id, date, s.isCompleted ? 1 : 0, s.isCompleted ? 1 : 0],
          );
        }
      }
      return updated;
    }
    const occRows = await this.db.select<SqlRow[]>(`SELECT * FROM task_occurrences WHERE taskId = ? AND date = ?`, [taskId, date]);
    const existingOcc = occRows[0];
    await this.db.execute(`UPDATE tasks SET recurrenceEnd = ?, updatedAt = ? WHERE id = ?`, [prevDay, nowIso(), taskId]);
    await this.db.execute(`DELETE FROM task_occurrences WHERE taskId = ? AND date >= ?`, [taskId, date]);
    const newRecurrenceEnd = patch.recurrenceEnd !== undefined ? patch.recurrenceEnd || null : task.recurrenceEnd;
    const titles = patch.subtasks?.map((s) => s.title.trim()).filter(Boolean);
    const newTask = await this.createTask({
      projectId: patch.projectId ?? task.projectId,
      title: patch.title ?? task.title,
      priority: patch.priority ?? task.priority,
      dueDate: date,
      notes: patch.notes !== undefined ? patch.notes || undefined : task.notes ?? undefined,
      recurrenceType: task.recurrenceType ?? undefined,
      recurrenceEnd: newRecurrenceEnd ?? undefined,
      subtasks: titles?.length ? titles : undefined,
    });
    if (patch.subtasks?.length && newTask.subtasks?.length) {
      // 保留历史进度：date 起的完成记录按原子任务 id 迁移到新序列对应子任务上
      for (let i = 0; i < patch.subtasks.length && i < newTask.subtasks.length; i++) {
        const oldId = patch.subtasks[i].id;
        if (!oldId) continue;
        await this.db.execute(
          `INSERT INTO subtask_occurrences (subtaskId, date, isCompleted)
           SELECT ?, date, isCompleted FROM subtask_occurrences WHERE subtaskId = ? AND date >= ?`,
          [newTask.subtasks[i].id, oldId, date],
        );
      }
      // 当天勾选以弹窗状态为准（覆盖迁移来的记录）
      await this.applySubtaskCompletion(newTask.subtasks, patch.subtasks, date);
    }
    if (existingOcc && (existingOcc.isCompleted || existingOcc.isFailed || existingOcc.isSkipped)) {
      await this.db.execute(`INSERT INTO task_occurrences (taskId, date, isCompleted, isFailed, isSkipped) VALUES (?, ?, ?, ?, ?)`,
        [newTask.id, date, existingOcc.isCompleted ? 1 : 0, existingOcc.isFailed ? 1 : 0, existingOcc.isSkipped ? 1 : 0]);
    }
    return newTask;
  }

  async toggleSubtask(subtaskId: number, date: string, isCompleted: boolean): Promise<void> {
    await this.db.execute(
      `INSERT INTO subtask_occurrences (subtaskId, date, isCompleted) VALUES (?, ?, ?)
       ON CONFLICT(subtaskId, date) DO UPDATE SET isCompleted = ?`,
      [subtaskId, date, isCompleted ? 1 : 0, isCompleted ? 1 : 0],
    );
  }

  async updateSubtasks(taskId: number, items: { id?: number; title: string }[]): Promise<void> {
    const existingRows = await this.db.select<SqlRow[]>(`SELECT * FROM subtasks WHERE taskId = ?`, [taskId]);
    const existing = existingRows.map(mapSubtaskRow);
    const existingById = new Map(existing.map((s) => [s.id, s]));
    const incomingIds = new Set(items.filter((i) => i.id).map((i) => i.id!));
    for (const s of existing) {
      if (!incomingIds.has(s.id)) {
        await this.db.execute(`DELETE FROM subtask_occurrences WHERE subtaskId = ?`, [s.id]);
        await this.db.execute(`DELETE FROM subtasks WHERE id = ?`, [s.id]);
      }
    }
    const ts = nowIso();
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const title = item.title.trim();
      if (item.id && existingById.has(item.id)) {
        await this.db.execute(`UPDATE subtasks SET title = ?, sortOrder = ?, updatedAt = ? WHERE id = ?`, [title, i, ts, item.id]);
      } else if (title) {
        await this.db.execute(`INSERT INTO subtasks (taskId, title, sortOrder, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)`, [taskId, title, i, ts, ts]);
      }
    }
  }

  async listDeleted(scope = ALL_WORKSPACE_SCOPE): Promise<Task[]> {
    const { where, params } = taskScopeSql(scope);
    try {
      const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      const rows = await this.db.select<SqlRow[]>(`SELECT * FROM tasks WHERE deletedAt IS NOT NULL AND deletedAt >= ? AND ${where} ORDER BY deletedAt DESC`, [cutoff, ...params]);
      return rows.map(mapTask);
    } catch (error) {
      console.error('读取回收箱失败:', error);
      throw new Error('无法读取回收箱，请稍后重试');
    }
  }

  async restore(id: number): Promise<Task> {
    await this.db.execute(`UPDATE tasks SET deletedAt = NULL, updatedAt = ? WHERE id = ?`, [nowIso(), id]);
    return (await this.getTaskById(id))!;
  }

  async purgeTrashed(id: number): Promise<void> {
    await this.db.execute(`DELETE FROM task_occurrences WHERE taskId = ?`, [id]);
    const stRows = await this.db.select<SqlRow[]>(`SELECT id FROM subtasks WHERE taskId = ?`, [id]);
    for (const r of stRows) {
      await this.db.execute(`DELETE FROM subtask_occurrences WHERE subtaskId = ?`, [r.id]);
    }
    await this.db.execute(`DELETE FROM subtasks WHERE taskId = ?`, [id]);
    await this.db.execute(`DELETE FROM tasks WHERE id = ?`, [id]);
  }

  async emptyTrash(scope = ALL_WORKSPACE_SCOPE): Promise<void> {
    const { where, params } = taskScopeSql(scope);
    try {
      // 在同一语句内判断项目归属并删除，SQLite 外键级联清理子任务和完成记录。
      await this.db.execute(`DELETE FROM tasks WHERE deletedAt IS NOT NULL AND ${where}`, params);
    } catch (error) {
      console.error('清空回收箱失败:', error);
      throw new Error('清空回收箱失败，请稍后重试');
    }
  }

  async listCheckinDefs(): Promise<CheckinDefinition[]> {
    const rows = await this.db.select<SqlRow[]>(`SELECT * FROM checkin_definitions WHERE archivedAt IS NULL ORDER BY sortOrder ASC`);
    return rows.map(mapDef);
  }

  async createCheckinDef(payload: CreateCheckinDefPayload): Promise<CheckinDefinition> {
    const countRows = await this.db.select<{ c: number }[]>(`SELECT COUNT(*) AS c FROM checkin_definitions WHERE archivedAt IS NULL`);
    const ts = nowIso();
    const result = await this.db.execute(
      `INSERT INTO checkin_definitions (name, type, unit, sortOrder, startDate, endDate, frequency, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [payload.name, payload.type, payload.unit ?? null, countRows[0]?.c ?? 0, payload.startDate ?? null, payload.endDate ?? null, payload.frequency ?? "daily", ts],
    );
    const rows = await this.db.select<SqlRow[]>(`SELECT * FROM checkin_definitions WHERE id = ?`, [result.lastInsertId]);
    return mapDef(rows[0]);
  }

  async updateCheckinDef(id: number, patch: Partial<CreateCheckinDefPayload>): Promise<CheckinDefinition> {
    const sets: string[] = [];
    const params: unknown[] = [];
    for (const key of ["name", "type", "unit", "startDate", "endDate", "frequency"] as const) {
      if (patch[key] !== undefined) {
        sets.push(`${key} = ?`);
        params.push(patch[key]);
      }
    }
    params.push(id);
    await this.db.execute(`UPDATE checkin_definitions SET ${sets.join(", ")} WHERE id = ?`, params);
    const rows = await this.db.select<SqlRow[]>(`SELECT * FROM checkin_definitions WHERE id = ?`, [id]);
    return mapDef(rows[0]);
  }

  async archiveCheckinDef(id: number): Promise<void> {
    await this.db.execute(`UPDATE checkin_definitions SET archivedAt = ? WHERE id = ?`, [nowIso(), id]);
  }

  async deleteCheckinDef(id: number, date: string, scope: "this" | "before" | "future"): Promise<void> {
    const rows = await this.db.select<SqlRow[]>(`SELECT * FROM checkin_definitions WHERE id = ?`, [id]);
    if (!rows[0]) return;
    const def = mapDef(rows[0]);
    if (scope === "this") {
      // 仅此日程：把该日加入单日跳过列表
      const skip = Array.from(new Set([...(def.skipDates ?? []), date])).sort();
      await this.db.execute(`UPDATE checkin_definitions SET skipDates = ? WHERE id = ?`, [JSON.stringify(skip), id]);
      return;
    }
    if (scope === "before") {
      // 该日及此前：序列起点前移到次日；已无剩余日期则整条归档
      const nextDay = format(addDays(parseISO(date), 1), "yyyy-MM-dd");
      if (def.endDate && nextDay > def.endDate) {
        await this.archiveCheckinDef(id);
        return;
      }
      await this.db.execute(`UPDATE checkin_definitions SET startDate = ? WHERE id = ?`, [nextDay, id]);
      return;
    }
    // 该日及之后：序列终点前移到前一日；已无剩余日期则整条归档
    const prevDay = format(subDays(parseISO(date), 1), "yyyy-MM-dd");
    if (def.startDate && prevDay < def.startDate) {
      await this.archiveCheckinDef(id);
      return;
    }
    await this.db.execute(`UPDATE checkin_definitions SET endDate = ? WHERE id = ?`, [prevDay, id]);
  }

  async reorderCheckinDefs(orderedIds: number[]): Promise<void> {
    for (let i = 0; i < orderedIds.length; i++) {
      await this.db.execute(`UPDATE checkin_definitions SET sortOrder = ? WHERE id = ?`, [i, orderedIds[i]]);
    }
  }

  async getCheckinEntries(start: string, end: string): Promise<CheckinEntry[]> {
    const rows = await this.db.select<SqlRow[]>(`SELECT * FROM checkin_entries WHERE entryDate >= ? AND entryDate <= ? ORDER BY entryDate ASC`, [start, end]);
    return rows.map(mapEntry);
  }

  async upsertCheckinEntry(payload: UpsertCheckinEntryPayload): Promise<CheckinEntry> {
    const ts = nowIso();
    await this.db.execute(
      `INSERT INTO checkin_entries (definitionId, entryDate, value, updatedAt) VALUES (?, ?, ?, ?)
       ON CONFLICT(definitionId, entryDate) DO UPDATE SET value = ?, updatedAt = ?`,
      [payload.definitionId, payload.entryDate, payload.value, ts, payload.value, ts],
    );
    const rows = await this.db.select<SqlRow[]>(`SELECT * FROM checkin_entries WHERE definitionId = ? AND entryDate = ?`, [payload.definitionId, payload.entryDate]);
    return mapEntry(rows[0]);
  }

  async getNote(date: string): Promise<DailyNote | null> {
    const rows = await this.db.select<SqlRow[]>(`SELECT * FROM daily_notes WHERE noteDate = ?`, [date]);
    return rows.length ? mapNote(rows[0]) : null;
  }

  async upsertNote(date: string, content: string): Promise<DailyNote> {
    const ts = nowIso();
    await this.db.execute(
      `INSERT INTO daily_notes (noteDate, content, updatedAt) VALUES (?, ?, ?)
       ON CONFLICT(noteDate) DO UPDATE SET content = ?, updatedAt = ?`,
      [date, content, ts, content, ts],
    );
    const rows = await this.db.select<SqlRow[]>(`SELECT * FROM daily_notes WHERE noteDate = ?`, [date]);
    return mapNote(rows[0]);
  }

  async completion(range: TimeRange, scope = ALL_WORKSPACE_SCOPE): Promise<import("@/shared/types").CompletionStats> {
    const { start, end } = getDateRange(range);
    const { where, params } = taskScopeSql(scope);
    const today = todayStr();
    const nonRecurring = await this.db.select<SqlRow[]>(
      `SELECT dueDate, isCompleted, isFailed FROM tasks WHERE deletedAt IS NULL AND dueDate >= ? AND dueDate <= ? AND recurrenceType IS NULL AND ${where}`, [start, end, ...params]);
    const recurringRows = await this.db.select<SqlRow[]>(
      `SELECT * FROM tasks WHERE deletedAt IS NULL AND recurrenceType IS NOT NULL AND dueDate <= ? AND (recurrenceEnd IS NULL OR recurrenceEnd >= ?) AND ${where}`, [end, start, ...params]);
    const recurringTasks = recurringRows.map(mapTask);
    const recurringIds = recurringTasks.map((t) => t.id);
    let occurrences: TaskOccurrenceRow[] = [];
    if (recurringIds.length) {
      const ph = recurringIds.map(() => "?").join(",");
      const occRows = await this.db.select<SqlRow[]>(`SELECT * FROM task_occurrences WHERE taskId IN (${ph}) AND date >= ? AND date <= ?`, [...recurringIds, start, end]);
      occurrences = occRows.map((r) => ({ id: r.id as number, taskId: r.taskId as number, date: r.date as string, isCompleted: Boolean(r.isCompleted), isFailed: Boolean(r.isFailed), isSkipped: Boolean(r.isSkipped) }));
    }
    const occMap = new Map(occurrences.map((o) => [`${o.taskId}:${o.date}`, { isCompleted: o.isCompleted, isFailed: o.isFailed, isSkipped: o.isSkipped }]));
    const recurringItems = recurringTasks.flatMap((t) => expandRecurringStats(t, occMap, start, end, today));
    const all = [
      ...nonRecurring.map((r) => ({ date: r.dueDate as string, isCompleted: Boolean(r.isCompleted), isFailed: Boolean(r.isFailed) })),
      ...recurringItems,
    ];
    const dayMap: Record<string, { completed: number; failed: number; total: number }> = {};
    for (const d of eachDayOfInterval({ start: parseISO(start), end: parseISO(end) })) {
      dayMap[format(d, "yyyy-MM-dd")] = { completed: 0, failed: 0, total: 0 };
    }
    for (const item of all) {
      const bucket = dayMap[item.date];
      if (!bucket) continue;
      bucket.total++;
      if (item.isCompleted) bucket.completed++;
      else if (item.isFailed) bucket.failed++;
    }
    const byDay = Object.entries(dayMap).map(([date, v]) => ({ date, ...v, rate: v.total > 0 ? Math.round((v.completed / v.total) * 100) : 0 }));
    const overall = all.reduce(
      (acc, item) => {
        acc.total++;
        if (item.isCompleted) acc.completed++;
        else if (item.isFailed) acc.failed++;
        else acc.pending++;
        return acc;
      },
      { completed: 0, failed: 0, pending: 0, total: 0 },
    );
    return { overall: { ...overall, rate: overall.total > 0 ? Math.round((overall.completed / overall.total) * 100) : 0 }, byDay };
  }

  async numericTrend(defId: number, range: TimeRange): Promise<TrendPoint[]> {
    const { start, end } = getDateRange(range);
    const defRows = await this.db.select<SqlRow[]>(`SELECT type FROM checkin_definitions WHERE id = ?`, [defId]);
    const defType = defRows[0]?.type as string | undefined;
    const rows = await this.db.select<SqlRow[]>(`SELECT entryDate, value FROM checkin_entries WHERE definitionId = ? AND entryDate >= ? AND entryDate <= ? ORDER BY entryDate ASC`, [defId, start, end]);
    return rows.map((r) => {
      let value = 0;
      if (defType === "time") {
        const [h, m] = (r.value as string).split(":").map(Number);
        value = !isNaN(h) ? h * 60 + (m || 0) : 0;
      } else {
        value = parseFloat(r.value as string) || 0;
      }
      return { date: r.entryDate as string, value };
    });
  }

  async streakSummary(scope = ALL_WORKSPACE_SCOPE): Promise<StreakData> {
    const { where, params } = taskScopeSql(scope);
    const rows = await this.db.select<SqlRow[]>(`SELECT dueDate, isCompleted, isFailed FROM tasks WHERE deletedAt IS NULL AND dueDate <= ? AND ${where} ORDER BY dueDate DESC`, [todayStr(), ...params]);
    return computeStreakFrom(rows.map((r) => ({ dueDate: r.dueDate as string, isCompleted: Boolean(r.isCompleted), isFailed: Boolean(r.isFailed) })));
  }

  async taskTrend(range: TimeRange, scope = ALL_WORKSPACE_SCOPE): Promise<import("@/shared/types").TaskTrendStats[]> {
    const { start, end } = getDateRange(range);
    const { where, params } = taskScopeSql(scope);
    const today = todayStr();
    const taskRows = await this.db.select<SqlRow[]>(
      `SELECT * FROM tasks WHERE deletedAt IS NULL AND (
         (recurrenceType IS NULL AND dueDate >= ? AND dueDate <= ?)
         OR (recurrenceType IS NOT NULL AND dueDate <= ? AND (recurrenceEnd IS NULL OR recurrenceEnd >= ?))
       ) AND ${where}`, [start, end, end, start, ...params]);
    const tasks = taskRows.map(mapTask);
    const recurringIds = tasks.filter((t) => t.recurrenceType).map((t) => t.id);
    let occRowsAll: SqlRow[] = [];
    if (recurringIds.length) {
      const ph = recurringIds.map(() => "?").join(",");
      occRowsAll = await this.db.select<SqlRow[]>(`SELECT * FROM task_occurrences WHERE taskId IN (${ph}) AND date >= ? AND date <= ?`, [...recurringIds, start, end]);
    }
    const occByTask = new Map<number, TaskOccurrenceRow[]>();
    for (const r of occRowsAll) {
      const o = { id: r.id as number, taskId: r.taskId as number, date: r.date as string, isCompleted: Boolean(r.isCompleted), isFailed: Boolean(r.isFailed), isSkipped: Boolean(r.isSkipped) };
      const list = occByTask.get(o.taskId) ?? [];
      list.push(o);
      occByTask.set(o.taskId, list);
    }
    return tasks
      .map((task) => {
        let completedCount = 0;
        let failedCount = 0;
        let totalCount = 0;
        let streak = 0;
        if (task.recurrenceType) {
          const occMap = new Map((occByTask.get(task.id) ?? []).map((o) => [`${o.taskId}:${o.date}`, { isCompleted: o.isCompleted, isFailed: o.isFailed, isSkipped: o.isSkipped }]));
          const items = expandRecurringStats(task, occMap, start, end, today);
          totalCount = items.length;
          completedCount = items.filter((i) => i.isCompleted).length;
          failedCount = items.filter((i) => i.isFailed).length;
          const completedDates = items.filter((i) => i.isCompleted).map((i) => i.date).sort().reverse();
          for (const d of completedDates) {
            if (d <= end) streak++;
            else break;
          }
        } else {
          totalCount = 1;
          if (task.isCompleted) { completedCount = 1; streak = 1; }
          if (task.isFailed) failedCount = 1;
        }
        return { taskId: task.id, projectId: task.projectId, title: task.title, completedCount, failedCount, totalCount, streak, isRecurring: !!task.recurrenceType };
      })
      .filter((t) => t.totalCount > 0);
  }

  async listAchievements(): Promise<Array<{ id: number; key: string; title: string; description: string; icon: string; earned: boolean; earnedAt: string | null }>> {
    const defs = await this.db.select<SqlRow[]>(`SELECT * FROM achievement_definitions`);
    const earnedRows = await this.db.select<SqlRow[]>(`SELECT * FROM earned_achievements`);
    const earnedSet = new Set(earnedRows.map((e) => e.definitionId as number));
    return defs.map((d) => ({
      id: d.id as number,
      key: d.key as string,
      title: d.title as string,
      description: d.description as string,
      icon: d.icon as string,
      earned: earnedSet.has(d.id as number),
      earnedAt: (earnedRows.find((e) => e.definitionId === d.id)?.earnedAt as string) ?? null,
    }));
  }

  async checkAndUnlockAchievements(): Promise<Array<{ id: number; key: string; title: string; description: string; icon: string; earned: boolean; earnedAt: string | null }>> {
    const unlocked: Array<{ id: number; key: string; title: string; description: string; icon: string; earned: boolean; earnedAt: string | null }> = [];
    const streak = await this.streakSummary();
    const milestones: Record<string, number> = { streak_3: 3, streak_7: 7, streak_30: 30, streak_100: 100 };
    for (const [key, milestone] of Object.entries(milestones)) {
      if (streak.currentStreak >= milestone) {
        const earned = await this.tryUnlock(key);
        if (earned) unlocked.push(earned);
      }
    }
    const today = todayStr();
    const todayRows = await this.db.select<SqlRow[]>(`SELECT * FROM tasks WHERE deletedAt IS NULL AND dueDate = ?`, [today]);
    if (todayRows.length > 0 && todayRows.every((t) => Boolean(t.isCompleted))) {
      const earned = await this.tryUnlock("all_done_today");
      if (earned) unlocked.push(earned);
    }
    return unlocked;
  }

  private async tryUnlock(key: string): Promise<{ id: number; key: string; title: string; description: string; icon: string; earned: boolean; earnedAt: string | null } | null> {
    const defs = await this.db.select<SqlRow[]>(`SELECT * FROM achievement_definitions WHERE key = ?`, [key]);
    if (!defs.length) return null;
    const def = defs[0];
    const existing = await this.db.select<SqlRow[]>(`SELECT * FROM earned_achievements WHERE definitionId = ?`, [def.id]);
    if (existing.length) return null;
    await this.db.execute(`INSERT INTO earned_achievements (definitionId, earnedAt) VALUES (?, ?)`, [def.id, nowIso()]);
    return { id: def.id as number, key: def.key as string, title: def.title as string, description: def.description as string, icon: def.icon as string, earned: true, earnedAt: nowIso() };
  }

  async listReceipts(): Promise<ReceiptNote[]> {
    return sqliteListReceipts(this.db);
  }

  async getReceipt(id: number): Promise<ReceiptNote | null> {
    return sqliteGetReceipt(this.db, id);
  }

  async createReceipt(payload: CreateReceiptPayload): Promise<ReceiptNote> {
    await this.requireProject(payload.projectId || DEFAULT_PROJECT_ID);
    return sqliteCreateReceipt(this.db, payload, nowIso());
  }

  async updateReceipt(id: number, patch: UpdateReceiptPayload): Promise<ReceiptNote | null> {
    if (patch.projectId !== undefined) await this.requireProject(patch.projectId);
    return sqliteUpdateReceipt(this.db, id, patch, nowIso());
  }

  async deleteReceipt(id: number): Promise<void> {
    await sqliteDeleteReceipt(this.db, id);
  }

  async commitFreeformReceiptToCalendar(id: number): Promise<{ receipt: ReceiptNote | null; createdCount: number }> {
    const receipt = await this.getReceipt(id);
    if (!receipt || receipt.kind !== "freeform" || receipt.syncedToCalendarAt) {
      return { receipt, createdCount: 0 };
    }
    const payloads = buildFreeformCalendarPayloads(receipt);
    let createdCount = 0;
    for (const p of payloads) {
      const created = await this.createTask(p);
      await this.updateTask(created.id, { isCompleted: true });
      if (created.subtasks?.length) {
        for (const st of created.subtasks) {
          await this.toggleSubtask(st.id, receipt.noteDate, true);
        }
      }
      createdCount += 1;
    }
    const updated = await this.updateReceipt(id, { syncedToCalendarAt: nowIso() });
    return { receipt: updated, createdCount };
  }

  async getSetting<T>(key: string, fallback: T): Promise<T> {
    const rows = await this.db.select<SqlRow[]>(`SELECT value FROM settings WHERE key = ?`, [key]);
    if (!rows.length) return fallback;
    try {
      return JSON.parse(rows[0].value as string) as T;
    } catch {
      return rows[0].value as T;
    }
  }

  async setSetting(key: string, value: unknown): Promise<void> {
    await this.db.execute(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?`, [key, JSON.stringify(value), JSON.stringify(value)]);
  }

  dbInfo() {
    return "sqlite";
  }
}

/* ================= 内存实现（浏览器预览） ================= */

export class MemoryDb implements Db {
  private companies: Company[] = [{ id: DEFAULT_COMPANY_ID, name: DEFAULT_COMPANY_NAME, createdAt: nowIso() }];
  private nextCompanyId = DEFAULT_COMPANY_ID + 1;
  private projects: Project[] = [{ id: DEFAULT_PROJECT_ID, companyId: DEFAULT_COMPANY_ID, name: DEFAULT_PROJECT_NAME, createdAt: nowIso() }];
  private nextProjectId = DEFAULT_PROJECT_ID + 1;
  private tasks: Task[] = [];
  private taskOccurrences: TaskOccurrenceRow[] = [];
  private subtasks: Subtask[] = [];
  private subtaskOccurrences: SubtaskOccurrenceRow[] = [];
  private defs: CheckinDefinition[] = [];
  private entries: CheckinEntry[] = [];
  private notes: DailyNote[] = [];
  private achievementDefs: Array<{ id: number; key: string; title: string; description: string; icon: string }> = [];
  private earned: Array<{ definitionId: number; earnedAt: string }> = [];
  private receipts: ReceiptNote[] = [];
  private nextReceiptId = 1;
  private settings: Record<string, string> = {};
  private nextId = 1;

  private ensureSeeded() {
    if (this.achievementDefs.length) return;
    this.achievementDefs = [
      { id: 1, key: 'streak_3', title: '初出茅庐', description: '连续打卡 3 天', icon: '🌱' },
      { id: 2, key: 'streak_7', title: '一周坚持', description: '连续打卡 7 天', icon: '🔥' },
      { id: 3, key: 'streak_30', title: '月度达人', description: '连续打卡 30 天', icon: '⭐' },
      { id: 4, key: 'streak_100', title: '百日坚守', description: '连续打卡 100 天', icon: '🏆' },
      { id: 5, key: 'perfect_week', title: '完美一周', description: '某一周完成率达到 100%', icon: '💎' },
      { id: 6, key: 'all_done_today', title: '今日清零', description: '完成当天所有任务', icon: '✅' },
    ];
  }

  private nid() { return this.nextId++; }

  async listCompanies(): Promise<Company[]> { return this.companies.map((company) => ({ ...company })); }

  async createCompany(name: string): Promise<Company> {
    const normalized = normalizeCompanyName(name);
    if (this.companies.some((company) => nameKey(company.name) === nameKey(normalized))) throw new Error(DUPLICATE_COMPANY_ERROR);
    const company = { id: this.nextCompanyId++, name: normalized, createdAt: nowIso() };
    this.companies.push(company);
    return { ...company };
  }

  async renameCompany(id: number, name: string): Promise<Company> {
    const normalized = normalizeCompanyName(name);
    const company = this.companies.find((item) => item.id === id);
    if (!company) throw new Error(COMPANY_EXISTS_ERROR);
    if (this.companies.some((item) => item.id !== id && nameKey(item.name) === nameKey(normalized))) throw new Error(DUPLICATE_COMPANY_ERROR);
    company.name = normalized;
    return { ...company };
  }

  async listProjects(): Promise<Project[]> { return this.projects.map((project) => ({ ...project })); }

  private requireProject(projectId: number): void {
    if (!this.projects.some((project) => project.id === projectId)) throw new Error(PROJECT_EXISTS_ERROR);
  }

  private validateProjectCompany(name: string, companyId: number, projectId?: number): void {
    if (!this.companies.some((company) => company.id === companyId)) throw new Error(COMPANY_EXISTS_ERROR);
    const sameName = this.projects.some((item) =>
      item.id !== projectId && item.companyId === companyId && nameKey(item.name) === nameKey(name));
    if (sameName) throw new Error(DUPLICATE_PROJECT_ERROR);
  }

  async createProject(name: string, companyId = DEFAULT_COMPANY_ID): Promise<Project> {
    const normalized = normalizeProjectName(name);
    this.validateProjectCompany(normalized, companyId);
    const project = { id: this.nextProjectId++, companyId, name: normalized, createdAt: nowIso() };
    this.projects.push(project);
    return { ...project };
  }

  async updateProject(id: number, patch: ProjectPatch): Promise<Project> {
    const name = patch.name === undefined ? undefined : normalizeProjectName(patch.name);
    if (!isEntityId(id)) throw new Error(PROJECT_EXISTS_ERROR);
    if (patch.companyId !== undefined && !isEntityId(patch.companyId)) throw new Error(COMPANY_EXISTS_ERROR);
    const project = this.projects.find((item) => item.id === id);
    if (!project) throw new Error(PROJECT_EXISTS_ERROR);
    const nextName = name ?? project.name;
    const companyId = patch.companyId ?? project.companyId;
    this.validateProjectCompany(nextName, companyId, id);
    project.name = nextName;
    project.companyId = companyId;
    return { ...project };
  }

  async getWorkspaceScope(): Promise<WorkspaceScope> {
    return readWorkspaceScope(this);
  }

  async setWorkspaceScope(scope: WorkspaceScope): Promise<void> {
    await writeWorkspaceScope(this, scope);
  }

  private listRaw(start: string, end: string, scope: WorkspaceScope): TaskListRaw {
    const projectIds = projectIdsInScope(scope, this.projects);
    const tasks = this.tasks.filter((t) => {
      if (t.deletedAt) return false;
      if (projectIds && !projectIds.has(t.projectId)) return false;
      if (!t.recurrenceType) return t.dueDate >= start && t.dueDate <= end;
      return t.dueDate <= end && (!t.recurrenceEnd || t.recurrenceEnd >= start);
    });
    const occurrences = this.taskOccurrences.filter((o) => o.date >= start && o.date <= end);
    const st = this.subtasks.filter((s) => tasks.some((t) => t.id === s.taskId));
    const so = this.subtaskOccurrences.filter((o) => o.date >= start && o.date <= end);
    return { tasks, occurrences, subtasks: st, subtaskOccurrences: so };
  }

  private checkAndMarkFailed() {
    const today = todayStr();
    if (this.settings["lastFailedCheckDate"] === today) return;
    for (const t of this.tasks) {
      if (t.dueDate < today && !t.isCompleted && !t.isFailed) {
        t.isFailed = true;
        t.updatedAt = nowIso();
      }
    }
    this.settings["lastFailedCheckDate"] = today;
  }

  async listTasks(start: string, end: string, scope = ALL_WORKSPACE_SCOPE): Promise<TaskListItem[]> {
    this.checkAndMarkFailed();
    return buildTaskList(this.listRaw(start, end, scope), start, end);
  }

  /**
   * 导出快照：用完整私有集合构造与 SQLite 相同的 raw，再交给同一个纯选择器，
   * 不调用 checkAndMarkFailed，也不修改任何任务或子任务状态。
   */
  async getTaskExportSnapshot(options: TaskExportOptions): Promise<TaskExportSnapshot> {
    const projectIds = projectIdsInScope(resolveTaskExportScope(options), this.projects);
    const capturedAt = new Date();
    const today = format(capturedAt, "yyyy-MM-dd");
    const tasks = this.tasks.filter(
      (task) => !task.deletedAt && !task.isCompleted && (!task.recurrenceType || options.includeRecurring)
        && (!projectIds || projectIds.has(task.projectId)),
    );
    const taskIds = new Set(tasks.map((task) => task.id));
    const subtasks = this.subtasks.filter((subtask) => taskIds.has(subtask.taskId));
    const subtaskIds = new Set(subtasks.map((subtask) => subtask.id));
    return buildTaskExportSnapshot(
      {
        tasks: tasks.map((task) => ({ ...task })),
        // 只保留仍有意义的状态记录：循环任务今天及之后、子任务同一起始日期。
        occurrences: this.taskOccurrences
          .filter((occurrence) => taskIds.has(occurrence.taskId) && occurrence.date >= today)
          .map((occurrence) => ({ ...occurrence })),
        subtasks: subtasks.map((subtask) => ({ ...subtask })),
        subtaskOccurrences: this.subtaskOccurrences
          .filter((occurrence) => subtaskIds.has(occurrence.subtaskId) && occurrence.date >= today)
          .map((occurrence) => ({ ...occurrence })),
        capturedAt: capturedAt.toISOString(),
        today,
        projects: this.projects.map((project) => ({ ...project })),
        companies: this.companies.map((company) => ({ ...company })),
      },
      options,
    );
  }

  async createTask(payload: CreateTaskPayload): Promise<Task> {
    const projectId = payload.projectId ?? DEFAULT_PROJECT_ID;
    this.requireProject(projectId);
    const ts = nowIso();
    const today = todayStr();
    const isHistoricalFailed = !payload.recurrenceType && payload.dueDate < today;
    const task: Task = {
      id: this.nid(),
      projectId,
      title: payload.title,
      priority: payload.priority ?? "none",
      dueDate: payload.dueDate,
      isCompleted: false,
      isFailed: isHistoricalFailed,
      completedAt: null,
      notes: payload.notes ?? null,
      recurrenceType: payload.recurrenceType ?? null,
      recurrenceEnd: payload.recurrenceEnd ?? null,
      deletedAt: null,
      createdAt: ts,
      updatedAt: ts,
    };
    this.tasks.push(task);
    if (payload.subtasks?.length) {
      // 与 SQLite 版保持一致：返回值带上子任务，避免新建任务在 UI 上看不到子任务
      task.subtasks = payload.subtasks.map((title, i) => {
        const st: Subtask = { id: this.nid(), taskId: task.id, title, sortOrder: i, createdAt: ts, updatedAt: ts };
        this.subtasks.push(st);
        return { ...st };
      });
    }
    return task;
  }

  async updateTask(id: number, patch: UpdateTaskPayload): Promise<Task> {
    if (patch.projectId !== undefined) this.requireProject(patch.projectId);
    const { occurrenceDate: _occ, ...rest } = patch;
    const task = this.tasks.find((t) => t.id === id);
    if (!task) throw new Error("任务不存在");
    if (rest.recurrenceEnd !== undefined && task.recurrenceType && rest.recurrenceEnd) {
      this.taskOccurrences = this.taskOccurrences.filter((o) => !(o.taskId === id && o.date > rest.recurrenceEnd!));
    }
    // 与 SQLite 版一致：非循环任务改期时迁移子任务完成记录
    if (rest.dueDate !== undefined && rest.dueDate !== task.dueDate && !task.recurrenceType) {
      const oldDate = task.dueDate;
      const ids = new Set(this.subtasks.filter((s) => s.taskId === id).map((s) => s.id));
      for (const o of this.subtaskOccurrences.filter((o) => ids.has(o.subtaskId) && o.date === oldDate)) {
        const target = this.subtaskOccurrences.find((t) => t.subtaskId === o.subtaskId && t.date === rest.dueDate);
        if (target) target.isCompleted = o.isCompleted;
        else o.date = rest.dueDate;
      }
      this.subtaskOccurrences = this.subtaskOccurrences.filter((o) => !(ids.has(o.subtaskId) && o.date === oldDate));
    }
    Object.assign(task, rest, { updatedAt: nowIso() });
    if (rest.isCompleted) task.completedAt = nowIso();
    // 与 SQLite 版一致：返回值带上子任务（含当日完成状态），调用方会直接用该对象渲染
    const subs = this.subtasks.filter((s) => s.taskId === id).sort((a, b) => a.sortOrder - b.sortOrder);
    task.subtasks = subs.map((s) => ({
      ...s,
      isCompleted: this.subtaskOccurrences.some((o) => o.subtaskId === s.id && o.date === task.dueDate && o.isCompleted),
    }));
    return task;
  }

  async updateOccurrence(taskId: number, date: string, patch: { isCompleted?: boolean; isFailed?: boolean }): Promise<void> {
    const occ = this.taskOccurrences.find((o) => o.taskId === taskId && o.date === date);
    if (occ) {
      if (patch.isCompleted !== undefined) occ.isCompleted = patch.isCompleted;
      if (patch.isFailed !== undefined) occ.isFailed = patch.isFailed;
    } else {
      this.taskOccurrences.push({ id: this.nid(), taskId, date, isCompleted: patch.isCompleted ?? false, isFailed: patch.isFailed ?? false, isSkipped: false });
    }
  }

  async deleteTask(id: number): Promise<void> {
    const task = this.tasks.find((t) => t.id === id);
    if (task) { task.deletedAt = nowIso(); task.updatedAt = nowIso(); }
  }

  async markFailed(ids: number[]): Promise<void> {
    for (const t of this.tasks) {
      if (ids.includes(t.id)) { t.isFailed = true; t.updatedAt = nowIso(); }
    }
  }

  async skipOccurrence(taskId: number, date: string): Promise<void> {
    const occ = this.taskOccurrences.find((o) => o.taskId === taskId && o.date === date);
    if (occ) occ.isSkipped = true;
    else this.taskOccurrences.push({ id: this.nid(), taskId, date, isCompleted: false, isFailed: false, isSkipped: true });
  }

  async deleteFromDate(taskId: number, date: string): Promise<void> {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return;
    const prevDay = format(subDays(parseISO(date), 1), "yyyy-MM-dd");
    if (date <= task.dueDate) {
      await this.deleteTask(taskId);
    } else {
      task.recurrenceEnd = prevDay;
      task.updatedAt = nowIso();
      this.taskOccurrences = this.taskOccurrences.filter((o) => !(o.taskId === taskId && o.date >= date));
    }
  }

  async deleteBeforeDate(taskId: number, date: string): Promise<void> {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task || !task.recurrenceType) return;
    // 所选日期已覆盖序列末尾：整条任务移入回收站
    if (task.recurrenceEnd && date >= task.recurrenceEnd) {
      await this.deleteTask(taskId);
      return;
    }
    if (date < task.dueDate) return;
    // 与 SQLite 版一致：循环规则锚点不能前移，把该日期（含）之前的循环日批量标记跳过
    const start = parseISO(task.dueDate);
    const until = parseISO(date);
    for (let day = start; !isAfter(day, until); day = addDays(day, 1)) {
      if (!matchesRecurrence(day, start, task.recurrenceType)) continue;
      const d = format(day, "yyyy-MM-dd");
      const occ = this.taskOccurrences.find((o) => o.taskId === taskId && o.date === d);
      if (occ) occ.isSkipped = true;
      else this.taskOccurrences.push({ id: this.nid(), taskId, date: d, isCompleted: false, isFailed: false, isSkipped: true });
    }
  }

  /** 内存版：按序号把弹窗勾选状态落到新任务的子任务上 */
  private applySubtaskCompletionMem(newSubtasks: Subtask[], items: SubtaskPatchItem[], date: string): void {
    for (let i = 0; i < items.length && i < newSubtasks.length; i++) {
      const done = items[i].isCompleted;
      if (done === undefined) continue;
      const occ = this.subtaskOccurrences.find((o) => o.subtaskId === newSubtasks[i].id && o.date === date);
      if (occ) occ.isCompleted = done;
      else this.subtaskOccurrences.push({ id: this.nid(), subtaskId: newSubtasks[i].id, date, isCompleted: done });
    }
  }

  async detachOccurrence(taskId: number, date: string, patch: { projectId?: number; title?: string; priority?: Priority; notes?: string; subtasks?: SubtaskPatchItem[] }): Promise<Task | null> {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return null;
    if (patch.projectId !== undefined) this.requireProject(patch.projectId);
    await this.skipOccurrence(taskId, date);
    const titles = patch.subtasks?.map((s) => s.title.trim()).filter(Boolean);
    const newTask = await this.createTask({ projectId: patch.projectId ?? task.projectId, title: patch.title ?? task.title, priority: patch.priority ?? task.priority, dueDate: date, notes: patch.notes !== undefined ? patch.notes || undefined : task.notes ?? undefined, subtasks: titles?.length ? titles : undefined });
    if (patch.subtasks?.length && newTask.subtasks?.length) {
      this.applySubtaskCompletionMem(newTask.subtasks, patch.subtasks, date);
    }
    return newTask;
  }

  async splitFromDate(taskId: number, date: string, patch: { projectId?: number; title?: string; priority?: Priority; notes?: string; recurrenceEnd?: string; subtasks?: SubtaskPatchItem[] }): Promise<Task | null> {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return null;
    if (patch.projectId !== undefined) this.requireProject(patch.projectId);
    const prevDay = format(subDays(parseISO(date), 1), "yyyy-MM-dd");
    if (date <= task.dueDate) {
      const updated = await this.updateTask(taskId, { projectId: patch.projectId ?? task.projectId, title: patch.title ?? task.title, priority: patch.priority ?? task.priority, notes: patch.notes !== undefined ? patch.notes || undefined : task.notes ?? undefined, recurrenceEnd: patch.recurrenceEnd !== undefined ? patch.recurrenceEnd || null : task.recurrenceEnd });
      if (patch.subtasks) {
        await this.updateSubtasks(taskId, patch.subtasks.map((s) => ({ id: s.id, title: s.title.trim() })).filter((s) => s.title.length > 0));
        for (const s of patch.subtasks) {
          if (!s.id || s.isCompleted === undefined || !s.title.trim()) continue;
          const occ = this.subtaskOccurrences.find((o) => o.subtaskId === s.id && o.date === date);
          if (occ) occ.isCompleted = s.isCompleted;
          else this.subtaskOccurrences.push({ id: this.nid(), subtaskId: s.id, date, isCompleted: s.isCompleted });
        }
      }
      return updated;
    }
    const existingOcc = this.taskOccurrences.find((o) => o.taskId === taskId && o.date === date);
    const originalRecurrenceEnd = task.recurrenceEnd;
    task.recurrenceEnd = prevDay;
    task.updatedAt = nowIso();
    this.taskOccurrences = this.taskOccurrences.filter((o) => !(o.taskId === taskId && o.date >= date));
    const newRecurrenceEnd = patch.recurrenceEnd !== undefined ? patch.recurrenceEnd || null : originalRecurrenceEnd;
    const titles = patch.subtasks?.map((s) => s.title.trim()).filter(Boolean);
    const newTask = await this.createTask({ projectId: patch.projectId ?? task.projectId, title: patch.title ?? task.title, priority: patch.priority ?? task.priority, dueDate: date, notes: patch.notes !== undefined ? patch.notes || undefined : task.notes ?? undefined, recurrenceType: task.recurrenceType ?? undefined, recurrenceEnd: newRecurrenceEnd ?? undefined, subtasks: titles?.length ? titles : undefined });
    if (patch.subtasks?.length && newTask.subtasks?.length) {
      // 保留历史进度：date 起的完成记录按原子任务 id 迁移到新序列对应子任务上
      const snapshot = [...this.subtaskOccurrences];
      for (let i = 0; i < patch.subtasks.length && i < newTask.subtasks.length; i++) {
        const oldId = patch.subtasks[i].id;
        if (!oldId) continue;
        for (const o of snapshot) {
          if (o.subtaskId === oldId && o.date >= date) {
            this.subtaskOccurrences.push({ id: this.nid(), subtaskId: newTask.subtasks[i].id, date: o.date, isCompleted: o.isCompleted });
          }
        }
      }
      // 当天勾选以弹窗状态为准
      this.applySubtaskCompletionMem(newTask.subtasks, patch.subtasks, date);
    }
    if (existingOcc && (existingOcc.isCompleted || existingOcc.isFailed || existingOcc.isSkipped)) {
      this.taskOccurrences.push({ id: this.nid(), taskId: newTask.id, date, isCompleted: existingOcc.isCompleted, isFailed: existingOcc.isFailed, isSkipped: existingOcc.isSkipped });
    }
    return newTask;
  }

  async toggleSubtask(subtaskId: number, date: string, isCompleted: boolean): Promise<void> {
    const occ = this.subtaskOccurrences.find((o) => o.subtaskId === subtaskId && o.date === date);
    if (occ) occ.isCompleted = isCompleted;
    else this.subtaskOccurrences.push({ id: this.nid(), subtaskId, date, isCompleted });
  }

  async updateSubtasks(taskId: number, items: { id?: number; title: string }[]): Promise<void> {
    const existing = this.subtasks.filter((s) => s.taskId === taskId);
    const incomingIds = new Set(items.filter((i) => i.id).map((i) => i.id!));
    for (const s of existing) {
      if (!incomingIds.has(s.id)) {
        this.subtasks = this.subtasks.filter((x) => x.id !== s.id);
        this.subtaskOccurrences = this.subtaskOccurrences.filter((o) => o.subtaskId !== s.id);
      }
    }
    const ts = nowIso();
    items.forEach((item, i) => {
      const title = item.title.trim();
      if (item.id) {
        const s = this.subtasks.find((x) => x.id === item.id);
        if (s) { s.title = title; s.sortOrder = i; s.updatedAt = ts; return; }
      }
      if (title) this.subtasks.push({ id: this.nid(), taskId, title, sortOrder: i, createdAt: ts, updatedAt: ts });
    });
  }

  async listDeleted(scope = ALL_WORKSPACE_SCOPE): Promise<Task[]> {
    const projectIds = projectIdsInScope(scope, this.projects);
    const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    return this.tasks.filter((t) => t.deletedAt && t.deletedAt >= cutoff && (!projectIds || projectIds.has(t.projectId))).sort((a, b) => (b.deletedAt ?? "").localeCompare(a.deletedAt ?? ""));
  }

  async restore(id: number): Promise<Task> {
    const task = this.tasks.find((t) => t.id === id);
    if (!task) throw new Error("任务不存在");
    task.deletedAt = null;
    task.updatedAt = nowIso();
    return task;
  }

  async purgeTrashed(id: number): Promise<void> {
    this.purgeTasks(new Set([id]));
  }

  private purgeTasks(ids: ReadonlySet<number>): void {
    if (!ids.size) return;
    const subtaskIds = new Set(this.subtasks.filter((subtask) => ids.has(subtask.taskId)).map((subtask) => subtask.id));
    this.tasks = this.tasks.filter((task) => !ids.has(task.id));
    this.taskOccurrences = this.taskOccurrences.filter((occurrence) => !ids.has(occurrence.taskId));
    this.subtasks = this.subtasks.filter((subtask) => !ids.has(subtask.taskId));
    this.subtaskOccurrences = this.subtaskOccurrences.filter((occurrence) => !subtaskIds.has(occurrence.subtaskId));
  }

  async emptyTrash(scope = ALL_WORKSPACE_SCOPE): Promise<void> {
    const projectIds = projectIdsInScope(scope, this.projects);
    const trashed = this.tasks.filter((task) => task.deletedAt && (!projectIds || projectIds.has(task.projectId)));
    this.purgeTasks(new Set(trashed.map((task) => task.id)));
  }

  async listCheckinDefs(): Promise<CheckinDefinition[]> {
    return [...this.defs].filter((d) => !d.archivedAt).sort((a, b) => a.sortOrder - b.sortOrder);
  }

  async createCheckinDef(payload: CreateCheckinDefPayload): Promise<CheckinDefinition> {
    const def: CheckinDefinition = {
      id: this.nid(),
      name: payload.name,
      type: payload.type,
      unit: payload.unit ?? null,
      sortOrder: this.defs.filter((d) => !d.archivedAt).length,
      archivedAt: null,
      startDate: payload.startDate ?? null,
      endDate: payload.endDate ?? null,
      frequency: payload.frequency ?? "daily",
      createdAt: nowIso(),
    };
    this.defs.push(def);
    return def;
  }

  async updateCheckinDef(id: number, patch: Partial<CreateCheckinDefPayload>): Promise<CheckinDefinition> {
    const def = this.defs.find((d) => d.id === id);
    if (!def) throw new Error("打卡定义不存在");
    Object.assign(def, patch);
    return def;
  }

  async archiveCheckinDef(id: number): Promise<void> {
    const def = this.defs.find((d) => d.id === id);
    if (def) def.archivedAt = nowIso();
  }

  async deleteCheckinDef(id: number, date: string, scope: "this" | "before" | "future"): Promise<void> {
    const def = this.defs.find((d) => d.id === id);
    if (!def) return;
    if (scope === "this") {
      def.skipDates = Array.from(new Set([...(def.skipDates ?? []), date])).sort();
      return;
    }
    if (scope === "before") {
      const nextDay = format(addDays(parseISO(date), 1), "yyyy-MM-dd");
      if (def.endDate && nextDay > def.endDate) {
        def.archivedAt = nowIso();
        return;
      }
      def.startDate = nextDay;
      return;
    }
    const prevDay = format(subDays(parseISO(date), 1), "yyyy-MM-dd");
    if (def.startDate && prevDay < def.startDate) {
      def.archivedAt = nowIso();
      return;
    }
    def.endDate = prevDay;
  }

  async reorderCheckinDefs(orderedIds: number[]): Promise<void> {
    orderedIds.forEach((id, i) => {
      const def = this.defs.find((d) => d.id === id);
      if (def) def.sortOrder = i;
    });
  }

  async getCheckinEntries(start: string, end: string): Promise<CheckinEntry[]> {
    return this.entries.filter((e) => e.entryDate >= start && e.entryDate <= end).sort((a, b) => a.entryDate.localeCompare(b.entryDate));
  }

  async upsertCheckinEntry(payload: UpsertCheckinEntryPayload): Promise<CheckinEntry> {
    const ts = nowIso();
    const existing = this.entries.find((e) => e.definitionId === payload.definitionId && e.entryDate === payload.entryDate);
    if (existing) {
      existing.value = payload.value;
      existing.updatedAt = ts;
      return existing;
    }
    const entry: CheckinEntry = { id: this.nid(), definitionId: payload.definitionId, entryDate: payload.entryDate, value: payload.value, updatedAt: ts };
    this.entries.push(entry);
    return entry;
  }

  async getNote(date: string): Promise<DailyNote | null> {
    return this.notes.find((n) => n.noteDate === date) ?? null;
  }

  async upsertNote(date: string, content: string): Promise<DailyNote> {
    const ts = nowIso();
    const existing = this.notes.find((n) => n.noteDate === date);
    if (existing) { existing.content = content; existing.updatedAt = ts; return existing; }
    const note: DailyNote = { id: this.nid(), noteDate: date, content, updatedAt: ts };
    this.notes.push(note);
    return note;
  }

  async completion(range: TimeRange, scope = ALL_WORKSPACE_SCOPE): Promise<import("@/shared/types").CompletionStats> {
    const { start, end } = getDateRange(range);
    const today = todayStr();
    const raw = this.listRaw(start, end, scope);
    const occMap = new Map(raw.occurrences.map((o) => [`${o.taskId}:${o.date}`, { isCompleted: o.isCompleted, isFailed: o.isFailed, isSkipped: o.isSkipped }]));
    const recurringItems = raw.tasks.filter((t) => t.recurrenceType).flatMap((t) => expandRecurringStats(t, occMap, start, end, today));
    const all = [
      ...raw.tasks.filter((t) => !t.recurrenceType).map((t) => ({ date: t.dueDate, isCompleted: t.isCompleted, isFailed: t.isFailed })),
      ...recurringItems,
    ];
    const dayMap: Record<string, { completed: number; failed: number; total: number }> = {};
    for (const d of eachDayOfInterval({ start: parseISO(start), end: parseISO(end) })) dayMap[format(d, "yyyy-MM-dd")] = { completed: 0, failed: 0, total: 0 };
    for (const item of all) {
      const bucket = dayMap[item.date];
      if (!bucket) continue;
      bucket.total++;
      if (item.isCompleted) bucket.completed++;
      else if (item.isFailed) bucket.failed++;
    }
    const byDay = Object.entries(dayMap).map(([date, v]) => ({ date, ...v, rate: v.total > 0 ? Math.round((v.completed / v.total) * 100) : 0 }));
    const overall = all.reduce((acc, item) => { acc.total++; if (item.isCompleted) acc.completed++; else if (item.isFailed) acc.failed++; else acc.pending++; return acc; }, { completed: 0, failed: 0, pending: 0, total: 0 });
    return { overall: { ...overall, rate: overall.total > 0 ? Math.round((overall.completed / overall.total) * 100) : 0 }, byDay };
  }

  async numericTrend(defId: number, range: TimeRange): Promise<TrendPoint[]> {
    const { start, end } = getDateRange(range);
    const def = this.defs.find((d) => d.id === defId);
    return this.entries
      .filter((e) => e.definitionId === defId && e.entryDate >= start && e.entryDate <= end)
      .sort((a, b) => a.entryDate.localeCompare(b.entryDate))
      .map((e) => {
        let value = 0;
        if (def?.type === "time") {
          const [h, m] = e.value.split(":").map(Number);
          value = !isNaN(h) ? h * 60 + (m || 0) : 0;
        } else {
          value = parseFloat(e.value) || 0;
        }
        return { date: e.entryDate, value };
      });
  }

  async streakSummary(scope = ALL_WORKSPACE_SCOPE): Promise<StreakData> {
    const projectIds = projectIdsInScope(scope, this.projects);
    return computeStreakFrom(this.tasks.filter((t) => !t.deletedAt && t.dueDate <= todayStr() && (!projectIds || projectIds.has(t.projectId))));
  }

  async taskTrend(range: TimeRange, scope = ALL_WORKSPACE_SCOPE): Promise<import("@/shared/types").TaskTrendStats[]> {
    const { start, end } = getDateRange(range);
    const today = todayStr();
    const raw = this.listRaw(start, end, scope);
    return raw.tasks
      .map((task) => {
        let completedCount = 0;
        let failedCount = 0;
        let totalCount = 0;
        let streak = 0;
        if (task.recurrenceType) {
          const occMap = new Map(raw.occurrences.filter((o) => o.taskId === task.id).map((o) => [`${o.taskId}:${o.date}`, { isCompleted: o.isCompleted, isFailed: o.isFailed, isSkipped: o.isSkipped }]));
          const items = expandRecurringStats(task, occMap, start, end, today);
          totalCount = items.length;
          completedCount = items.filter((i) => i.isCompleted).length;
          failedCount = items.filter((i) => i.isFailed).length;
          const completedDates = items.filter((i) => i.isCompleted).map((i) => i.date).sort().reverse();
          for (const d of completedDates) {
            if (d <= end) streak++;
            else break;
          }
        } else {
          totalCount = 1;
          if (task.isCompleted) { completedCount = 1; streak = 1; }
          if (task.isFailed) failedCount = 1;
        }
        return { taskId: task.id, projectId: task.projectId, title: task.title, completedCount, failedCount, totalCount, streak, isRecurring: !!task.recurrenceType };
      })
      .filter((t) => t.totalCount > 0);
  }

  async listAchievements(): Promise<Array<{ id: number; key: string; title: string; description: string; icon: string; earned: boolean; earnedAt: string | null }>> {
    this.ensureSeeded();
    return this.achievementDefs.map((d) => {
      const e = this.earned.find((x) => x.definitionId === d.id);
      return { ...d, earned: !!e, earnedAt: e?.earnedAt ?? null };
    });
  }

  async checkAndUnlockAchievements(): Promise<Array<{ id: number; key: string; title: string; description: string; icon: string; earned: boolean; earnedAt: string | null }>> {
    this.ensureSeeded();
    const unlocked: Array<{ id: number; key: string; title: string; description: string; icon: string; earned: boolean; earnedAt: string | null }> = [];
    const streak = await this.streakSummary();
    const milestones: Record<string, number> = { streak_3: 3, streak_7: 7, streak_30: 30, streak_100: 100 };
    for (const [key, milestone] of Object.entries(milestones)) {
      if (streak.currentStreak >= milestone) {
        const def = this.achievementDefs.find((d) => d.key === key);
        if (def && !this.earned.some((x) => x.definitionId === def.id)) {
          this.earned.push({ definitionId: def.id, earnedAt: nowIso() });
          unlocked.push({ ...def, earned: true, earnedAt: nowIso() });
        }
      }
    }
    const today = todayStr();
    const todayTasks = this.tasks.filter((t) => !t.deletedAt && t.dueDate === today);
    if (todayTasks.length > 0 && todayTasks.every((t) => t.isCompleted)) {
      const def = this.achievementDefs.find((d) => d.key === "all_done_today");
      if (def && !this.earned.some((x) => x.definitionId === def.id)) {
        this.earned.push({ definitionId: def.id, earnedAt: nowIso() });
        unlocked.push({ ...def, earned: true, earnedAt: nowIso() });
      }
    }
    return unlocked;
  }

  async listReceipts(): Promise<ReceiptNote[]> {
    return this.receipts
      .filter((r) => !r.deletedAt)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id)
      .map((r) => ({ ...r, items: r.items.map((i) => ({ ...i })), linkedTasks: r.linkedTasks.map((l) => ({ ...l })) }));
  }

  async getReceipt(id: number): Promise<ReceiptNote | null> {
    const found = this.receipts.find((r) => r.id === id && !r.deletedAt);
    return found
      ? { ...found, items: found.items.map((i) => ({ ...i })), linkedTasks: found.linkedTasks.map((l) => ({ ...l })) }
      : null;
  }

  async createReceipt(payload: CreateReceiptPayload): Promise<ReceiptNote> {
    const now = nowIso();
    const rec: ReceiptNote = {
      id: this.nextReceiptId++,
      kind: payload.kind,
      projectId: payload.projectId || DEFAULT_PROJECT_ID,
      noteDate: payload.noteDate,
      title: payload.title ?? "",
      listStyle: payload.listStyle ?? "checklist",
      items: (payload.items ?? []).map((it, i) => ({ ...it, sortOrder: it.sortOrder ?? i })),
      linkedMeta: payload.linkedMeta ?? null,
      linkedTasks: (payload.linkedTasks ?? []).map((l, i) => ({ ...l, sortOrder: l.sortOrder ?? i })),
      status: "desktop",
      stackOrder: 0,
      alwaysOnTop: Boolean(payload.alwaysOnTop),
      posX: payload.posX ?? null,
      posY: payload.posY ?? null,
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
    };
    this.receipts.push(rec);
    return (await this.getReceipt(rec.id))!;
  }

  async updateReceipt(id: number, patch: UpdateReceiptPayload): Promise<ReceiptNote | null> {
    const idx = this.receipts.findIndex((r) => r.id === id && !r.deletedAt);
    if (idx < 0) return null;
    this.receipts[idx] = { ...this.receipts[idx], ...patch, updatedAt: nowIso() };
    return this.getReceipt(id);
  }

  async deleteReceipt(id: number): Promise<void> {
    this.receipts = this.receipts.filter((r) => r.id !== id);
  }

  async commitFreeformReceiptToCalendar(id: number): Promise<{ receipt: ReceiptNote | null; createdCount: number }> {
    const receipt = await this.getReceipt(id);
    if (!receipt || receipt.kind !== "freeform" || receipt.syncedToCalendarAt) {
      return { receipt, createdCount: 0 };
    }
    const payloads = buildFreeformCalendarPayloads(receipt);
    let createdCount = 0;
    for (const p of payloads) {
      const created = await this.createTask(p);
      await this.updateTask(created.id, { isCompleted: true });
      if (created.subtasks?.length) {
        for (const st of created.subtasks) {
          await this.toggleSubtask(st.id, receipt.noteDate, true);
        }
      }
      createdCount += 1;
    }
    const updated = await this.updateReceipt(id, { syncedToCalendarAt: nowIso() });
    return { receipt: updated, createdCount };
  }

  async getSetting<T>(key: string, fallback: T): Promise<T> {
    const raw = this.settings[key];
    if (raw == null) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return raw as T;
    }
  }

  async setSetting(key: string, value: unknown): Promise<void> {
    this.settings[key] = JSON.stringify(value);
  }

  dbInfo() {
    return "memory";
  }
}

/* ================= 门面 ================= */

let instance: Db | null = null;
let initPromise: Promise<Db> | null = null;

export function initDb(onTestDataSeeded?: () => void): Promise<Db> {
  if (instance) return Promise.resolve(instance);
  if (!initPromise) {
    initPromise = (async () => {
      if (isTauri) {
        const sqlite = new SqliteDb();
        await sqlite.connect(onTestDataSeeded);
        instance = sqlite;
      } else {
        instance = new MemoryDb();
      }
      return instance;
    })().catch((e) => {
      initPromise = null;
      throw e;
    });
  }
  return initPromise;
}

export function getDb(): Db {
  if (!instance) throw new Error("数据库未初始化，请先调用 initDb()");
  return instance;
}
