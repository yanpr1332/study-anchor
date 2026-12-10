import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { expect, it } from "vitest";
import { LocalStore } from "./local-store";
import { createLocalBackup } from "./local-backup";
import { inspectRecoveryFolder, recoverToNewProfile } from "./profile-recovery";

const requestedRoot = process.env.STUDY_ANCHOR_INSTALL_SMOKE_ROOT;

// This test complements the normal in-process recovery suite. Its input is
// the synthetic SQLite profile actually created by the installed executable.
it.skipIf(!requestedRoot)("creates a verified restore for the installed Windows app to reopen", async () => {
  const runnerTemp = process.env.RUNNER_TEMP;
  if (process.platform !== "win32" || process.env.GITHUB_ACTIONS !== "true" ||
    process.env.RUNNER_ENVIRONMENT !== "github-hosted" || !runnerTemp || !requestedRoot) {
    throw Error("Installed-app fixture requires a fresh GitHub-hosted Windows runner.");
  }
  const root = realpathSync(requestedRoot);
  if (dirname(root) !== realpathSync(runnerTemp) ||
    !/^study-anchor-install-smoke-[0-9a-f-]{36}$/.test(basename(root))) {
    throw Error("Fixture root is not the disposable installation smoke directory.");
  }
  const live = join(root, "Synthetic Profile");
  const dest = join(root, "Synthetic Restored Profile");
  const database = join(live, "study-anchor-tasks.sqlite");
  if (realpathSync(live) !== resolve(live) || !existsSync(database) ||
    realpathSync(database) !== resolve(database) || existsSync(dest)) {
    throw Error("Missing pristine installed-app fixture or an unexpected profile path.");
  }
  const tasks = new LocalStore(database);
  try {
    expect(tasks.listTasks()).toHaveLength(0);
    tasks.createTask({ title: "Synthetic task before backup" });
    const snapshot = await createLocalBackup(live, [{ name: "tasks", store: tasks }]);
    const review = await inspectRecoveryFolder(snapshot.folder);
    expect(review.legacyManifest).toBe(false);
    expect(review.databases.map(db => [db.name, db.sha256Verified])).toEqual([["tasks", true]]);
    tasks.createTask({ title: "Synthetic task after backup" });
    const result = await recoverToNewProfile({
      folder: snapshot.folder, destination: dest,
      activeUserData: live, expectedFingerprint: review.fingerprint,
    });
    expect(result).toMatchObject({ isolated: true, databases: ["tasks"] });
    expect(tasks.listTasks()).toHaveLength(2);
  } finally {
    tasks.close();
  }
}, 30_000);
