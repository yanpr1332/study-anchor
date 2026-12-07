import { randomUUID } from "node:crypto";
import {
  SJTU_MAIL_HOST, SJTU_SMTP_PORT, normalizeAddress, parseMailDraft, mailEnvelopeRecipients,
  MAIL_ATTACHMENT_MAX_BYTES, MAIL_ATTACHMENT_MAX_COUNT, MAIL_ATTACHMENT_TOTAL_BYTES,
  type CampusMailCredentials, type MailDraft, type MailTransportOutcome,
} from "../../shared/mail-model";
import {validateTaskAttachmentName} from "../../shared/task-attachment-model";
import { connectMailTls, type MailWire, type MailWireFactory } from "./mail-wire";
import type {SmtpAttachment} from "./mail-attachments";

function base64Lines(content: string | Uint8Array): string {
  const bytes = typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content);
  return bytes.toString("base64").match(/.{1,76}/g)?.join("\r\n") ?? "";
}

function encodedSubject(subject: string): string {
  // Fold RFC 2047 words at Unicode code point boundaries.
  const words: string[] = [];
  let chunk = "", size = 0;
  for (const codePoint of subject) {
    const bytes = Buffer.byteLength(codePoint);
    if (size + bytes > 39) {
      words.push(chunk);
      chunk = ""; size = 0;
    }
    chunk += codePoint; size += bytes;
  }
  words.push(chunk);
  return words.map(word => `=?UTF-8?B?${Buffer.from(word).toString("base64")}?=`).join("\r\n ");
}

function disposition(name: string): string {
  validateTaskAttachmentName(name);
  if (/^[A-Za-z0-9 ._-]{1,44}$/.test(name)) {
    return `Content-Disposition: attachment; filename="${name}"`;
  }
  // RFC 2231 continuations preserve UTF-8 and punctuation. Do not include a
  // second fallback filename: some clients prefer it over the real name.
  const tokens = Array.from(Buffer.from(name, "utf8"), byte => `%${byte.toString(16).padStart(2, "0").toUpperCase()}`);
  const parts: string[] = [];
  for (let offset = 0; offset < tokens.length; offset += 14) {
    parts.push(` filename*${offset / 14}*=${offset === 0 ? "UTF-8''" : ""}${tokens.slice(offset, offset + 14).join("")}`);
  }
  return `Content-Disposition: attachment;\r\n${parts.join(";\r\n")}`;
}

/** Plain-text body and explicitly reviewed attachments only. */
export const createMailMessageId=()=>`<${randomUUID()}@study-anchor.local>`;
export const isOwnMailMessageId=(value:unknown):value is string=>
  typeof value==="string"&&/^<[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}@study-anchor\.local>$/.test(value);

