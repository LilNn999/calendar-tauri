import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { build } from 'esbuild'
import * as migrations from './project-migration.ts'
import type { Db } from './db.ts'
import type { WorkspaceScope } from './types.ts'

const readMigrationSql = () => ({
  rebuild: readFileSync(new URL('./projects-v4-rebuild.sql', import.meta.url), 'utf8'),
  finalize: readFileSync(new URL('./projects-v4-finalize.sql', import.meta.url), 'utf8'),
})

const all: WorkspaceScope = { type: 'all' }
const projectScope = (projectId: number): WorkspaceScope => ({ type: 'project', projectId })
const companyScope = (companyId: number): WorkspaceScope => ({ type: 'company', companyId })

// 使用真实 SQLite 执行数据层 SQL；所有数据都在内存中，不打开正式库或测试库。
function sqliteAdapter(database: DatabaseSync) {
  return {
    execute: async (sql: string, params: unknown[] = []) => {
      if (sql.split(';').filter((part) => part.trim()).length > 1) {
        database.exec(sql)
        return { rowsAffected: 0, lastInsertId: undefined }
      }
      const result = database.prepare(sql).run(...params as SQLInputValue[])
      return { rowsAffected: Number(result.changes), lastInsertId: Number(result.lastInsertRowid) }
    },
    select: async <T>(sql: string, params: unknown[] = []): Promise<T> =>
      database.prepare(sql).all(...params as SQLInputValue[]).map((row) => ({ ...row })) as T,
  }
}

