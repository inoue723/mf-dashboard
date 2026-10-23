import type { Db } from "@mf-dashboard/db";
import { backupDatabase, pruneBackups } from "@mf-dashboard/db/backup";
import { info, warn } from "./logger.js";

const BACKUP_RETENTION_MS = 3 * 24 * 60 * 60 * 1000;

export async function runDatabaseBackup(
  db: Db,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const directory = env.DB_BACKUP_DIR?.trim();
  if (!directory) return;
  info("Creating database backup...");
  await backupDatabase(db, directory);
  info("Database backup verified and saved; cloud upload is managed by the host.");
  // Pruning runs only after a new backup exists; its failure must not fail the crawl.
  try {
    const removed = await pruneBackups(directory, BACKUP_RETENTION_MS);
    if (removed.length > 0) info(`Removed ${removed.length} backup(s) older than 3 days.`);
  } catch (err) {
    warn("Failed to remove old database backups:", err);
  }
}
