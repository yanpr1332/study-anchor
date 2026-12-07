/** Email is separate from task authority. Syncing mail does not create or send tasks. */
export const SJTU_MAIL_HOST = "mail.sjtu.edu.cn";
export const SJTU_IMAP_PORT = 993;
export const SJTU_SMTP_PORT = 465;

export interface CampusMailCredentials {
  email: string;
  username: string;
  password: string;
}

export interface CampusMailConnectInput extends CampusMailCredentials {}

export interface MailEnvelope {
  uid: number;
  uidValidity: number;
  from: string;
  subject: string;
  date: string | null;
  messageId: string | null;
  /** Local INBOX relationship hints from server headers; not proof of authorship. */
  threadReferences?: string[];
}

export interface MailRecord extends MailEnvelope {
  account: string;
  receivedAt: string;
}

export interface MailIncomingAttachment {
  name: string | null;
  mediaType: string;
  /** Octets reported by BODYSTRUCTURE before decoding transfer encoding. */
  encodedBytes: number;
  /** Short-lived opaque identifier for an eligible file in a native review. */
  saveId?: string;
}

export interface MailSyncState {
  connected: boolean;
  email: string | null;
  running: boolean;
  lastAttempt: string | null;
  lastSuccess: string | null;
  lastError: string | null;
  messageCount: number;
}

/** Device-local policy for the currently connected INBOX only. */
export interface MailInboxAIStatus {
  account: string;
  enabled: boolean;
}

export interface MailDraft {
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  body: string;
  replyMessageId?: string;
}

export interface MailDraftSaveInput extends MailDraft { id?: string; }
export interface MailSavedDraft extends MailDraft {
  id: string;
  account: string;
  updatedAt: string;
}

export const MAIL_RECIPIENT_MAX_COUNT = 5;
export const MAIL_ATTACHMENT_MAX_COUNT = 5;
export const MAIL_ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;
export const MAIL_ATTACHMENT_TOTAL_BYTES = 10 * 1024 * 1024;

export interface MailAttachment {
  id: string;
  name: string;
  bytes: number;
}

export interface MailSendRequest extends MailDraft {
  attachmentIds?: string[];
}

export interface MailSendPreview extends MailDraft {
  attachments: MailAttachment[];
  confirmationId: string;
  expiresAt: string;
  from: string;
}

export type MailTransportOutcome =
  | {status:"accepted";code:250}
  | {status:"rejected";code:number}
  | {status:"not_submitted";code:null}
  | {status:"uncertain";code:null};
export type MailSubmissionStatus = MailTransportOutcome["status"]|"pending"|"observed_by_user"|"retry_allowed";
export interface MailSubmission {
  messageId:string;
  attemptedAt:string;
  status:MailSubmissionStatus;
  code:number|null;
}
export type MailReconcileChoice = "observed_by_user"|"retry_allowed";
export type MailConfirmResult =
  | {kind:"canceled"}
  | {kind:"result";entry:MailSubmission;recorded:boolean};

function object(input: unknown): Record<string, unknown> {
  if (input === null || Array.isArray(input) || typeof input !== "object") {
    throw new Error("Invalid mail request");
  }
  return input as Record<string, unknown>;
}

function exactKeys(data: Record<string, unknown>, keys: string[]): void {
  if (Object.keys(data).some(key => !keys.includes(key))) {
    throw new Error("Unexpected mail input field");
  }
}

