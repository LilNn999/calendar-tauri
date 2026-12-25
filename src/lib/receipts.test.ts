import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import {
  buildFreeformCalendarPayloads,
  DEFAULT_RECEIPT_PREFS,
  findMissingLinkedTasks,
  generateBarcodeBars,
  normalizeReceiptPrefs,
  resolveReceiptAppearance,
  runArchiveReceiptFlow,
  runDeleteReceiptFlow,
  runMoveToStackFlow,
  selectDesktopOverflowVictim,
  type ReceiptCardCloseFlowDeps,
  type ReceiptNote,
} from './receipts.ts'
import { migrateReceiptsV5 } from './receipt-migration.ts'
import {
  sqliteCreateReceipt,
  sqliteDeleteReceipt,
  sqliteGetReceipt,
  sqliteListReceipts,
  sqliteUpdateReceipt,
} from './receipt-db.ts'

function sampleReceipt(overrides: Partial<ReceiptNote> = {}): ReceiptNote {
  return {
    id: 1,
    kind: 'freeform',
    projectId: 1,
    noteDate: '2026-12-25',
    title: '采买清单',
    listStyle: 'checklist',
    items: [
      { id: 'a', text: '取快递', done: true, sortOrder: 0 },
      { id: 'b', text: '买咖啡豆', done: true, sortOrder: 1 },
    ],
    linkedMeta: null,
    linkedTasks: [],
    status: 'desktop',
    stackOrder: 0,
    alwaysOnTop: false,
    posX: null,
    posY: null,
    stylePreset: null,
    paperColor: null,
    tapeStyle: null,
    paperWidth: null,
    fontFamily: null,
    fontSize: null,
    showTimestamp: true,
    showBarcode: true,
    archiveEffect: null,
    syncedToCalendarAt: null,
    archivedAt: null,
    deletedAt: null,
    createdAt: '2026-12-25T09:00:00.000Z',
    updatedAt: '2026-12-25T09:00:00.000Z',
    ...overrides,
  }
}

function makeSqliteAdapter(raw: DatabaseSync) {
  return {
    async execute(sql: string, params: unknown[] = []) {
      const stmt = raw.prepare(sql)
      const res = stmt.run(...(params as (string | number | null)[]))
      return { lastInsertId: Number(res.lastInsertRowid), rowsAffected: Number(res.changes) }
    },
    async select<T>(sql: string, params: unknown[] = []): Promise<T> {
      const stmt = raw.prepare(sql)
      return stmt.all(...(params as (string | number | null)[])) as T
    },
  }
}

