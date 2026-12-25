import type Database from '@tauri-apps/plugin-sql'

/** SQLite v5 迁移：新增桌面热敏小票主表与日历联动小票任务锁定表 */
export async function migrateReceiptsV5(db: Database): Promise<void> {
  const statements = [
    `CREATE TABLE IF NOT EXISTS receipt_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      projectId INTEGER NOT NULL DEFAULT 1,
      noteDate TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      listStyle TEXT NOT NULL DEFAULT 'checklist',
      itemsJson TEXT NOT NULL DEFAULT '[]',
      linkedMetaJson TEXT,
      status TEXT NOT NULL DEFAULT 'desktop',
      stackOrder INTEGER NOT NULL DEFAULT 0,
      alwaysOnTop INTEGER NOT NULL DEFAULT 0,
      posX INTEGER,
      posY INTEGER,
      stylePreset TEXT,
      paperColor TEXT,
      tapeStyle TEXT,
      paperWidth TEXT,
      fontFamily TEXT,
      fontSize TEXT,
      showTimestamp INTEGER NOT NULL DEFAULT 1,
      showBarcode INTEGER NOT NULL DEFAULT 1,
      archiveEffect TEXT,
      syncedToCalendarAt TEXT,
      archivedAt TEXT,
      deletedAt TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_receipt_notes_status ON receipt_notes(status, updatedAt)`,
    `CREATE INDEX IF NOT EXISTS idx_receipt_notes_date ON receipt_notes(noteDate)`,
    `CREATE INDEX IF NOT EXISTS idx_receipt_notes_project ON receipt_notes(projectId, noteDate)`,
    `CREATE TABLE IF NOT EXISTS receipt_task_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      receiptId INTEGER NOT NULL REFERENCES receipt_notes(id) ON DELETE CASCADE,
      taskId INTEGER NOT NULL,
      occurrenceDate TEXT NOT NULL,
      sortOrder INTEGER NOT NULL DEFAULT 0,
      createdAt TEXT NOT NULL,
      UNIQUE(receiptId, taskId, occurrenceDate)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_receipt_links_task ON receipt_task_links(taskId, occurrenceDate)`,
    `CREATE INDEX IF NOT EXISTS idx_receipt_links_receipt ON receipt_task_links(receiptId, sortOrder)`,
    `PRAGMA user_version = 5`,
  ]
  for (const sql of statements) {
    await db.execute(sql)
  }
}
