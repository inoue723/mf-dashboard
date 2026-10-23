import { randomUUID } from "node:crypto";
import { chmod, copyFile, mkdtemp, open, readdir, rename, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "@libsql/client";
import { sql } from "drizzle-orm";
import type { Db } from "./index";

/** Publish a verified, standalone snapshot; never copy the live database file. */
export async function backupDatabase(db: Db, directory: string): Promise<string> {
  if (!isAbsolute(directory)) throw new Error("DB_BACKUP_DIR must be an absolute path");
  if (!(await stat(directory)).isDirectory()) {
    throw new Error("DB_BACKUP_DIR must be an existing directory");
  }

  const name = `moneyforward-${new Date().toISOString().replaceAll(":", "-")}-${randomUUID()}.db`;
  const destination = join(directory, name);
  const staging = join(directory, `.${name}.partial`);
  const workspace = await mkdtemp(join(tmpdir(), "mf-dashboard-backup-"));
  try {
    const snapshot = join(workspace, "snapshot.db");
    await db.run(sql`VACUUM INTO ${snapshot}`);
    await chmod(snapshot, 0o600);
    // A cloud sync service may see this temporary copy, but it is not a finished backup.
    await copyFile(snapshot, staging);
    const client = createClient({ url: pathToFileURL(staging).href });
    try {
      const result = await client.execute("PRAGMA integrity_check");
      if (result.rows.length !== 1 || result.rows[0]?.[0] !== "ok") {
        throw new Error("Database backup integrity check failed");
      }
    } finally {
      client.close();
    }
    const file = await open(staging, "r+");
    try {
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(staging, destination);
    return destination;
  } finally {
    await rm(staging, { force: true });
    await rm(workspace, { recursive: true, force: true });
  }
}

// Also matches iCloud placeholders (".<name>.icloud") left when a file is evicted from local storage.
const BACKUP_NAME =
  /^\.?moneyforward-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2}\.\d{3})Z-[0-9a-f-]{36}\.db(\.icloud)?$/;

/**
 * Delete backups created before the retention window, judged by the timestamp in the file name
 * because sync services may rewrite modification times. Unrelated files are never touched.
 */
export async function pruneBackups(
  directory: string,
  retentionMs: number,
  now: Date = new Date(),
): Promise<string[]> {
  if (!isAbsolute(directory)) throw new Error("DB_BACKUP_DIR must be an absolute path");
  if (!(retentionMs > 0)) throw new Error("Backup retention must be positive");
  const cutoff = now.getTime() - retentionMs;
  const removed: string[] = [];
  for (const name of await readdir(directory)) {
    const match = BACKUP_NAME.exec(name);
    if (!match) continue;
    const createdAt = Date.parse(`${match[1]}T${match[2]}:${match[3]}:${match[4]}Z`);
    if (Number.isNaN(createdAt) || createdAt >= cutoff) continue;
    const path = join(directory, name);
    await rm(path);
    removed.push(path);
  }
  return removed;
}
