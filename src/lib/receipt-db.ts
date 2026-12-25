import type Database from '@tauri-apps/plugin-sql'
import type {
  CreateReceiptPayload,
  ReceiptArchiveEffect,
  ReceiptFontFamily,
  ReceiptFontSize,
  ReceiptItem,
  ReceiptKind,
  ReceiptLinkedMeta,
  ReceiptListStyle,
  ReceiptNote,
  ReceiptPaperColor,
  ReceiptPaperWidth,
  ReceiptStatus,
  ReceiptStylePreset,
  ReceiptTapeStyle,
  ReceiptTaskLink,
  UpdateReceiptPayload,
} from '@/lib/receipts'

type SqlRow = Record<string, unknown>

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function rowToReceipt(row: SqlRow, links: ReceiptTaskLink[]): ReceiptNote {
  return {
    id: Number(row.id),
    kind: (row.kind as ReceiptKind) || 'freeform',
    projectId: Number(row.projectId ?? 1),
    noteDate: String(row.noteDate ?? ''),
    title: String(row.title ?? ''),
    listStyle: (row.listStyle as ReceiptListStyle) || 'checklist',
    items: parseJson<ReceiptItem[]>(row.itemsJson, []),
    linkedMeta: parseJson<ReceiptLinkedMeta | null>(row.linkedMetaJson, null),
    linkedTasks: links,
    status: (row.status as ReceiptStatus) || 'desktop',
    stackOrder: Number(row.stackOrder ?? 0),
    alwaysOnTop: Boolean(row.alwaysOnTop),
    posX: row.posX == null ? null : Number(row.posX),
    posY: row.posY == null ? null : Number(row.posY),
    stylePreset: (row.stylePreset as ReceiptStylePreset | null) ?? null,
    paperColor: (row.paperColor as ReceiptPaperColor | null) ?? null,
    tapeStyle: (row.tapeStyle as ReceiptTapeStyle | null) ?? null,
    paperWidth: (row.paperWidth as ReceiptPaperWidth | null) ?? null,
    fontFamily: (row.fontFamily as ReceiptFontFamily | null) ?? null,
    fontSize: (row.fontSize as ReceiptFontSize | null) ?? null,
    showTimestamp: row.showTimestamp == null ? true : Boolean(row.showTimestamp),
    showBarcode: row.showBarcode == null ? true : Boolean(row.showBarcode),
    archiveEffect: (row.archiveEffect as ReceiptArchiveEffect | null) ?? null,
    syncedToCalendarAt: (row.syncedToCalendarAt as string | null) ?? null,
    archivedAt: (row.archivedAt as string | null) ?? null,
    deletedAt: (row.deletedAt as string | null) ?? null,
    createdAt: String(row.createdAt ?? ''),
    updatedAt: String(row.updatedAt ?? ''),
  }
}

export async function sqliteListReceipts(db: Database): Promise<ReceiptNote[]> {
  const rows = await db.select<SqlRow[]>(
    `SELECT * FROM receipt_notes WHERE deletedAt IS NULL ORDER BY createdAt DESC, id DESC`,
  )
  if (!rows.length) return []
  const linksRows = await db.select<SqlRow[]>(
    `SELECT receiptId, taskId, occurrenceDate, sortOrder FROM receipt_task_links ORDER BY sortOrder ASC, id ASC`,
  )
  const linksMap = new Map<number, ReceiptTaskLink[]>()
  for (const lr of linksRows) {
    const rid = Number(lr.receiptId)
    const arr = linksMap.get(rid) ?? []
    arr.push({
      taskId: Number(lr.taskId),
      occurrenceDate: String(lr.occurrenceDate),
      sortOrder: Number(lr.sortOrder ?? 0),
    })
    linksMap.set(rid, arr)
  }
  return rows.map((r) => rowToReceipt(r, linksMap.get(Number(r.id)) ?? []))
}

export async function sqliteGetReceipt(db: Database, id: number): Promise<ReceiptNote | null> {
  const rows = await db.select<SqlRow[]>(
    `SELECT * FROM receipt_notes WHERE id = ? AND deletedAt IS NULL`,
    [id],
  )
  if (!rows.length) return null
  const linksRows = await db.select<SqlRow[]>(
    `SELECT taskId, occurrenceDate, sortOrder FROM receipt_task_links WHERE receiptId = ? ORDER BY sortOrder ASC, id ASC`,
    [id],
  )
  const links: ReceiptTaskLink[] = linksRows.map((lr) => ({
    taskId: Number(lr.taskId),
    occurrenceDate: String(lr.occurrenceDate),
    sortOrder: Number(lr.sortOrder ?? 0),
  }))
  return rowToReceipt(rows[0], links)
}