export function formatSmtpMessage(from:string,draft:MailDraft,attachments:readonly SmtpAttachment[]=[],
  messageId=createMailMessageId()):string {
  draft = parseMailDraft(draft);
  from = normalizeAddress(from);
  if (attachments.length > MAIL_ATTACHMENT_MAX_COUNT ||
      attachments.some(({content}) => !(content instanceof Uint8Array) || content.length === 0 || content.length > MAIL_ATTACHMENT_MAX_BYTES) ||
      attachments.reduce((total, {content}) => total + content.length, 0) > MAIL_ATTACHMENT_TOTAL_BYTES) {
    throw new Error("Invalid SMTP attachment size or count");
  }
  if(!isOwnMailMessageId(messageId))throw Error("Invalid outgoing Message-ID");
  const headers = [
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${messageId}`,
    `From: <${from}>`,
    `To: ${draft.to.map(address => `<${address}>`).join(",\r\n ")}`,
    ...(draft.cc?.length?[`Cc: ${draft.cc.map(address=>`<${address}>`).join(",\r\n ")}`]:[]),
    // Bcc is deliberately absent from MIME, including a blank Bcc field.
    `Subject: ${encodedSubject(draft.subject)}`,
    ...(draft.replyMessageId ? [`In-Reply-To: ${draft.replyMessageId}`, `References: ${draft.replyMessageId}`] : []),
    "MIME-Version: 1.0",
  ];
  const plain = ['Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", base64Lines(draft.body)];
  if (attachments.length === 0) return [...headers, ...plain].join("\r\n");
  // '-' is not a base64 alphabet character, so neither body nor payload can
  // inject a boundary or bare SMTP terminator.
  const boundary = `study-anchor-${randomUUID()}`;
  return [
    ...headers, `Content-Type: multipart/mixed; boundary="${boundary}"`, "",
    `--${boundary}`, ...plain,
    ...attachments.flatMap(({name, content}) => [
      `--${boundary}`, "Content-Type: application/octet-stream",
      disposition(name), "Content-Transfer-Encoding: base64", "", base64Lines(content),
    ]),
    `--${boundary}--`,
  ].join("\r\n");
}

class SmtpReplyCode extends Error {constructor(readonly code:number){super("Unexpected SMTP reply code");}}

async function smtpReply(wire: MailWire, expected: number[]): Promise<string[]> {
  let code = 0;
  const lines: string[] = [];
  for (let index = 0; index < 50; index++) {
    const line = await wire.readLine();
    const match = /^(\d{3})([ -])(.*)$/.exec(line);
    if (!match) throw new Error("SMTP returned a malformed reply");
    const nextCode = Number(match[1]);
    if (code !== 0 && nextCode !== code) throw new Error("SMTP returned inconsistent reply lines");
    code = nextCode;
    lines.push(match[3]);
    if (match[2] !== "-") {
      if (!expected.includes(code)) throw new SmtpReplyCode(code);
      return lines;
    }
  }
  throw new Error("SMTP returned too many reply lines");
}

export class SmtpSender {
  constructor(
    private readonly wireFactory: MailWireFactory = connectMailTls,
    private readonly host: string = SJTU_MAIL_HOST,
    private readonly port: number = SJTU_SMTP_PORT,
  ) {}

  async send(credentials:CampusMailCredentials,draft:MailDraft,attachments:readonly SmtpAttachment[]=[],
    messageId=createMailMessageId(),authorizeBeforeData:()=>void=()=>{}):Promise<MailTransportOutcome>{
    draft=parseMailDraft(draft);
    const email=normalizeAddress(credentials.email);
    const payload=formatSmtpMessage(email,draft,attachments,messageId);
    let wire:MailWire|undefined;
    let dataStarted=false;
    let timeout:ReturnType<typeof setTimeout>|undefined;
    try{
      wire=await this.wireFactory(this.host,this.port);
      timeout=setTimeout(()=>{try{wire?.close();}catch{/* fail closed */}},90_000);
      timeout.unref?.();
      await smtpReply(wire,[220]);
      await wire.write("EHLO ate-workspace.local\r\n");
      const capabilities=await smtpReply(wire,[250]);
      if(!capabilities.some(line=>/^(?:AUTH\s+|AUTH=).*\bPLAIN\b/i.test(line)))
        return {status:"not_submitted",code:null};
      const auth=Buffer.from(`\0${credentials.username}\0${credentials.password}`).toString("base64");
      await wire.write(`AUTH PLAIN ${auth}\r\n`);
      await smtpReply(wire,[235]);
      await wire.write(`MAIL FROM:<${email}>\r\n`);
      await smtpReply(wire,[250]);
      for(const recipient of mailEnvelopeRecipients(draft)){
        await wire.write(`RCPT TO:<${recipient}>\r\n`);
        await smtpReply(wire,[250,251]);
      }
      await wire.write("DATA\r\n");
      await smtpReply(wire,[354]);
      authorizeBeforeData();
      dataStarted=true;
      await wire.write(`${payload}\r\n.\r\n`);
      await smtpReply(wire,[250]);
      // The DATA acknowledgement is the only acceptance boundary. Closing
      // immediately avoids waiting for QUIT after the result is already known.
      return {status:"accepted",code:250};
    }catch(error){
      // Shutdown replies (e.g. 421) after the terminator are treated as
      // uncertain, not used to infer the prior disposition of this mail.
      if(error instanceof SmtpReplyCode&&error.code>=400&&error.code<=599&&(!dataStarted||error.code!==421))
        return {status:"rejected",code:error.code};
      return {status:dataStarted?"uncertain":"not_submitted",code:null};
    }finally{
      if(timeout)clearTimeout(timeout);
      try{wire?.close();}catch{/* Closing does not change the SMTP outcome. */}
    }
  }
}