describe('receipts 纯函数逻辑', () => {
  it('自由小票带标题+已完成清单应映射为 1 条母任务加子任务', () => {
    const payloads = buildFreeformCalendarPayloads(sampleReceipt())
    assert.equal(payloads.length, 1)
    assert.equal(payloads[0].title, '采买清单')
    assert.equal(payloads[0].dueDate, '2026-12-25')
    assert.deepEqual(payloads[0].subtasks, ['取快递', '买咖啡豆'])
  })

  it('无标题自由小票多条已完成清单应拆分为独立任务', () => {
    const payloads = buildFreeformCalendarPayloads(sampleReceipt({ title: '  ' }))
    assert.equal(payloads.length, 2)
    assert.deepEqual(payloads.map((p) => p.title), ['取快递', '买咖啡豆'])
  })

  it('同屏超限时优先挑选最早的未置顶桌面小票收进小票叠', () => {
    const list = [
      sampleReceipt({ id: 1, alwaysOnTop: true, createdAt: '2026-12-25T08:00:00.000Z' }),
      sampleReceipt({ id: 2, alwaysOnTop: false, createdAt: '2026-12-25T09:00:00.000Z' }),
      sampleReceipt({ id: 3, alwaysOnTop: false, createdAt: '2026-12-25T10:00:00.000Z' }),
    ]
    assert.equal(selectDesktopOverflowVictim(list, 4), null)
    assert.equal(selectDesktopOverflowVictim(list, 3)?.id, 2)
  })

  it('外观解析默认联动皮肤并支持单张覆写与上限归一', () => {
    assert.equal(DEFAULT_RECEIPT_PREFS.showDesktopStack, true)
    assert.equal(DEFAULT_RECEIPT_PREFS.followSkin, true)
    const prefs = normalizeReceiptPrefs({ maxOpenDesktopReceipts: 99 })
    assert.equal(prefs.maxOpenDesktopReceipts, 12)
    assert.equal(prefs.showDesktopStack, true)
    assert.equal(prefs.followSkin, true)
    const hiddenStack = normalizeReceiptPrefs({ showDesktopStack: false, followSkin: false })
    assert.equal(hiddenStack.showDesktopStack, false)
    assert.equal(hiddenStack.followSkin, false)
    const wood = resolveReceiptAppearance('warm-wood', DEFAULT_RECEIPT_PREFS)
    assert.equal(wood.stylePreset, 'craft-letterpress')
    assert.equal(wood.housingColor, 'walnut')
    const custom = resolveReceiptAppearance('warm-wood', DEFAULT_RECEIPT_PREFS, { stylePreset: 'classic', paperColor: 'dark' })
    assert.equal(custom.stylePreset, 'classic')
    assert.equal(custom.paperColor, 'dark')
  })

  it('条形码生成与联动小票缺失任务检测正确', () => {
    const bars = generateBarcodeBars('RN-20261225-0001')
    assert.ok(bars.bars.length > 10 && bars.totalWidth >= 120)
    const linked = sampleReceipt({
      kind: 'linked',
      linkedTasks: [{ taskId: 10, occurrenceDate: '2026-12-25', sortOrder: 0 }],
    })
    const missing = findMissingLinkedTasks(linked, [
      { id: 10, projectId: 1, title: '已在票上', priority: 'none', dueDate: '2026-12-25', isCompleted: false, isFailed: false, completedAt: null, notes: null, recurrenceType: null, recurrenceEnd: null, createdAt: '', updatedAt: '' },
      { id: 11, projectId: 1, title: '新加任务', priority: 'none', dueDate: '2026-12-25', isCompleted: false, isFailed: false, completedAt: null, notes: null, recurrenceType: null, recurrenceEnd: null, createdAt: '', updatedAt: '' },
    ])
    assert.deepEqual(missing.map((t) => t.id), [11])
  })
})

