use sqlx::{Executor, SqlitePool};
use tauri::State;
use tauri_plugin_sql::{DbInstances, DbPool};

#[tauri::command]
pub async fn migrate_companies(instances: State<'_, DbInstances>) -> Result<(), String> {
    let database = if crate::commands::is_test_mode() {
        "sqlite:test-calendar.db"
    } else {
        "sqlite:calendar.db"
    };
    let pools = instances.0.read().await;
    let Some(DbPool::Sqlite(pool)) = pools.get(database) else {
        return Err("日历数据库尚未打开".into());
    };
    migrate_v4(pool).await.map_err(|error| error.to_string())
}

async fn migrate_v4(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    // 持有 SQLite 写锁后再检查版本和列，两个窗口不会同时重建 projects。
    let mut transaction = pool.begin_with("BEGIN IMMEDIATE").await?;
    let version: i64 = sqlx::query_scalar("PRAGMA user_version")
        .fetch_one(&mut *transaction)
        .await?;
    if version == 3 {
        let has_company: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('projects') WHERE name = 'companyId')",
        )
        .fetch_one(&mut *transaction)
        .await?;
        if !has_company {
            transaction
                .execute(sqlx::raw_sql(include_str!(
                    "../../src/lib/projects-v4-rebuild.sql"
                )))
                .await?;
        }
        transaction
            .execute(sqlx::raw_sql(include_str!(
                "../../src/lib/projects-v4-finalize.sql"
            )))
            .await?;
    }
    transaction.commit().await
}

#[cfg(test)]
mod tests {
    use super::migrate_v4;
    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn concurrent_migration_uses_one_write_transaction_at_a_time() {
        tauri::async_runtime::block_on(async {
            let nonce = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path =
                std::env::temp_dir().join(format!("calendar-v4-{}-{nonce}.db", std::process::id()));
            let pool = SqlitePoolOptions::new()
                .max_connections(2)
                .min_connections(2)
                .connect_with(
                    SqliteConnectOptions::new()
                        .filename(&path)
                        .create_if_missing(true),
                )
                .await
                .unwrap();
            sqlx::raw_sql(
                "CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL COLLATE NOCASE UNIQUE, createdAt TEXT NOT NULL);
                 INSERT INTO projects VALUES (17, '旧项目', '2026-10-08');
                 CREATE TABLE tasks (id INTEGER PRIMARY KEY, projectId INTEGER NOT NULL DEFAULT 1);
                 INSERT INTO tasks VALUES (1, 17);
                 PRAGMA user_version = 3;",
            )
            .execute(&pool)
            .await
            .unwrap();

            let other = pool.clone();
            let second = tauri::async_runtime::spawn(async move { migrate_v4(&other).await });
            migrate_v4(&pool).await.unwrap();
            second.await.unwrap().unwrap();
            let kept: (i64, i64) = sqlx::query_as(
                "SELECT tasks.projectId, projects.companyId FROM tasks JOIN projects ON tasks.projectId = projects.id",
            )
            .fetch_one(&pool)
            .await
            .unwrap();
            let version: i64 = sqlx::query_scalar("PRAGMA user_version")
                .fetch_one(&pool)
                .await
                .unwrap();
            pool.close().await;
            std::fs::remove_file(path).unwrap();
            assert_eq!(kept, (17, 1));
            assert_eq!(version, 4);
        });
    }
}
