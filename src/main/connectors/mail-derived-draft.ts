import {
  MAIL_RECIPIENT_MAX_COUNT, normalizeAddress, parseMailDraftSave, replyAddress,
  type MailDraft, type MailRecord,
} from "../../shared/mail-model";

export type VisibleMailAddresses = { from: string; replyTo?: string; to?: string; cc?: string };

const HEADER_ERROR = "无法安全识别原邮件的收件范围。请改用回复，并手工核对地址。";

// Intentionally supports only unambiguous mailboxes; never guess at groups or comments.
function addresses(header: string | undefined): string[] {
  if (header === undefined) return [];
  if (!header.trim() || header.length > 4096 || /[\x00-\x08\x0a-\x1f\x7f]/.test(header)) {
    throw Error(HEADER_ERROR);
  }
  const entries: string[] = [];
  let start = 0, quoted = false, escaped = false, angled = false;
  for (let i = 0; i < header.length; i++) {
    const c = header[i];
    if (escaped) { escaped = false; continue; }
    if (quoted && c === "\\") { escaped = true; continue; }
    if (c === '"') { quoted = !quoted; continue; }
    if (quoted) continue;
    if (c === "<") {
      if (angled) throw Error(HEADER_ERROR);
      angled = true;
    } else if (c === ">") {
      if (!angled) throw Error(HEADER_ERROR);
      angled = false;
    } else if (!angled && /[():;\\]/.test(c)) {
      throw Error(HEADER_ERROR);
    } else if (c === "," && !angled) {
      entries.push(header.slice(start, i));
      start = i + 1;
    }
  }
  if (quoted || escaped || angled) throw Error(HEADER_ERROR);
  entries.push(header.slice(start));
  try {
    return entries.map(entry => {
      const match=/^(.*)<[^<>]+>$/.exec(entry.trim());
      if(match&&match[1].trim()&&!/^(?:"(?:[^"\\]|\\[ -~])*"|[^"@<>]+)$/.test(match[1].trim()))
        throw Error(HEADER_ERROR);
      return replyAddress(entry.trim());
    });
  }
  catch { throw Error(HEADER_ERROR); }
}

function subjectWithPrefix(subject: string, prefix: "Re" | "Fwd"): string {
  const alreadyPrefixed = prefix === "Re" ? /^re:/i : /^fw(?:d)?:/i;
  return (alreadyPrefixed.test(subject) ? subject : prefix + ": " + subject).slice(0, 180);
}

/** Never takes Bcc or expands a mailing list. Only builds editable, unsent text. */
export function deriveReplyAll(mail: MailRecord, headers: VisibleMailAddresses): MailDraft {
  const self = normalizeAddress(mail.account);
  const sender = addresses(headers.replyTo ?? headers.from);
  if (sender.length !== 1) throw Error(HEADER_ERROR);
  const originalTo = addresses(headers.to);
  const originalCc = addresses(headers.cc);
  const seen = new Set([self]);
  const unique = (list: string[]) => list.filter(address => {
    if (seen.has(address)) return false;
    seen.add(address);
    return true;
  });
  const to = unique([...sender, ...originalTo]);
  const cc = unique(originalCc);
  if (!to.length && cc.length) to.push(cc.shift()!);
  if (!to.length || to.length + cc.length > MAIL_RECIPIENT_MAX_COUNT) throw Error(HEADER_ERROR);
  const replyMessageId = mail.messageId && /^<[^<>\r\n\x00-\x1f\x7f]{1,245}>$/.test(mail.messageId)
    ? mail.messageId : undefined;
  return parseMailDraftSave({
    to, cc, subject: subjectWithPrefix(mail.subject, "Re"), body: "",
    ...(replyMessageId ? {replyMessageId} : {}),
  });
}

/** Do not incorporate original recipients, attachments, or threading headers. */
export function deriveForward(mail: MailRecord, approvedText: string): MailDraft {
  return parseMailDraftSave({
    to: [], subject: subjectWithPrefix(mail.subject, "Fwd"),
    body: "\n\n--- 转发原文（纯文本摘录） ---\n" + approvedText.split(/\r?\n/).map(line => "> " + line).join("\n"),
  });
}
