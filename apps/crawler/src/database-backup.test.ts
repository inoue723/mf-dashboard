import type { Db } from "@mf-dashboard/db";
import { backupDatabase, pruneBackups } from "@mf-dashboard/db/backup";
import { beforeEach, expect, test, vi } from "vitest";
import { runDatabaseBackup } from "./database-backup.js";

vi.mock("@mf-dashboard/db/backup", () => ({
  backupDatabase: vi.fn<typeof backupDatabase>(),
  pruneBackups: vi.fn<typeof pruneBackups>(async () => []),
}));
vi.mock("./logger.js", () => ({
  info: vi.fn<(...args: unknown[]) => void>(),
  warn: vi.fn<(...args: unknown[]) => void>(),
}));
const db = {} as Db;
beforeEach(() => vi.clearAllMocks());

test.each([undefined, "", "   "])("保存先未設定なら無効: %s", async (directory) => {
  await runDatabaseBackup(db, { DB_BACKUP_DIR: directory });
  expect(backupDatabase).not.toHaveBeenCalled();
  expect(pruneBackups).not.toHaveBeenCalled();
});

test("設定された保存先へバックアップを作成し、3日より古い世代を削除する", async () => {
  await runDatabaseBackup(db, { DB_BACKUP_DIR: " /backups " });
  expect(backupDatabase).toHaveBeenCalledWith(db, "/backups");
  expect(pruneBackups).toHaveBeenCalledWith("/backups", 3 * 24 * 60 * 60 * 1000);
  expect(vi.mocked(backupDatabase).mock.invocationCallOrder[0]).toBeLessThan(
    vi.mocked(pruneBackups).mock.invocationCallOrder[0]!,
  );
});

test("バックアップ失敗を呼び出し元に伝え、古い世代を削除しない", async () => {
  vi.mocked(backupDatabase).mockRejectedValueOnce(new Error("backup failed"));
  await expect(runDatabaseBackup(db, { DB_BACKUP_DIR: "/backups" })).rejects.toThrow(
    "backup failed",
  );
  expect(pruneBackups).not.toHaveBeenCalled();
});

test("古い世代の削除失敗ではクローラー実行を失敗させない", async () => {
  vi.mocked(pruneBackups).mockRejectedValueOnce(new Error("prune failed"));
  await expect(runDatabaseBackup(db, { DB_BACKUP_DIR: "/backups" })).resolves.toBeUndefined();
});
