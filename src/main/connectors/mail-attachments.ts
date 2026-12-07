import {createHash, randomUUID} from "node:crypto";
import {readPickedTaskAttachment} from "../task-attachment-files";
import {MAIL_ATTACHMENT_MAX_BYTES, type MailAttachment} from "../../shared/mail-model";

export interface SmtpAttachment {
  name: string;
  content: Uint8Array;
}

export interface StagedMailAttachment {
  summary: MailAttachment;
  path: string;
  sha256: string;
}

function digest(content: Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

async function read(path: string): Promise<SmtpAttachment> {
  try {
    return await readPickedTaskAttachment(path, MAIL_ATTACHMENT_MAX_BYTES);
  } catch {
    // Keep local paths and underlying OS errors out of the IPC error.
    throw new Error("请选择可读取、非空且不超过 5 MiB 的普通文档或图片，不支持符号链接。");
  }
}

export async function stageMailAttachment(path: string): Promise<StagedMailAttachment> {
  const file = await read(path);
  return {
    path, sha256: digest(file.content),
    summary: {id: randomUUID(), name: file.name, bytes: file.content.length},
  };
}

/** Re-read and verify bounded bytes immediately before SMTP; only these bytes are sent. */
export async function recoverMailAttachment(attachment: StagedMailAttachment): Promise<SmtpAttachment> {
  try {
    const file = await read(attachment.path);
    if (file.name === attachment.summary.name && file.content.length === attachment.summary.bytes &&
        digest(file.content) === attachment.sha256) return file;
  } catch {
    // Treat an unavailable file and a changed file identically.
  }
  throw new Error("所选附件已更改、移动或不可读取。请移除后重新选择，再核对邮件。");
}
