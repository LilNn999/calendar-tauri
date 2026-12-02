CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  createdAt TEXT NOT NULL
);
INSERT OR IGNORE INTO companies (id, name, createdAt)
  VALUES (1, '默认公司', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

CREATE INDEX IF NOT EXISTS idx_projects_companyId ON projects(companyId);
CREATE TRIGGER IF NOT EXISTS projects_company_insert
  BEFORE INSERT ON projects WHEN NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.companyId)
  BEGIN SELECT RAISE(ABORT, '项目所属公司不存在'); END;
CREATE TRIGGER IF NOT EXISTS projects_company_update
  BEFORE UPDATE OF companyId ON projects WHEN NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.companyId)
  BEGIN SELECT RAISE(ABORT, '项目所属公司不存在'); END;

CREATE TRIGGER IF NOT EXISTS tasks_project_insert
  BEFORE INSERT ON tasks WHEN NOT EXISTS (SELECT 1 FROM projects WHERE id = NEW.projectId)
  BEGIN SELECT RAISE(ABORT, '任务所属项目不存在'); END;
CREATE TRIGGER IF NOT EXISTS tasks_project_update
  BEFORE UPDATE OF projectId ON tasks WHEN NOT EXISTS (SELECT 1 FROM projects WHERE id = NEW.projectId)
  BEGIN SELECT RAISE(ABORT, '任务所属项目不存在'); END;

PRAGMA user_version = 4;