// 复用 Vite 已有的 esbuild 解析前端路径别名，仅替换桌面数据库连接，业务实现保持原样。
const bundled = await build({
  entryPoints: [fileURLToPath(new URL('./db.ts', import.meta.url))],
  tsconfig: fileURLToPath(new URL('../../tsconfig.app.json', import.meta.url)),
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
  loader: { '.sql': 'text' },
  plugins: [{
    name: '内存 SQLite 连接',
    setup(builder) {
      builder.onResolve({ filter: /^@tauri-apps\/plugin-sql$/ }, () => ({ path: 'sqlite', namespace: '项目测试' }))
      builder.onLoad({ filter: /.*/, namespace: '项目测试' }, () => ({
        contents: 'export default class Database { static async load() { return globalThis.__calendarProjectTestDb } }',
        loader: 'js',
      }))
    },
  }],
})
const dataLayer = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`) as {
  MemoryDb: new () => Db
  SqliteDb: new () => Db & { connect: (onTestDataSeeded?: () => void) => Promise<void> }
}

function dateOffset(offset = 0): string {
  const date = new Date()
  date.setDate(date.getDate() + offset)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

for (const kind of ['SQLite', '浏览器内存'] as const) {
  async function makeDb() {
    if (kind === '浏览器内存') return { db: new dataLayer.MemoryDb(), close: () => {} }
    const database = new DatabaseSync(':memory:')
    const testGlobal = globalThis as typeof globalThis & { __calendarProjectTestDb?: ReturnType<typeof sqliteAdapter> }
    testGlobal.__calendarProjectTestDb = sqliteAdapter(database)
    const db = new dataLayer.SqliteDb()
    await db.connect()
    return { db, close: () => { database.close(); delete testGlobal.__calendarProjectTestDb } }
  }

  test(`${kind}：公司名称可编辑且全局唯一，项目同名规则按公司生效`, async () => {
    const { db, close } = await makeDb()
    try {
      assert.equal((await db.listCompanies())[0].name, '默认公司')
      assert.equal((await db.renameCompany(1, '  Home  ')).name, 'Home')
      const company = await db.createCompany('  Team  ')
      assert.equal(company.name, 'Team')
      await assert.rejects(db.createCompany('team'), /同名/)
      await assert.rejects(db.renameCompany(company.id, 'HOME'), /同名/)
      await assert.rejects(db.createCompany(' '), /公司名称/)
      await assert.rejects(db.renameCompany(company.id, '字'.repeat(41)), /40/)
      await assert.rejects(db.renameCompany(999, '不存在'), /公司不存在/)
      const personal = await db.createProject('  Shared  ')
      const work = await db.createProject('shared', company.id)
      assert.equal(personal.companyId, 1)
      assert.equal(work.companyId, company.id)
      assert.equal((await db.updateProject(work.id, { name: 'Shared' })).name, 'Shared')
      await assert.rejects(db.createProject('SHARED', company.id), /同名/)
      await assert.rejects(db.updateProject(work.id, { companyId: 1 }), /同名/)
      await assert.rejects(db.createProject('无效归属', 999), /公司不存在/)
      await assert.rejects(db.updateProject(work.id, { companyId: 999 }), /公司不存在/)
      assert.deepEqual((await db.listProjects()).find((item) => item.id === work.id), { ...work, name: 'Shared' })
    } finally { close() }
  })

  test(`${kind}：公司和项目分别隔离任务、统计与回收箱，移动项目保留完成记录`, async () => {
    const { db, close } = await makeDb()
    try {
      const company = await db.createCompany('工作公司')
      const scope = companyScope(company.id)
      const first = await db.createProject('项目甲', company.id)
      const second = await db.createProject('项目乙', company.id)
      const today = dateOffset()
      const personal = await db.createTask({ title: '其他公司任务', dueDate: today })
      const recurring = await db.createTask({ title: '循环任务', projectId: first.id, dueDate: today, recurrenceType: 'daily', subtasks: ['完成步骤', '未完成步骤'] })
      const completed = await db.createTask({ title: '普通任务', projectId: second.id, dueDate: today })
      await db.toggleSubtask(recurring.subtasks![0].id, today, true)
      await db.updateOccurrence(recurring.id, today, { isCompleted: true })
      await db.updateTask(completed.id, { isCompleted: true })
      for (const [range, expected] of [[all, [personal.id, recurring.id, completed.id]], [scope, [recurring.id, completed.id]], [projectScope(second.id), [completed.id]]] as const) {
        assert.deepEqual(new Set((await db.listTasks(today, today, range)).map((task) => task.id)), new Set(expected))
        assert.deepEqual(new Set((await db.taskTrend('month', range)).map((row) => row.taskId)), new Set(expected))
        assert.equal((await db.completion('month', range)).overall.total, expected.length)
      }
      assert.equal((await db.streakSummary(all)).currentStreak, 0)
      const before = await db.listTasks(today, today, projectScope(first.id))
      assert.deepEqual(await db.updateProject(first.id, { companyId: 1, name: '迁移项目' }), { ...first, companyId: 1, name: '迁移项目' })
      assert.deepEqual(await db.listTasks(today, today, projectScope(first.id)), before)
      assert.deepEqual((await db.listTasks(today, today, scope)).map((task) => task.id), [completed.id])
      assert.equal((await db.streakSummary(scope)).currentStreak, 1)
      await db.updateOccurrence(recurring.id, today, { isCompleted: false })
      assert.deepEqual((await db.listTasks(today, today, projectScope(first.id)))[0].subtasks.map((item) => item.isCompleted), [true, false])
      for (const task of [personal, recurring, completed]) await db.deleteTask(task.id)
      assert.equal((await db.listDeleted(all)).length, 3)
      assert.deepEqual((await db.listDeleted(scope)).map((task) => task.id), [completed.id])
      assert.deepEqual((await db.listDeleted(projectScope(first.id))).map((task) => task.id), [recurring.id])
      await db.emptyTrash(scope)
      assert.deepEqual(new Set((await db.listDeleted(all)).map((task) => task.id)), new Set([personal.id, recurring.id]))
      assert.deepEqual(await db.listTasks(today, today, companyScope(999)), [])
    } finally { close() }
  })

  test(`${kind}：范围持久化，兼容旧选择并验证公司和项目`, async () => {
    const { db, close } = await makeDb()
    try {
      assert.deepEqual(await db.getWorkspaceScope(), projectScope(1))
      const company = await db.createCompany('没有项目的公司')
      const project = await db.createProject('历史项目')
      await db.setSetting('selectedProjectId', project.id)
      assert.deepEqual(await db.getWorkspaceScope(), projectScope(project.id))
      await db.setSetting('selectedProjectId', null)
      assert.deepEqual(await db.getWorkspaceScope(), all)
      await db.setSetting('selectedProjectId', 999)
      assert.deepEqual(await db.getWorkspaceScope(), projectScope(1))
      for (const scope of [all, projectScope(project.id), companyScope(company.id)]) {
        await db.setWorkspaceScope(scope)
        assert.deepEqual(await db.getSetting('selectedWorkspaceScope', null), scope)
        assert.deepEqual(await db.getWorkspaceScope(), scope)
      }
      await assert.rejects(db.setWorkspaceScope(companyScope(999)), /公司不存在/)
      await assert.rejects(db.setWorkspaceScope(projectScope(999)), /项目不存在/)
      const invalid = { type: 'company', companyId: '1' } as unknown as WorkspaceScope
      await assert.rejects(db.setWorkspaceScope(invalid), /请选择有效的工作区范围/)
      await assert.rejects(db.listTasks(dateOffset(), dateOffset(), invalid), /请选择有效的工作区范围/)
      await assert.rejects(db.listDeleted(invalid), /请选择有效的工作区范围/)
      await assert.rejects(db.emptyTrash(invalid), /请选择有效的工作区范围/)
      await assert.rejects(db.completion('month', invalid), /请选择有效的工作区范围/)
      assert.deepEqual(await db.getWorkspaceScope(), companyScope(company.id))
      await db.setSetting('selectedProjectId', null)
      await db.setSetting('selectedWorkspaceScope', companyScope(999))
      assert.deepEqual(await db.getWorkspaceScope(), projectScope(1))
      const note = await db.upsertNote(dateOffset(), '全局备注')
      const definition = await db.createCheckinDef({ name: '全局打卡', type: 'boolean' })
      await db.setWorkspaceScope(companyScope(company.id))
      assert.deepEqual(await db.getNote(dateOffset()), note)
      assert.equal((await db.listCheckinDefs())[0].id, definition.id)
    } finally { close() }
  })

  test(`${kind}：普通及循环任务按项目隔离，全部视图包含两组任务`, async () => {
    const { db, close } = await makeDb()
    try {
      const project = await db.createProject('工作')
      const personal = await db.createTask({ title: '同名任务', dueDate: dateOffset() })
      const recurring = await db.createTask({ title: '同名任务', projectId: project.id, dueDate: dateOffset(), recurrenceType: 'daily', recurrenceEnd: dateOffset(2) })
      assert.equal(personal.projectId, 1)
      assert.deepEqual((await db.listTasks(dateOffset(), dateOffset(2), projectScope(1))).map((task) => task.id), [personal.id])
      const workTasks = await db.listTasks(dateOffset(), dateOffset(2), projectScope(project.id))
      assert.equal(workTasks.length, 3)
      assert.ok(workTasks.every((task) => task.id === recurring.id && task.projectId === project.id && task.isRecurring))
      assert.equal((await db.listTasks(dateOffset(), dateOffset(2), all)).length, 4)
      assert.deepEqual(new Set((await db.taskTrend('month', projectScope(project.id))).map((task) => task.taskId)), new Set([recurring.id]))
      assert.equal((await db.completion('month', projectScope(1))).overall.total, 1)
      assert.equal((await db.completion('month', projectScope(project.id))).overall.total, 1)
      assert.equal((await db.completion('month', all)).overall.total, 2)
    } finally { close() }
  })

  test(`${kind}：项目选择持久化，拒绝空名称、重名和不存在的归属`, async () => {
    const { db, close } = await makeDb()
    try {
      assert.deepEqual(await db.getWorkspaceScope(), projectScope(1))
      const project = await db.createProject('  Study  ')
      assert.equal(project.name, 'Study')
      await db.setWorkspaceScope(projectScope(project.id))
      assert.deepEqual(await db.getWorkspaceScope(), projectScope(project.id))
      await db.setWorkspaceScope(all)
      assert.deepEqual(await db.getWorkspaceScope(), all)
      await assert.rejects(db.createProject(' '), /项目名称/)
      await assert.rejects(db.createProject('study'), /同名/)
      await assert.rejects(db.setWorkspaceScope(projectScope(999)), /项目不存在/)
      await assert.rejects(db.createTask({ title: '无效归属', projectId: 999, dueDate: dateOffset() }), /项目不存在/)
      assert.equal((await db.listTasks(dateOffset(), dateOffset(), all)).length, 0)
      assert.equal((await db.listProjects()).length, 2)
    } finally { close() }
  })

  test(`${kind}：项目改名持久化且保留任务、循环记录、回收箱和当前选择`, async () => {
    const { db, close } = await makeDb()
    try {
      const project = await db.createProject('工作')
      const normal = await db.createTask({ title: '普通任务', projectId: project.id, dueDate: dateOffset(), subtasks: ['已完成', '待完成'] })
      const cycle = await db.createTask({ title: '循环任务', projectId: project.id, dueDate: dateOffset(), recurrenceType: 'daily', subtasks: ['循环步骤'] })
      const trashed = await db.createTask({ title: '回收箱任务', projectId: project.id, dueDate: dateOffset() })
      await db.toggleSubtask(normal.subtasks![0].id, dateOffset(), true)
      await db.updateOccurrence(cycle.id, dateOffset(), { isCompleted: true })
      await db.deleteTask(trashed.id)
      await db.setWorkspaceScope(projectScope(project.id))
      const before = await db.listTasks(dateOffset(), dateOffset(1), projectScope(project.id))
      const renamed = await db.updateProject(project.id, { name: '  工作事务  ' })
      assert.deepEqual(renamed, { ...project, name: '工作事务' })
      assert.equal((await db.listProjects()).find((item) => item.id === project.id)!.name, '工作事务')
      assert.deepEqual(await db.getWorkspaceScope(), projectScope(project.id))
      assert.deepEqual(await db.listTasks(dateOffset(), dateOffset(1), projectScope(project.id)), before)
      assert.deepEqual((await db.listDeleted(projectScope(project.id))).map((task) => task.id), [trashed.id])
      await db.updateProject(1, { name: '个人生活' })
      const defaultTask = await db.createTask({ title: '默认归属', dueDate: dateOffset() })
      assert.equal(defaultTask.projectId, 1)
      await assert.rejects(db.updateProject(project.id, { name: '个人生活' }), /同名/)
      await assert.rejects(db.updateProject(project.id, { name: ' ' }), /项目名称/)
      await assert.rejects(db.updateProject(project.id, { name: '字'.repeat(41) }), /40/)
      await assert.rejects(db.updateProject(999, { name: '不存在' }), /项目不存在/)
      assert.equal((await db.listProjects()).find((item) => item.id === project.id)!.name, '工作事务')
    } finally { close() }
  })

  test(`${kind}：移动普通任务保留子任务真实进度和完成状态`, async () => {
    const { db, close } = await makeDb()
    try {
      const project = await db.createProject('工作')
      const task = await db.createTask({ title: '有子任务', dueDate: dateOffset(), subtasks: ['已完成', '待完成'] })
      await db.toggleSubtask(task.subtasks![0].id, dateOffset(), true)
      await db.updateTask(task.id, { isCompleted: true })
      assert.deepEqual((await db.listTasks(dateOffset(), dateOffset(), projectScope(1)))[0].subtasks.map((subtask) => subtask.isCompleted), [true, true])
      const moved = await db.updateTask(task.id, { projectId: project.id, isCompleted: false })
      assert.equal(moved.projectId, project.id)
      assert.deepEqual(moved.subtasks!.map((subtask) => subtask.isCompleted), [true, false])
      assert.equal((await db.listTasks(dateOffset(), dateOffset(), projectScope(1))).length, 0)
      const workTasks = await db.listTasks(dateOffset(), dateOffset(), projectScope(project.id))
      assert.equal(workTasks.length, 1)
      assert.deepEqual(workTasks[0].subtasks.map((subtask) => subtask.isCompleted), [true, false])
    } finally { close() }
  })

  test(`${kind}：循环母任务完成展示在重新读取和切换项目后保留，取消完成恢复真实进度`, async () => {
    const { db, close } = await makeDb()
    try {
      const project = await db.createProject('工作')
      const task = await db.createTask({ title: '循环子任务', projectId: project.id, dueDate: dateOffset(), recurrenceType: 'daily', subtasks: ['完成步骤', '未完成步骤'] })
      await db.toggleSubtask(task.subtasks![0].id, dateOffset(), true)
      await db.updateOccurrence(task.id, dateOffset(), { isCompleted: true })
      assert.deepEqual((await db.listTasks(dateOffset(), dateOffset(), projectScope(project.id)))[0].subtasks.map((subtask) => subtask.isCompleted), [true, true])
      assert.deepEqual((await db.listTasks(dateOffset(), dateOffset(), all))[0].subtasks.map((subtask) => subtask.isCompleted), [true, true])
      await db.updateOccurrence(task.id, dateOffset(), { isCompleted: false })
      assert.deepEqual((await db.listTasks(dateOffset(), dateOffset(), projectScope(project.id)))[0].subtasks.map((subtask) => subtask.isCompleted), [true, false])
      const nextDay = (await db.listTasks(dateOffset(1), dateOffset(1), projectScope(project.id)))[0]
      assert.equal(nextDay.isCompleted, false)
      assert.deepEqual(nextDay.subtasks.map((subtask) => subtask.isCompleted), [false, false])
    } finally { close() }
  })

  test(`${kind}：循环任务单日修改保留项目，后续拆分可移动到另一个项目`, async () => {
    const { db, close } = await makeDb()
    try {
      const work = await db.createProject('工作')
      const study = await db.createProject('学习')
      const recurring = await db.createTask({ title: '循环任务', projectId: work.id, dueDate: dateOffset(-2), recurrenceType: 'daily', recurrenceEnd: dateOffset(3), subtasks: ['步骤'] })
      const detached = await db.detachOccurrence(recurring.id, dateOffset(-1), { title: '单日修改', subtasks: [{ id: recurring.subtasks![0].id, title: '步骤', isCompleted: true }] })
      assert.equal(detached!.projectId, work.id)
      const split = await db.splitFromDate(recurring.id, dateOffset(), { title: '后续任务', projectId: study.id, subtasks: [{ id: recurring.subtasks![0].id, title: '步骤', isCompleted: true }] })
      assert.equal(split!.projectId, study.id)
      const workTasks = await db.listTasks(dateOffset(-2), dateOffset(3), projectScope(work.id))
      assert.deepEqual(workTasks.map((task) => task.dueDate).sort(), [dateOffset(-2), dateOffset(-1)])
      const studyTasks = await db.listTasks(dateOffset(-2), dateOffset(3), projectScope(study.id))
      assert.equal(studyTasks.length, 4)
      assert.ok(studyTasks.every((task) => task.id === split!.id && task.projectId === study.id))
      assert.equal(studyTasks.find((task) => task.dueDate === dateOffset())!.subtasks[0].isCompleted, true)
      assert.equal((await db.listTasks(dateOffset(-2), dateOffset(3), projectScope(1))).length, 0)
    } finally { close() }
  })

  test(`${kind}：回收箱和清空操作仅处理当前项目，打卡在各项目之间共享`, async () => {
    const { db, close } = await makeDb()
    try {
      const project = await db.createProject('工作')
      const personal = await db.createTask({ title: '个人', dueDate: dateOffset() })
      const work = await db.createTask({ title: '工作', projectId: project.id, dueDate: dateOffset() })
      await db.deleteTask(personal.id)
      await db.deleteTask(work.id)
      assert.deepEqual((await db.listDeleted(projectScope(project.id))).map((task) => task.id), [work.id])
      await db.emptyTrash(projectScope(project.id))
      assert.deepEqual((await db.listDeleted(all)).map((task) => task.id), [personal.id])
      const restored = await db.restore(personal.id)
      assert.equal(restored.projectId, 1)
      const definition = await db.createCheckinDef({ name: '喝水', type: 'boolean' })
      await db.upsertCheckinEntry({ definitionId: definition.id, entryDate: dateOffset(), value: 'true' })
      await db.setWorkspaceScope(projectScope(project.id))
      assert.equal((await db.listCheckinDefs()).length, 1)
      assert.equal((await db.getCheckinEntries(dateOffset(), dateOffset()))[0].value, 'true')
    } finally { close() }
  })
}

test('v2 升级到 v3 不修改旧任务与子任务完成记录，重复迁移保持安全', async () => {
  const database = new DatabaseSync(':memory:')
  try {
    database.exec(`CREATE TABLE tasks (id INTEGER PRIMARY KEY, title TEXT, dueDate TEXT, isCompleted INTEGER);
      CREATE TABLE subtask_occurrences (subtaskId INTEGER, date TEXT, isCompleted INTEGER);
      INSERT INTO tasks VALUES (7, '旧任务', '2026-10-08', 1);
      INSERT INTO subtask_occurrences VALUES (9, '2026-10-08', 1);
      PRAGMA user_version = 2;`)
    const adapter = sqliteAdapter(database)
    await migrations.migrateProjects(adapter)
    await migrations.migrateProjects(adapter)
    const task = database.prepare('SELECT * FROM tasks').get()!
    assert.equal(task.projectId, 1)
    assert.equal(task.isCompleted, 1)
    assert.equal(task.title, '旧任务')
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM projects').get()!.count, 1)
    assert.equal(database.prepare('SELECT isCompleted FROM subtask_occurrences').get()!.isCompleted, 1)
    assert.equal(database.prepare('PRAGMA user_version').get()!.user_version, 3)
  } finally { database.close() }
})

async function makeV3Database() {
  const database = new DatabaseSync(':memory:')
  database.exec(`
    CREATE TABLE tasks (id INTEGER PRIMARY KEY, title TEXT, dueDate TEXT, isCompleted INTEGER);
    CREATE TABLE subtasks (id INTEGER PRIMARY KEY, taskId INTEGER REFERENCES tasks(id), title TEXT);
    CREATE TABLE task_occurrences (taskId INTEGER REFERENCES tasks(id), date TEXT, isCompleted INTEGER);
    CREATE TABLE subtask_occurrences (subtaskId INTEGER REFERENCES subtasks(id), date TEXT, isCompleted INTEGER);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `)
  await migrations.migrateProjects(sqliteAdapter(database))
  database.exec(`
    INSERT INTO projects (id, name, createdAt) VALUES (17, '旧项目', '2026-10-01'), (40, '已删除项目', '2026-10-02');
    DELETE FROM projects WHERE id = 40;
    INSERT INTO tasks VALUES (7, '旧任务', '2026-10-08', 1, 17);
    INSERT INTO subtasks VALUES (9, 7, '旧子任务');
    INSERT INTO task_occurrences VALUES (7, '2026-10-08', 1);
    INSERT INTO subtask_occurrences VALUES (9, '2026-10-08', 1);
  `)
  return database
}

test('v3 数据库经 SqliteDb 无损迁移到 v4，重跑保留新归属与自增序列', async () => {
  const database = await makeV3Database()
  const adapter = sqliteAdapter(database)
  const testGlobal = globalThis as typeof globalThis & { __calendarProjectTestDb?: typeof adapter }
  testGlobal.__calendarProjectTestDb = adapter
  try {
    const originalData = ['tasks', 'subtasks', 'task_occurrences', 'subtask_occurrences']
      .map((table) => database.prepare(`SELECT * FROM ${table}`).all())
    const db = new dataLayer.SqliteDb()
    await db.connect()
    assert.equal(database.prepare('PRAGMA user_version').get()!.user_version, 4)
    assert.deepEqual((await db.listProjects())[1], { id: 17, companyId: 1, name: '旧项目', createdAt: '2026-10-01' })
    assert.deepEqual(['tasks', 'subtasks', 'task_occurrences', 'subtask_occurrences']
      .map((table) => database.prepare(`SELECT * FROM ${table}`).all()), originalData)
    assert.ok(database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_projects_companyId'").get())
    const company = await db.createCompany('新公司')
    const homonym = await db.createProject('旧项目', company.id)
    assert.ok(homonym.id > 40, '自增保留历史最高值')
    await assert.rejects(db.createProject('旧项目'), /同名/)
    assert.throws(() => database.exec("INSERT INTO projects (companyId, name, createdAt) VALUES (999, '无效公司', '')"), /所属公司不存在/)
    assert.throws(() => database.exec('UPDATE projects SET companyId = 999 WHERE id = 17'), /所属公司不存在/)
    assert.throws(() => database.exec("INSERT INTO tasks VALUES (8, '无效项目', '2026-10-08', 0, 999)"), /所属项目不存在/)
    assert.throws(() => database.exec('UPDATE tasks SET projectId = 999 WHERE id = 7'), /所属项目不存在/)
    assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), [])
    const scripts = readMigrationSql()
    await migrations.migrateCompanies(adapter, scripts)
    await db.renameCompany(1, '已重命名的默认公司')
    database.exec('PRAGMA user_version = 3')
    await migrations.migrateCompanies(adapter, scripts)
    assert.equal((await db.listCompanies())[0].name, '已重命名的默认公司')
    assert.deepEqual((await db.listProjects()).find((project) => project.id === homonym.id), homonym)
    assert.ok((await db.createProject('新项目')).id > homonym.id)
  } finally {
    database.close()
    delete testGlobal.__calendarProjectTestDb
  }
})

test('v4 迁移失败时回滚项目重建，下次启动可重新升级', async (context) => {
  const log = context.mock.method(console, 'error', () => {})
  const database = await makeV3Database()
  const adapter = sqliteAdapter(database)
  try {
    const scripts = readMigrationSql()
    await assert.rejects(migrations.migrateCompanies(adapter, { ...scripts, finalize: 'SELECT * FROM missing_table;' }), /公司数据升级失败/)
    assert.match(String(log.mock.calls[0].arguments[1]), /missing_table/)
    assert.equal(database.prepare('PRAGMA user_version').get()!.user_version, 3)
    assert.equal(database.prepare('SELECT name FROM projects WHERE id = 17').get()!.name, '旧项目')
    assert.throws(() => database.exec('UPDATE tasks SET projectId = 999 WHERE id = 7'), /所属项目不存在/)
    await migrations.migrateCompanies(adapter, scripts)
    assert.equal(database.prepare('PRAGMA user_version').get()!.user_version, 4)
  } finally { database.close() }
})

async function connectTestWindow(adapter: ReturnType<typeof sqliteAdapter>, main: boolean, onSeed?: () => void) {
  const testGlobal = globalThis as typeof globalThis & { __calendarProjectTestDb?: typeof adapter }
  testGlobal.__calendarProjectTestDb = adapter
  const db = new dataLayer.SqliteDb()
  Object.assign(db, { isTestDataMode: async () => true, isMainWindow: async () => main })
  try {
    await db.connect(onSeed)
    return db
  } finally { delete testGlobal.__calendarProjectTestDb }
}

test('空白测试库由主窗口写入跨公司示例，悬浮窗先打开也可首次填充', async () => {
  const database = new DatabaseSync(':memory:')
  const adapter = sqliteAdapter(database)
  let seedNotifications = 0
  const onSeed = () => { seedNotifications++ }
  try {
    const floating = await connectTestWindow(adapter, false, onSeed)
    assert.equal(seedNotifications, 0)
    assert.equal((await floating.listCompanies()).length, 1)
    assert.deepEqual(await floating.listTasks(dateOffset(), dateOffset(), all), [])
    const main = await connectTestWindow(adapter, true, onSeed)
    assert.equal(seedNotifications, 1)
    const company = (await main.listCompanies()).find((item) => item.name === '合众伟奇')!
    const tasks = await main.listTasks(dateOffset(), dateOffset(), companyScope(company.id))
    assert.equal(new Set(tasks.map((task) => task.projectId)).size, 2)
    assert.ok((await main.listTasks(dateOffset(), dateOffset(), all)).length > tasks.length)

    await connectTestWindow(adapter, true, onSeed)
    assert.equal(seedNotifications, 1)
    assert.deepEqual(await main.listTasks(dateOffset(), dateOffset(), companyScope(company.id)), tasks)
  } finally { database.close() }
})

test('含用户待办的未标记测试库保留原数据，跳过示例初始化', async () => {
  const database = new DatabaseSync(':memory:')
  const adapter = sqliteAdapter(database)
  try {
    const floating = await connectTestWindow(adapter, false)
    const existing = await floating.createTask({ title: '旧测试库的待办', dueDate: dateOffset() })
    const main = await connectTestWindow(adapter, true)
    assert.equal((await main.listCompanies()).length, 1)
    assert.deepEqual((await main.listTasks(dateOffset(), dateOffset(), all)).map((task) => task.id), [existing.id])
  } finally { database.close() }
})

test('测试库样例写入中断后再次打开，已写入的样例保留一份', async (context) => {
  context.mock.method(console, 'error', () => {})
  const database = new DatabaseSync(':memory:')
  const adapter = sqliteAdapter(database)
  let addedTasks = 0
  try {
    await connectTestWindow({
      ...adapter,
      execute: (sql, params) => {
        if (sql.includes('INSERT INTO tasks (') && ++addedTasks === 2) throw new Error('样例写入中断')
        return adapter.execute(sql, params)
      },
    }, true)
    const reopened = await connectTestWindow(adapter, true)
    assert.equal((await reopened.listTasks(dateOffset(), dateOffset(), all)).length, 1)
  } finally { database.close() }
})

test('清空公司回收箱按删除时的项目归属筛选，并级联删除该公司子任务和完成记录', async () => {
  const database = new DatabaseSync(':memory:')
  const adapter = sqliteAdapter(database)
  let movedProject: number | undefined
  let moved = false
  function moveProject() {
    database.prepare('UPDATE projects SET companyId = 1 WHERE id = ?').run(movedProject!)
    moved = true
  }
  try {
    const db = await connectTestWindow({
      select: async <T>(sql: string, params?: unknown[]) => {
        const rows = await adapter.select<T>(sql, params)
        if (sql.startsWith('SELECT id FROM tasks WHERE deletedAt IS NOT NULL')) moveProject()
        return rows
      },
      execute: async (sql, params) => {
        if (sql.startsWith('DELETE FROM tasks WHERE deletedAt IS NOT NULL')) moveProject()
        return adapter.execute(sql, params)
      },
    }, false)
    const company = await db.createCompany('测试清空范围')
    const keep = await db.createProject('即将移出', company.id)
    movedProject = keep.id
    const clear = await db.createProject('留在原公司', company.id)
    const movedTask = await db.createTask({ projectId: keep.id, title: '保留任务', dueDate: dateOffset() })
    const removed = await db.createTask({ projectId: clear.id, title: '删除任务', dueDate: dateOffset(), recurrenceType: 'daily', subtasks: ['子任务'] })
    await db.updateOccurrence(removed.id, dateOffset(), { isCompleted: true })
    await db.toggleSubtask(removed.subtasks![0].id, dateOffset(), true)
    await db.deleteTask(movedTask.id)
    await db.deleteTask(removed.id)
    await db.emptyTrash(companyScope(company.id))
    assert.equal(moved, true)
    assert.deepEqual((await db.listDeleted(all)).map((task) => task.id), [movedTask.id])
    for (const table of ['subtasks', 'task_occurrences', 'subtask_occurrences']) {
      assert.equal(database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()!.count, 0)
    }
  } finally { database.close() }
})
