-- 项目主键保持不变。任务归属触发器引用 projects，重命名前先移除，随后在同一事务中恢复。
CREATE TABLE projects_v4 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  companyId INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  UNIQUE(companyId, name COLLATE NOCASE)
);
INSERT INTO projects_v4 (id, name, createdAt) SELECT id, name, createdAt FROM projects;

-- 保留已删除项目留下的历史自增上界，以免复用主键。
INSERT INTO sqlite_sequence (name, seq)
  SELECT 'projects_v4', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'projects_v4');
UPDATE sqlite_sequence
  SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'projects'), 0))
  WHERE name = 'projects_v4';

DROP TRIGGER IF EXISTS tasks_project_insert;
DROP TRIGGER IF EXISTS tasks_project_update;
DROP TABLE projects;
ALTER TABLE projects_v4 RENAME TO projects;