export async function sqliteCreateReceipt(
  db: Database,
  payload: CreateReceiptPayload,
  now: string,
): Promise<ReceiptNote> {
  const items = (payload.items ?? []).map((it, i) => ({ ...it, sortOrder: it.sortOrder ?? i }))
  const res = await db.execute(
    `INSERT INTO receipt_notes (
      kind, projectId, noteDate, title, listStyle, itemsJson, linkedMetaJson,
      status, stackOrder, alwaysOnTop, posX, posY,
      stylePreset, paperColor, tapeStyle, paperWidth, fontFamily, fontSize,
      showTimestamp, showBarcode, createdAt, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'desktop', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      payload.kind,
      payload.projectId || 1,
      payload.noteDate,
      payload.title ?? '',
      payload.listStyle ?? 'checklist',
      JSON.stringify(items),
      payload.linkedMeta ? JSON.stringify(payload.linkedMeta) : null,
      payload.alwaysOnTop ? 1 : 0,
      payload.posX ?? null,
      payload.posY ?? null,
      payload.stylePreset ?? null,
      payload.paperColor ?? null,
      payload.tapeStyle ?? null,
      payload.paperWidth ?? null,
      payload.fontFamily ?? null,
      payload.fontSize ?? null,
      payload.showTimestamp === false ? 0 : 1,
      payload.showBarcode === false ? 0 : 1,
      now,
      now,
    ],
  )
  const id = res.lastInsertId!
  const links = payload.linkedTasks ?? []
  for (let i = 0; i < links.length; i++) {
    const l = links[i]
    await db.execute(
      `INSERT OR IGNORE INTO receipt_task_links (receiptId, taskId, occurrenceDate, sortOrder, createdAt) VALUES (?, ?, ?, ?, ?)`,
      [id, l.taskId, l.occurrenceDate, l.sortOrder ?? i, now],
    )
  }
  return (await sqliteGetReceipt(db, id))!
}

export async function sqliteUpdateReceipt(
  db: Database,
  id: number,
  patch: UpdateReceiptPayload,
  now: string,
): Promise<ReceiptNote | null> {
  const sets: string[] = ['updatedAt = ?']
  const vals: unknown[] = [now]
  const add = (col: string, val: unknown) => {
    sets.push(`${col} = ?`)
    vals.push(val)
  }
  if (patch.title !== undefined) add('title', patch.title)
  if (patch.projectId !== undefined) add('projectId', patch.projectId)
  if (patch.noteDate !== undefined) add('noteDate', patch.noteDate)
  if (patch.listStyle !== undefined) add('listStyle', patch.listStyle)
  if (patch.items !== undefined) add('itemsJson', JSON.stringify(patch.items))
  if (patch.linkedMeta !== undefined) add('linkedMetaJson', patch.linkedMeta ? JSON.stringify(patch.linkedMeta) : null)
  if (patch.status !== undefined) add('status', patch.status)
  if (patch.stackOrder !== undefined) add('stackOrder', patch.stackOrder)
  if (patch.alwaysOnTop !== undefined) add('alwaysOnTop', patch.alwaysOnTop ? 1 : 0)
  if (patch.posX !== undefined) add('posX', patch.posX)
  if (patch.posY !== undefined) add('posY', patch.posY)
  if (patch.stylePreset !== undefined) add('stylePreset', patch.stylePreset)
  if (patch.paperColor !== undefined) add('paperColor', patch.paperColor)
  if (patch.tapeStyle !== undefined) add('tapeStyle', patch.tapeStyle)
  if (patch.paperWidth !== undefined) add('paperWidth', patch.paperWidth)
  if (patch.fontFamily !== undefined) add('fontFamily', patch.fontFamily)
  if (patch.fontSize !== undefined) add('fontSize', patch.fontSize)
  if (patch.showTimestamp !== undefined) add('showTimestamp', patch.showTimestamp ? 1 : 0)
  if (patch.showBarcode !== undefined) add('showBarcode', patch.showBarcode ? 1 : 0)
  if (patch.archiveEffect !== undefined) add('archiveEffect', patch.archiveEffect)
  if (patch.syncedToCalendarAt !== undefined) add('syncedToCalendarAt', patch.syncedToCalendarAt)
  if (patch.archivedAt !== undefined) add('archivedAt', patch.archivedAt)

  vals.push(id)
  await db.execute(`UPDATE receipt_notes SET ${sets.join(', ')} WHERE id = ?`, vals)

  if (patch.linkedTasks !== undefined) {
    await db.execute(`DELETE FROM receipt_task_links WHERE receiptId = ?`, [id])
    for (let i = 0; i < patch.linkedTasks.length; i++) {
      const l = patch.linkedTasks[i]
      await db.execute(
        `INSERT OR IGNORE INTO receipt_task_links (receiptId, taskId, occurrenceDate, sortOrder, createdAt) VALUES (?, ?, ?, ?, ?)`,
        [id, l.taskId, l.occurrenceDate, l.sortOrder ?? i, now],
      )
    }
  }
  return sqliteGetReceipt(db, id)
}

export async function sqliteDeleteReceipt(db: Database, id: number): Promise<void> {
  // 仅删除小票与链接行，绝不删除日历原任务
  await db.execute(`DELETE FROM receipt_task_links WHERE receiptId = ?`, [id])
  await db.execute(`DELETE FROM receipt_notes WHERE id = ?`, [id])
}