export function normalizeAddress(value: unknown): string {
  if (typeof value !== "string" || value.length > 254 || value !== value.trim() ||
      /[\r\n<>\s,;\x00-\x1f\x7f]/.test(value) ||
      !/^[A-Za-z0-9.!#$%&'*+\-/=?^_`{|}~]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,63}$/.test(value)) {
    throw new Error("Invalid email address");
  }
  return value.toLowerCase();
}

export function parseCampusMailCredentials(input: unknown): CampusMailCredentials {
  const data = object(input);
  exactKeys(data, ["email", "username", "password"]);
  const email = normalizeAddress(data.email);
  if (!email.endsWith("@sjtu.edu.cn")) {
    throw new Error("This connector currently supports SJTU campus accounts only");
  }
  if (typeof data.username !== "string" ||
      !/^[A-Za-z0-9._@-]{1,128}$/.test(data.username)) {
    throw new Error("Invalid jAccount username");
  }
  if (typeof data.password !== "string" || !data.password ||
      data.password.length > 1024 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(data.password)) {
    throw new Error("Invalid email password or app authorization code");
  }
  return { email, username: data.username, password: data.password };
}

/** Recipient lists are explicit. A renderer cannot supply an alternate envelope. */
export function mailEnvelopeRecipients(draft:Pick<MailDraft,"to"|"cc"|"bcc">):string[]{
  return [...draft.to,...(draft.cc??[]),...(draft.bcc??[])];
}

function parseMailRecipients(data:Record<string,unknown>,requireTo:boolean):Pick<MailDraft,"to"|"cc"|"bcc">{
  const parseList=(raw:unknown,required:boolean):string[]=>{
    if(!required&&raw===undefined)return [];
    if(!Array.isArray(raw)||raw.length>MAIL_RECIPIENT_MAX_COUNT)
      throw Error("收件、抄送和密送合计最多 5 个地址。");
    return Array.from(raw,normalizeAddress);
  };
  const to=parseList(data.to,true),cc=parseList(data.cc,false),bcc=parseList(data.bcc,false);
  const all=mailEnvelopeRecipients({to,cc,bcc});
  if((requireTo&&to.length===0)||all.length>MAIL_RECIPIENT_MAX_COUNT)
    throw Error("发送须填写至少一个收件地址，收件、抄送和密送合计最多 5 个。");
  if(new Set(all).size!==all.length)throw Error("Duplicate recipients across To, Cc and Bcc");
  // Empty optional lists stay absent, so existing encrypted drafts keep their format.
  return {to,...(cc.length?{cc}:{}),...(bcc.length?{bcc}:{})};
}

export function parseMailDraft(input: unknown): MailDraft {
  const data = object(input);
  exactKeys(data, ["to", "cc", "bcc", "subject", "body", "replyMessageId"]);
  const recipients=parseMailRecipients(data,true);
  if (typeof data.subject !== "string" || !data.subject.trim() ||
      data.subject.length > 180 || /[\r\n\x00-\x1f\x7f]/.test(data.subject)) {
    throw new Error("Invalid mail subject");
  }
  if (typeof data.body !== "string" || !data.body.trim() ||
      data.body.length > 10000 || /\x00/.test(data.body)) {
    throw new Error("Invalid mail body");
  }
  return {
    ...recipients, subject: data.subject.trim(), body: data.body,
    ...(data.replyMessageId === undefined ? {} : {replyMessageId: parseReplyMessageId(data.replyMessageId)}),
  };
}

export function parseMailAttachmentId(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)) {
    throw new Error("无效的邮件附件标识。");
  }
  return value;
}

export function parseMailSendRequest(input: unknown): {draft: MailDraft; attachmentIds: string[]} {
  const data = object(input);
  const {attachmentIds, ...draft} = data;
  if (attachmentIds !== undefined && (!Array.isArray(attachmentIds) || attachmentIds.length > MAIL_ATTACHMENT_MAX_COUNT)) {
    throw new Error("邮件附件数量无效。");
  }
  const ids = Array.isArray(attachmentIds) ? Array.from(attachmentIds, parseMailAttachmentId) : [];
  if (new Set(ids).size !== ids.length) throw new Error("重复的邮件附件。");
  return {draft: parseMailDraft(draft), attachmentIds: ids};
}

function parseReplyMessageId(value: unknown): string {
  if (typeof value !== "string" || value.length > 250 ||
      !/^<[^<>\r\n\x00-\x1f\x7f]{1,245}>$/.test(value))
    throw Error("Invalid reply message reference");
  return value;
}

/** Saving a draft may be incomplete; sending always uses strict parseMailDraft. */
export function parseMailDraftSave(input: unknown): MailDraftSaveInput {
  const data = object(input);
  exactKeys(data, ["id", "to", "cc", "bcc", "subject", "body", "replyMessageId"]);
  if (data.id !== undefined &&
      (typeof data.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(data.id)))
    throw Error("Invalid draft identifier");
  const recipients=parseMailRecipients(data,false);
  if (typeof data.subject !== "string" || data.subject.length > 180 ||
      /[\r\n\x00-\x1f\x7f]/.test(data.subject)) throw Error("Invalid draft subject");
  if (typeof data.body !== "string" || data.body.length > 10000 || /\x00/.test(data.body))
    throw Error("Invalid draft body");
  return {
    ...recipients, subject: data.subject, body: data.body,
    ...(data.id === undefined ? {} : {id: data.id as string}),
    ...(data.replyMessageId === undefined ? {} : {replyMessageId: parseReplyMessageId(data.replyMessageId)}),
  };
}

/** Only a single, safe RFC5322 sender can be used as an automatic reply target. */
export function replyAddress(from: string): string {
  if (typeof from !== "string" || from.length > 500) throw Error("Invalid mail sender");
  const match = /<([^<>]+)>\s*$/.exec(from);
  if (match && /[<>]/.test(from.slice(0, match.index)))
    throw Error("Multiple sender addresses cannot be used as a reply target");
  return normalizeAddress(match ? match[1] : from);
}


/** User-requested folder previews are not persisted or sent to AI. */
export interface MailFolderChoice { id: string; label: string; }
export interface MailFolderHeader { from: string; subject: string; date: string | null; analysisId?:string; }
