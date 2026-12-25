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
  selectDesktopOverflowVictim,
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
    const prefs = normalizeReceiptPrefs({ maxOpenDesktopReceipts: 99 })
    assert.equal(prefs.maxOpenDesktopReceipts, 12)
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