describe('SQLite v5 小票表迁移与 CRUD 闭环', () => {
  it('v5 迁移建表、创建联动小票、切换版式与归档、删除小票绝不删原任务表记录', async () => {
    const raw = new DatabaseSync(':memory:')
    raw.exec(`CREATE TABLE tasks (id INTEGER PRIMARY KEY, title TEXT NOT NULL); INSERT INTO tasks VALUES (101, '重要日历任务');`)
    const adapter = makeSqliteAdapter(raw) as never
    await migrateReceiptsV5(adapter)
    assert.equal((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 5)

    const created = await sqliteCreateReceipt(adapter, {
      kind: 'linked',
      projectId: 1,
      noteDate: '2026-12-25',
      title: '今日行动小票',
      stylePreset: 'retro-pos',
      linkedTasks: [{ taskId: 101, occurrenceDate: '2026-12-25', sortOrder: 0 }],
    }, '2026-12-25T09:00:00.000Z')
    assert.equal(created.stylePreset, 'retro-pos')
    assert.equal(created.linkedTasks.length, 1)

    const updated = await sqliteUpdateReceipt(adapter, created.id, {
      stylePreset: 'craft-letterpress',
      status: 'archived',
      archiveEffect: 'crumple',
    }, '2026-12-25T10:00:00.000Z')
    assert.equal(updated?.stylePreset, 'craft-letterpress')
    assert.equal(updated?.status, 'archived')
    assert.equal((await sqliteListReceipts(adapter)).length, 1)

    await sqliteDeleteReceipt(adapter, created.id)
    assert.equal(await sqliteGetReceipt(adapter, created.id), null)
    assert.equal((raw.prepare('SELECT COUNT(*) AS c FROM tasks').get() as { c: number }).c, 1)
    raw.close()
  })

  it('已处于 v4 的既有数据库可正常升级到 v5 并建表（不被旧版守卫跳过）', async () => {
    const fs = await import('node:fs')
    const dbSource = fs.readFileSync(new URL('./db.ts', import.meta.url), 'utf8')
    assert.match(dbSource, /if \(version >= 5\) return;/, 'db.ts migrate() 必须允许 v4 数据库执行 v5 迁移')

    const raw = new DatabaseSync(':memory:')
    raw.exec(`PRAGMA user_version = 4;`)
    const adapter = {
      async select<T>(sql: string, bindValues: unknown[] = []): Promise<T> {
        return raw.prepare(sql).all(...(bindValues as never[])) as T
      },
      async execute(sql: string, bindValues: unknown[] = []) {
        const info = raw.prepare(sql).run(...(bindValues as never[]))
        return { lastInsertId: Number(info.lastInsertRowid), rowsAffected: Number(info.changes) }
      },
    }
    await migrateReceiptsV5(adapter as never)
    assert.equal((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 5)
    assert.deepEqual(await sqliteListReceipts(adapter as never), [])
    raw.close()
  })
})

describe('桌面卡片窗自关时序与跨窗同步不变量', () => {
  function makeDeps(log: string[], overrides: Partial<ReceiptCardCloseFlowDeps> = {}): ReceiptCardCloseFlowDeps {
    return {
      isDesktopRuntime: true,
      showDesktopStack: true,
      animateCardToStack: async (id) => { log.push(`animate:${id}`) },
      waitMs: async (ms) => { log.push(`wait:${ms}`) },
      updateReceipt: async (id, patch) => { log.push(`update:${id}:${patch.status ?? ''}`) },
      deleteReceipt: async (id) => { log.push(`delete:${id}`) },
      syncStackWindow: async (visible) => { log.push(`syncStack:${visible}`) },
      notifyStackCatch: async (id) => { log.push(`notifyCatch:${id}`) },
      refresh: async () => { log.push('refresh') },
      closeCardWindow: async (id) => { log.push(`closeCard:${id}`) },
      ...overrides,
    }
  }

  it('卡片窗自身收拢小票时必须先写库与广播接住，最后才关闭卡片窗', async () => {
    const log: string[] = []
    await runMoveToStackFlow(42, { skipCardAnim: true }, makeDeps(log))
    assert.deepEqual(log, [
      'update:42:stacked',
      'syncStack:true',
      'notifyCatch:42',
      'refresh',
      'closeCard:42',
    ])
  })

  it('从小票墙收拢桌面小票时先播飞入动画，再落库广播，最后关窗', async () => {
    const log: string[] = []
    await runMoveToStackFlow(7, { skipCardAnim: false }, makeDeps(log))
    assert.deepEqual(log, [
      'animate:7',
      'wait:300',
      'update:7:stacked',
      'syncStack:true',
      'notifyCatch:7',
      'refresh',
      'closeCard:7',
    ])
  })

  it('设置关闭右下角小票叠时仍先落库再关窗，且不触发隐藏小票叠的接住广播', async () => {
    const log: string[] = []
    await runMoveToStackFlow(9, { skipCardAnim: true }, makeDeps(log, { showDesktopStack: false }))
    assert.deepEqual(log, [
      'update:9:stacked',
      'syncStack:false',
      'refresh',
      'closeCard:9',
    ])
  })

  it('归档与删除小票同样必须先落库/删库，最后才关闭卡片窗', async () => {
    const archiveLog: string[] = []
    await runArchiveReceiptFlow(15, 'crumple', '2026-12-25T12:00:00.000Z', makeDeps(archiveLog))
    assert.deepEqual(archiveLog, [
      'update:15:archived',
      'syncStack:true',
      'refresh',
      'closeCard:15',
    ])

    const deleteLog: string[] = []
    await runDeleteReceiptFlow(15, makeDeps(deleteLog))
    assert.deepEqual(deleteLog, [
      'delete:15',
      'syncStack:true',
      'refresh',
      'closeCard:15',
    ])
  })

  it('ipc-bridge 必须 await 跨窗广播，防止卡片自关前丢弃推送事件', async () => {
    const fs = await import('node:fs')
    const bridge = fs.readFileSync(new URL('./ipc-bridge.ts', import.meta.url), 'utf8')
    assert.match(bridge, /async function broadcastOtherWindows\(/)
    assert.match(bridge, /case IPC\.RECEIPTS_UPDATE:[\s\S]*?await notifyReceiptsChanged\(\)/)
    assert.match(bridge, /case IPC\.RECEIPTS_DELETE:[\s\S]*?await notifyReceiptsChanged\(\)/)
    assert.match(bridge, /case IPC\.SYSTEM_RECEIPT_NOTIFY_STACK_CATCH:[\s\S]*?await broadcastOtherWindows\(IPC\.PUSH_RECEIPT_STACK_CATCH/)
  })
})
