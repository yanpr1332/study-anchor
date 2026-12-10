import { existsSync, realpathSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { expect, it } from "vitest";
import { LocalStore } from "./local-store";
import { KnowledgeStore } from "./knowledge-store";
import { readSelectedKnowledgeText } from "./knowledge-import";
import { FixedCalendarStore } from "./fixed-calendar-store";
import { TaskCSVReview } from "./task-csv-review";
import { ICSImportReview } from "./ics-import-review";
import { parseICS } from "../shared/ics-calendar";
import { createLocalBackup } from "./local-backup";
import { inspectRecoveryFolder, recoverToNewProfile } from "./profile-recovery";

const requestedRoot = process.env.STUDY_ANCHOR_INSTALL_SMOKE_ROOT;
const verifyOnly = process.env.STUDY_ANCHOR_INSTALL_SMOKE_VERIFY === "1";

function checkedRoot(): string {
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
  return root;
}

const knowledgeName = "study-anchor-knowledge.sqlite";
const keyword = "zirconium-marker";
const sourceName = "synthetic-study-note.md";
const question = "Which marker appears in the study note?";
const reviewedOn = new Date("2026-12-10T00:00:00.000Z");

function checkKnowledge(knowledge: KnowledgeStore, sourcePath: string) {
  const hit = knowledge.search(keyword)[0];
  expect(hit).toBeDefined();
  expect(hit.matchType).toBe("exact");
  expect(knowledge.getDocument(hit.documentId).sourcePath).toBe(realpathSync(sourcePath));
  expect(knowledge.getPassage(hit.documentId, hit.ordinal)).toMatchObject({
    documentId: hit.documentId, ordinal: hit.ordinal, body: expect.stringContaining(keyword),
  });
  expect(knowledge.listCards()).toMatchObject([{
    documentId: hit.documentId, sourceOrdinal: hit.ordinal, question, reviewCount: 1,
    evidence: expect.stringContaining(keyword),
  }]);
  expect(knowledge.progress(reviewedOn).reviewedToday).toBe(1);
}

it.skipIf(!requestedRoot || verifyOnly)("creates a verified restore for the installed Windows app to reopen", async () => {
  const root = checkedRoot();
  const live = join(root, "Synthetic Profile");
  const dest = join(root, "Synthetic Restored Profile");
  const database = join(live, "study-anchor-tasks.sqlite");
  const calendarDb = join(live, "study-anchor-calendar.sqlite");
  if (!existsSync(calendarDb) || realpathSync(calendarDb) !== resolve(calendarDb) || realpathSync(live) !== resolve(live) || !existsSync(database) ||
    realpathSync(database) !== resolve(database) || existsSync(dest)) {
    throw Error("Missing pristine installed-app fixture or an unexpected profile path.");
  }
  const tasks = new LocalStore(database);
  const csvReview = new TaskCSVReview();
  const icsReview = new ICSImportReview();
  let calendar: FixedCalendarStore | undefined;
  let knowledge: KnowledgeStore | undefined;
  try {
    const events = calendar = new FixedCalendarStore(calendarDb);
    const csvPath = join(root, "synthetic-tasks.csv");
    const icsPath = join(root, "synthetic-calendar.ics");
    writeFileSync(csvPath, "Task,Ignore,Day\r\nSynthetic task A,Not mapped,2026-12-21\r\nSynthetic task B,Not mapped,2026-12-22\r\n", { flag: "wx" });
    writeFileSync(icsPath, [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Study Anchor//Test//EN",
      "BEGIN:VEVENT", "UID:example-a@study-anchor.invalid", "SUMMARY:Synthetic event A",
      "DTSTART:20261221T090000", "DTEND:20261221T100000", "END:VEVENT",
      "BEGIN:VEVENT", "UID:example-b@study-anchor.invalid", "SUMMARY:Synthetic event B",
      "DTSTART:20261222T103000", "DTEND:20261222T113000", "END:VEVENT", "END:VCALENDAR", "",
    ].join("\r\n"), { flag: "wx" });
    const owner = 1;
    const csv = () => csvReview.preview(owner, { csv: readFileSync(csvPath, "utf8"), mapping: { title: 0, due_date: 2 } });
    const ics = async () => {
      const preview = await icsReview.preview(owner, async () => icsPath, async path => ({
        filename: basename(path), events: parseICS(readFileSync(path, "utf8")),
      }), () => true);
      if (!preview) throw Error("Synthetic calendar preview unexpectedly rejected.");
      return preview;
    };
    const taskPreview = csv(), eventPreview = await ics();
    expect(taskPreview.rows.map(row => row.title)).toEqual(["Synthetic task A", "Synthetic task B"]);
    expect(eventPreview.events.map(row => row.title)).toEqual(["Synthetic event A", "Synthetic event B"]);
    expect(tasks.listTasks()).toHaveLength(0);
    expect(events.list()).toHaveLength(0);
    expect(csvReview.commit(owner, taskPreview.id, rows => tasks.importReviewedPersonalTasks(rows))).toEqual({ created: 2, skipped: 0 });
    expect(icsReview.confirm(owner, eventPreview.approvalId, rows => events.import(rows))).toEqual({ added: 2, alreadyPresent: 0 });
    const done = tasks.listTasks().find(task => task.title === "Synthetic task A")!;
    expect(tasks.updateTask({ id: done.id, completed: true }).completed).toBe(true);
    expect(csvReview.commit(owner, csv().id, rows => tasks.importReviewedPersonalTasks(rows))).toEqual({ created: 0, skipped: 2 });
    expect(icsReview.confirm(owner, (await ics()).approvalId, rows => events.import(rows))).toEqual({ added: 0, alreadyPresent: 2 });
    const knowledgeDb = join(live, knowledgeName);
    if (realpathSync(knowledgeDb) !== resolve(knowledgeDb)) throw Error("Unexpected knowledge database location.");
    const notes = knowledge = new KnowledgeStore(knowledgeDb);
    const sourcePath = join(root, sourceName);
    writeFileSync(sourcePath, "# Synthetic revision note\n\nThe zirconium-marker was recorded next to the sample.", { flag: "wx" });
    const imported = notes.importText(await readSelectedKnowledgeText(sourcePath), reviewedOn);
    const hit = notes.search(keyword)[0];
    expect(hit?.documentId).toBe(imported.document.id);
    const card = notes.createCard({ documentId: hit.documentId, sourceOrdinal: hit.ordinal, question, answer: keyword }, reviewedOn);
    notes.reviewCard(card.id, "good", reviewedOn);
    checkKnowledge(notes, sourcePath);
    const snapshot = await createLocalBackup(live, [
      { name: "tasks", store: tasks }, { name: "calendar", store: events }, { name: "knowledge", store: notes },
    ]);
    const review = await inspectRecoveryFolder(snapshot.folder);
    expect(review.legacyManifest).toBe(false);
    expect(review.databases.map(db => db.name).sort()).toEqual(["calendar", "knowledge", "tasks"]);
    expect(review.databases.every(db => db.sha256Verified)).toBe(true);
    tasks.createTask({ title: "Synthetic task after backup" });
    const result = await recoverToNewProfile({
      folder: snapshot.folder, destination: dest,
      activeUserData: live, expectedFingerprint: review.fingerprint,
    });
    expect(result.isolated).toBe(true);
    expect([...result.databases].sort()).toEqual(["calendar", "knowledge", "tasks"]);
    expect(tasks.listTasks()).toHaveLength(3);
  } finally {
    csvReview.clear();
    icsReview.clear();
    knowledge?.close();
    calendar?.close();
    tasks.close();
  }
}, 30_000);

it.skipIf(!requestedRoot || !verifyOnly)("keeps searchable sources and review progress after installed original and restored profiles restart", () => {
  const root = checkedRoot(), sourcePath = join(root, sourceName);
  for (const profile of ["Synthetic Profile", "Synthetic Restored Profile"]) {
    const database = join(root, profile, knowledgeName);
    if (realpathSync(database) !== resolve(database)) throw Error("Unexpected knowledge database location.");
    const notes = new KnowledgeStore(database);
    try { checkKnowledge(notes, sourcePath); }
    finally { notes.close(); }
  }
});
