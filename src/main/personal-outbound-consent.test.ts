import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { AIService } from "./ai/ai-service";
import { AIUsageLedger } from "./ai/ai-usage";
import { AIKeyVault } from "./ai/ai-vault";
import type { EncryptionProvider } from "./connectors/canvas-credentials";
import { CampusMailService } from "./connectors/mail-service";
import { CampusMailStore } from "./connectors/mail-store";
import { MailSubmissionLedger } from "./connectors/mail-submission-ledger";
import { CampusMailVault } from "./connectors/mail-vault";
import type { SmtpSender } from "./connectors/mail-smtp";
import { FixedCalendarStore } from "./fixed-calendar-store";
import { LocalStore } from "./local-store";
import { PersonalSyncService } from "./personal-sync";
import type { PersonalSyncOperation } from "../shared/personal-sync-contract";

const OWNER = "aae9ac05-b37d-4898-aee4-5848fa28e01b";
const NOW = "2026-12-10T02:00:00.000Z";
const crypto: EncryptionProvider = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async text => Buffer.from(text).reverse(),
  decryptStringAsync: async bytes => ({
    result: Buffer.from(bytes).reverse().toString(), shouldReEncrypt: false,
  }),
};

function reachableCloud() {
  return {
    currentUserId: () => OWNER,
    registerPersonalSyncDevice: vi.fn(async (deviceId: string) => ({
      ownerId: OWNER, deviceId, createdAt: NOW, lastSeenAt: NOW,
    })),
    applyPersonalSyncOperation: vi.fn(async (_operation: PersonalSyncOperation) => ({
      status: "accepted" as const, serverVersion: 1, cursor: "1",
    })),
    pullPersonalSyncChanges: vi.fn(async (_device: string, cursor: string, _limit: number) => ({
      changes: [], nextCursor: cursor, hasMore: false,
    })),
    revokePersonalSyncDevice: vi.fn(),
    inspectPersonalSyncDevice: vi.fn(),
    lookupPersonalSyncReceipt: vi.fn(),
  };
}

it("keeps personal contents local despite reachable services until each action is approved", async () => {
  const root = mkdtempSync(join(tmpdir(), "sa-personal-consent-"));
  const tasks = new LocalStore(":memory:");
  const calendar = new FixedCalendarStore(":memory:");
  const mailStore = new CampusMailStore(join(root, "mail.sqlite"));
  const submissions = new MailSubmissionLedger(join(root, "submissions.sqlite"), crypto);
  const usage = new AIUsageLedger(join(root, "usage.sqlite"));
  const cloud = reachableCloud();
  const sync = new PersonalSyncService(cloud, tasks, calendar);
  const smtp = { send: vi.fn<SmtpSender["send"]>(async () => ({ status: "accepted", code: 250 })) };
  const imap = { readRecent: vi.fn(async () => ({ uidValidity: 1, messages: [] })) };
  const mail = new CampusMailService(
    new CampusMailVault(join(root, "mail.enc"), crypto), mailStore, imap, smtp, undefined, null, submissions,
  );
  const model = { ask: vi.fn(async (_config: {model: string}, _prompt: string) => ({
    text: "Synthetic response", model: "gpt-4.1-mini", createdAt: NOW,
    usage: { inputTokens: 1, outputTokens: 1 },
  })) };
  const ai = new AIService(new AIKeyVault(join(root, "ai.enc"), crypto), usage, model, () => undefined);

  try {
    const localTask = tasks.createTask({ title: "Private synthetic task" });
    const localEvent = calendar.create({
      title: "Private synthetic event", day: "2026-12-22", startMinute: 540, durationMinutes: 60, weeks: 1,
    })[0];
    await mail.connect({ email: "student@sjtu.edu.cn", username: "student", password: "synthetic-password" });
    await ai.connect({ apiKey: "sk-" + "z".repeat(40), model: "gpt-4.1-mini" });

    const abandonedAI = ai.prepare("Private synthetic AI preview");
    await expect(ai.confirm(abandonedAI.approvalId, new Date(), undefined, "mail")).rejects.toThrow("scope mismatch");
    ai.cancelScope("chat");
    await expect(ai.confirm(abandonedAI.approvalId)).rejects.toThrow("expired");

    const abandonedMail = await mail.prepareSend({
      to: ["recipient@example.invalid"], subject: "Private synthetic preview", body: "Private body",
    }, 3);
    await expect(mail.confirmSend(abandonedMail.confirmationId, 4, async () => true)).rejects.toThrow("expired");
    expect(await mail.confirmSend(abandonedMail.confirmationId, 3, async () => false)).toEqual({ kind: "canceled" });
    await mail.sync();
    expect((await sync.syncNow()).pushed).toBe(0);

    // Authenticated control/read calls can run, but none of the user contents may leave.
    expect(imap.readRecent).toHaveBeenCalled();
    expect(cloud.pullPersonalSyncChanges).toHaveBeenCalled();
    expect(cloud.applyPersonalSyncOperation).not.toHaveBeenCalled();
    expect(smtp.send).not.toHaveBeenCalled();
    expect(model.ask).not.toHaveBeenCalled();
    expect(usage.today().used).toBe(0);

    // Positive controls: separate the three approvals and capture their exact scope.
    const approvedTask = tasks.createTask({ title: "Approved synthetic task" });
    tasks.setTaskSyncEnabled(approvedTask.id, true, OWNER);
    expect((await sync.syncNow()).pushed).toBe(1);
    expect(cloud.applyPersonalSyncOperation).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      entityType: "personal-task", entityId: approvedTask.id,
      payload: expect.objectContaining({ title: approvedTask.title }),
    }));
    expect(tasks.listTasks().find(t => t.id === localTask.id)?.title).toBe("Private synthetic task");
    expect(calendar.list().find(e => e.id === localEvent.id)?.title).toBe("Private synthetic event");
    expect(model.ask).not.toHaveBeenCalled();
    expect(smtp.send).not.toHaveBeenCalled();

    const approvedAI = ai.prepare("Approved synthetic question");
    await ai.confirm(approvedAI.approvalId);
    expect(model.ask).toHaveBeenCalledOnce();
    expect(model.ask.mock.calls[0][1]).toBe("Approved synthetic question");
    expect(smtp.send).not.toHaveBeenCalled();

    const approvedDraft = { to: ["recipient@example.invalid"], subject: "Approved synthetic mail", body: "Approved body" };
    const approvedMail = await mail.prepareSend(approvedDraft, 3);
    await expect(mail.confirmSend(approvedMail.confirmationId, 3, async () => true)).resolves.toMatchObject({ kind: "result" });
    expect(smtp.send).toHaveBeenCalledOnce();
    expect(smtp.send.mock.calls[0][1]).toEqual(approvedDraft);
    expect(cloud.applyPersonalSyncOperation).toHaveBeenCalledOnce();
    expect(model.ask).toHaveBeenCalledOnce();
  } finally {
    ai.cancel();
    sync.cancel();
    await sync.waitForIdle();
    mail.cancel();
    mail.stop();
    usage.close(); submissions.close(); mailStore.close(); calendar.close(); tasks.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 30_000);
