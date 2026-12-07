import { createHash } from "node:crypto";
import { SJTU_IMAP_PORT, SJTU_MAIL_HOST, type CampusMailCredentials, type MailEnvelope, type MailIncomingAttachment } from "../../shared/mail-model";
import { connectMailTls, type MailWire, type MailWireFactory } from "./mail-wire";
import type {VisibleMailAddresses} from "./mail-derived-draft";
import { parseImapFolder, validMailFolderName, type ImapSelectableFolder } from "./mail-folders";
import { mailThreadReferences } from "../../shared/mail-threads";
import { MAX_STRUCTURE_LENGTH, parseMailAttachmentParts, type IncomingMailPart } from "./mail-body-structure";
import { decodeIncomingMailFile, MAIL_INCOMING_ENCODED_MAX } from "./mail-incoming-save";
import {extractApprovedMailText} from "./mail-body-text";

const MAX_MESSAGES_PER_SYNC = 50;
const MAX_SEARCH_IDS = 100_000;

function decodeWord(charset: string, encoding: string, encoded: string): string {
  try {
    let bytes: Buffer;
    if (encoding.toLowerCase() === "b") {
      bytes = Buffer.from(encoded, "base64");
    } else {
      const source = encoded.replace(/_/g, " ");
      const values: number[] = [];
      for (let i = 0; i < source.length; i++) {
        if (source[i] === "=" && /^[0-9a-f]{2}$/i.test(source.slice(i + 1, i + 3))) {
          values.push(parseInt(source.slice(i + 1, i + 3), 16));
          i += 2;
        } else {
          values.push(source.charCodeAt(i));
        }
      }
      bytes = Buffer.from(values);
    }
    return new TextDecoder(charset, {fatal: false}).decode(bytes);
  } catch {
    return "[unsupported email header encoding]";
  }
}

/** RFC 2047 encoded-words, including adjacent encoded tokens. */
export function decodeMailHeader(value: string): string {
  return value.replace(/(=\?[^?]+\?[bq]\?[^?]*\?=)(?:\s+(?==\?[^?]+\?[bq]\?))?/gi, "$1")
    .replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_, charset: string, encoding: string, encoded: string) =>
      decodeWord(charset, encoding, encoded))
    .replace(/[\x00-\x1f\x7f]/g, " ").trim().slice(0, 500);
}

export function parseMailHeaderLiteral(raw: Buffer, uid: number, uidValidity: number): MailEnvelope {
  // Headers are capped before parsing; never render HTML from untrusted mail.
  const headerSection=raw.toString("latin1").split(/\r?\n\r?\n/,1)[0];
  const unfolded = headerSection.replace(/\r?\n[ \t]+/g, " ");
  const fields = new Map<string, string>();
  const duplicate = new Set<string>();
  for (const line of unfolded.split(/\r?\n/)) {
    const match = /^([a-z0-9-]+):\s*(.*)$/i.exec(line);
    if (match) {
      const key = match[1].toLowerCase();
      if (fields.has(key)) duplicate.add(key);
      fields.set(key, match[2]);
    }
  }
  const from = decodeMailHeader(fields.get("from") || "(unknown sender)");
  const subject = decodeMailHeader(fields.get("subject") || "(no subject)");
  const rawDate = fields.get("date") ?? "";
  const timestamp = Date.parse(rawDate);
  const id = duplicate.has("message-id") ? "" : fields.get("message-id") ?? "";
  const related = mailThreadReferences(["in-reply-to", "references"].map(
    field => duplicate.has(field) ? "" : fields.get(field) ?? "",
  ));
  return {
    uid, uidValidity, from, subject,
    date: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
    messageId: /^[^\r\n]{1,255}$/.test(id) ? id.trim() : null,
    ...(related.length ? {threadReferences: related} : {}),
  };
}

/** Read address headers only; duplicate routing fields are ambiguous. */
function visibleMailAddresses(raw:Buffer):VisibleMailAddresses{
  const fields=new Map<string,string>();
  const section=raw.toString("latin1").split(/\r?\n\r?\n/,1)[0].replace(/\r?\n[ \t]+/g," ");
  for(const line of section.split(/\r?\n/)){
    const field=/^(from|reply-to|to|cc):[ \t]*(.*)$/i.exec(line);
    if(!field)continue;
    const key=field[1].toLowerCase();
    if(fields.has(key))throw Error("原邮件有重复的地址头，无法安全回复全部。");
    fields.set(key,field[2].trim());
  }
  return {from:fields.get("from")??"",replyTo:fields.get("reply-to"),to:fields.get("to"),cc:fields.get("cc")};
}

function quoted(value: string): string {
  if (/[\r\n\x00]/.test(value)) throw new Error("Invalid IMAP login field");
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export class ImapInboxReader {
  constructor(
    private readonly wireFactory: MailWireFactory = connectMailTls,
    private readonly host: string = SJTU_MAIL_HOST,
    private readonly port: number = SJTU_IMAP_PORT,
  ) {}

  private async tagged(wire: MailWire, tag: string, command: string): Promise<string[]> {
    await wire.write(`${tag} ${command}\r\n`);
    const lines: string[] = [];
    for (let count = 0; count < 500; count++) {
      const line = await wire.readLine();
      if (line.startsWith(`${tag} `)) {
        if (!/^A\d+ OK(?:\s|$)/i.test(line)) {
          throw new Error("IMAP server rejected the requested operation");
        }
        return lines;
      }
      if (line.length > 1024 * 1024) throw new Error("IMAP response exceeded safe limit");
      lines.push(line);
    }
    throw new Error("IMAP returned too many response lines");
  }


  /** On-demand IMAP read-only fetch of one explicitly approved message.
   * The body is returned to the Main coordinator, never stored in mail.sqlite. */
  async readBody(credentials:CampusMailCredentials,uid:number,expectedValidity:number):
    Promise<{envelope:MailEnvelope;body:string}>{
    const bytes=await this.readOne(credentials,uid,expectedValidity,false);
    return {envelope:parseMailHeaderLiteral(bytes,uid,expectedValidity),body:extractApprovedMailText(bytes)};
  }

  async readReplyHeaders(credentials:CampusMailCredentials,uid:number,expectedValidity:number):
    Promise<{envelope:MailEnvelope;headers:VisibleMailAddresses}>{
    const bytes=await this.readOne(credentials,uid,expectedValidity,true);
    return {envelope:parseMailHeaderLiteral(bytes,uid,expectedValidity),headers:visibleMailAddresses(bytes)};
  }

  private async readOne(credentials:CampusMailCredentials,uid:number,expectedValidity:number,headersOnly:boolean):Promise<Buffer>{
    if(!Number.isSafeInteger(uid)||uid<1||
       !Number.isSafeInteger(expectedValidity)||expectedValidity<1)
      throw Error("Invalid approved IMAP message identity");
    const wire=await this.wireFactory(this.host,this.port);
    let n=0;const tag=()=> "A"+String(++n).padStart(4,"0");
    try{
      const hello=await wire.readLine();
      if(!/^\* (OK|PREAUTH)\b/i.test(hello))
        throw Error("IMAP greeting was not accepted");
      if(!/^\* PREAUTH\b/i.test(hello))
        await this.tagged(wire,tag(),
          "LOGIN "+quoted(credentials.username)+" "+quoted(credentials.password));
      const examine=await this.tagged(wire,tag(),'EXAMINE "INBOX"');
      const validity=Number(examine.map(x=>/\[UIDVALIDITY\s+(\d+)\]/i.exec(x))
        .find(Boolean)?.[1]);
      if(validity!==expectedValidity)
        throw Error("IMAP UIDVALIDITY changed; authorize the mail again");
      const fetchTag=tag();
      const fields="FROM SUBJECT DATE MESSAGE-ID REPLY-TO TO CC";
      const item=headersOnly?"HEADER.FIELDS ("+fields+")":"";
      const limit=headersOnly?8192:65536;
      await wire.write(fetchTag+" UID FETCH "+uid+" (UID BODY.PEEK["+item+"]<0."+limit+">)\r\n");
      let result:Buffer|null=null;
      for(let i=0;i<24;i++){
        const line=await wire.readLine();
        if(line.startsWith(fetchTag+" ")){
          if(!new RegExp("^"+fetchTag+" OK(?:\\s|$)","i").test(line))
            throw Error("IMAP body fetch failed");
          if(!result)throw Error("Selected mail body no longer available");
          return result;
        }
        const matcher=headersOnly
          ? /^\* \d+ FETCH \(UID (\d+) BODY\[HEADER\.FIELDS \(([A-Z -]+)\)\](?:<0>)? \{(\d+)\}$/i
          : /^\* \d+ FETCH \(UID (\d+) BODY\[\](?:<0>)? \{(\d+)\}$/i;
        const match=matcher.exec(line);
        if(!match)continue;
        if(Number(match[1])!==uid||result)
          throw Error("IMAP body response does not match approved UID");
        if(headersOnly&&match[2].toUpperCase().split(/ +/).sort().join(" ")!==fields.split(" ").sort().join(" "))
          throw Error("IMAP response does not match requested visible address fields");
        const size=Number(match[headersOnly?3:2]);
        if(!Number.isSafeInteger(size)||size<1||size>limit||(headersOnly&&size===limit))
          throw Error("Approved mail content exceeded the safe read cap");
        result=await wire.readBytes(size);
      }
      throw Error("IMAP body fetch exceeded response safety limits");
    }finally{wire.close();}
  }

  /** BODYSTRUCTURE carries metadata only; never fetch MIME payloads or mark a message read. */
  async readAttachmentMetadata(credentials: CampusMailCredentials, uid: number, expectedValidity: number):
    Promise<Array<MailIncomingAttachment & {saveProof?:string}>> {
    return this.withAttachmentParts(credentials,uid,expectedValidity,async(_wire,parts,proof)=>
      parts.map(({metadata,saveAvailable})=>({...metadata,...(saveAvailable?{saveProof:proof}:{})})));
  }

  async readSelectedAttachment(credentials:CampusMailCredentials,uid:number,validity:number,index:number,
    expected:MailIncomingAttachment,expectedProof:string,verify:()=>void):Promise<Buffer>{
    return this.withAttachmentParts(credentials,uid,validity,async(wire,parts,proof)=>{
      const part=parts[index], meta=part?.metadata;
      if(proof!==expectedProof||!part?.saveAvailable||!meta||meta.name!==expected.name||meta.mediaType!==expected.mediaType||
        meta.encodedBytes!==expected.encodedBytes||!/^\d+(?:\.\d+)*$/.test(part.section))
        throw Error("附件清单已变化，请重新查看。");
      verify();
      await wire.write("A0004 UID FETCH "+uid+" (UID BODY.PEEK["+part.section+"]<0."+meta.encodedBytes+">)\r\n");
      let raw:Buffer|null=null;
      let needsClose=false;
      for(let step=0;step<24;step++){
        const line=await wire.readLine();
        if(needsClose){
          if(line!==")")throw Error("附件响应边界无效。");
          needsClose=false;continue;
        }
        if(line.startsWith("A0004 ")){
          if(!/^A0004 OK(?:\s|$)/i.test(line)||!raw)throw Error("附件读取未完成。");
          verify();
          return decodeIncomingMailFile(raw,meta.mediaType);
        }
        const match=/^\* \d+ FETCH \(UID (\d+) BODY\[(\d+(?:\.\d+)*)\](?:<0>)? \{(\d+)\}$/i.exec(line);
        if(!match){
          if(/\{\d+\+?\}$|\bBODY\[/i.test(line))throw Error("未请求的附件响应。");
          continue;
        }
        const size=Number(match[3]);
        if(raw||Number(match[1])!==uid||match[2]!==part.section||!Number.isSafeInteger(size)||
          size!==meta.encodedBytes||size<1||size>MAIL_INCOMING_ENCODED_MAX)
          throw Error("附件响应范围或大小与预览不一致。");
        raw=await wire.readBytes(size);
        needsClose=true;
      }
      throw Error("附件响应超过安全限制。");
    });
  }

  private async withAttachmentParts<T>(credentials:CampusMailCredentials,uid:number,expectedValidity:number,
    use:(wire:MailWire,parts:IncomingMailPart[],proof:string)=>Promise<T>):Promise<T> {
    if (!Number.isSafeInteger(uid) || uid < 1 ||
        !Number.isSafeInteger(expectedValidity) || expectedValidity < 1)
      throw Error("Invalid selected IMAP message identity");
    const wire = await this.wireFactory(this.host, this.port);
    try {
      const hello = await wire.readLine();
      if (!/^\* (OK|PREAUTH)\b/i.test(hello)) throw Error("IMAP greeting was not accepted");
      if (!/^\* PREAUTH\b/i.test(hello))
        await this.tagged(wire, "A0001", "LOGIN " + quoted(credentials.username) + " " + quoted(credentials.password));
      const examined = await this.tagged(wire, "A0002", 'EXAMINE "INBOX"');
      const validities = examined.flatMap(line => [...line.matchAll(/\[UIDVALIDITY (\d+)\]/gi)].map(m => Number(m[1])));
      if (!validities.length || validities.some(value => value !== expectedValidity))
        throw Error("IMAP UIDVALIDITY changed; synchronize the inbox again");
      await wire.write("A0003 UID FETCH " + uid + " (UID BODYSTRUCTURE)\r\n");
      let metadata: IncomingMailPart[] | null = null;
      let proof = "";
      for (let step = 0; step < 24; step++) {
        const line = await wire.readLine();
        if (line.length > MAX_STRUCTURE_LENGTH + 128 || /\{\d+\+?\}$/.test(line))
          throw Error("附件结构超过安全限制或使用了不支持的格式。");
        if (line.startsWith("A0003 ")) {
          if (!/^A0003 OK(?:\s|$)/i.test(line) || metadata === null)
            throw Error("无法读取所选邮件的附件清单。");
          return await use(wire,metadata,proof);
        }
        // Accept either order of the requested attributes. No embedded FETCH literals.
        const start = /^\* \d+ FETCH \(UID (\d+) BODYSTRUCTURE (.+)\)$/i.exec(line);
        const end = /^\* \d+ FETCH \(BODYSTRUCTURE (.+) UID (\d+)\)$/i.exec(line);
        if (!start && !end) {
          if (/\bBODYSTRUCTURE\b/i.test(line)) throw Error("无法安全识别服务器返回的附件结构。");
          continue;
        }
        if (Number(start?.[1] ?? end?.[2]) !== uid || metadata !== null)
          throw Error("附件清单与所选邮件不匹配。");
        const structure = start?.[2] ?? end![1];
        metadata = parseMailAttachmentParts(structure);
        proof = createHash("sha256").update(structure).digest("hex");
      }
      throw Error("附件清单响应超过安全限制。");
    } finally { wire.close(); }
  }

  /** List selectable folders without fetching headers or changing flags. */
  async listFolders(credentials: CampusMailCredentials): Promise<ImapSelectableFolder[]> {
    const wire = await this.wireFactory(this.host, this.port);
    try {
      const greeting = await wire.readLine();
      if (!/^\* (OK|PREAUTH)\b/i.test(greeting)) throw Error("IMAP greeting was not accepted");
      if (!/^\* PREAUTH\b/i.test(greeting)) {
        await this.tagged(wire, "A0001", "LOGIN " + quoted(credentials.username) + " " + quoted(credentials.password));
      }
      await wire.write('A0002 LIST "" "*"\r\n');
      const found = new Map<string, ImapSelectableFolder>();
      for (let i = 0; i < 500; i++) {
        const line = await wire.readLine();
        if (line.startsWith("A0002 ")) {
          if (!/^A0002 OK(?:\s|$)/i.test(line)) throw Error("IMAP rejected mailbox listing");
          return [...found.values()].sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
        }
        if (line.length > 4096) throw Error("IMAP mailbox listing exceeded the safe read cap");
        const folder = await parseImapFolder(line, wire);
        if (folder) found.set(folder.wireName, folder);
        if (found.size > 100) throw Error("IMAP returned too many selectable mail folders");
      }
      throw Error("IMAP mailbox listing exceeded the safe read cap");
    } finally { wire.close(); }
  }

  async readRecent(credentials: CampusMailCredentials, folder = "INBOX"): Promise<{uidValidity:number;messages:MailEnvelope[]}> {
    if (!validMailFolderName(folder)) throw Error("Invalid selected mail folder");
    const wire = await this.wireFactory(this.host, this.port);
    let tag = 0;
    const nextTag = () => `A${String(++tag).padStart(4, "0")}`;
    try {
      const greeting = await wire.readLine();
      if (!/^\* (OK|PREAUTH)\b/i.test(greeting)) {
        throw new Error("IMAP greeting was not accepted");
      }
      if (!/^\* PREAUTH\b/i.test(greeting)) {
        await this.tagged(wire, nextTag(),
          `LOGIN ${quoted(credentials.username)} ${quoted(credentials.password)}`);
      }

      // EXAMINE is read-only; fetching header fields uses BODY.PEEK.
      const examine = await this.tagged(wire, nextTag(), "EXAMINE " + quoted(folder));
      const validity = examine.map(line => /\[UIDVALIDITY\s+(\d+)\]/i.exec(line))
        .find(Boolean)?.[1];
      const uidValidity = Number(validity);
      if (!Number.isSafeInteger(uidValidity) || uidValidity < 1) {
        throw new Error("IMAP server did not provide a valid UIDVALIDITY");
      }

      const search = await this.tagged(wire, nextTag(), "UID SEARCH ALL");
      const ids: number[] = [];
      for (const line of search) {
        if (!/^\* SEARCH(?:\s|$)/i.test(line)) continue;
        for (const item of line.replace(/^\* SEARCH\s*/i, "").trim().split(/\s+/)) {
          if (!item) continue;
          const id = Number(item);
          if (!Number.isSafeInteger(id) || id < 1) throw new Error("Invalid IMAP UID");
          ids.push(id);
          if (ids.length > MAX_SEARCH_IDS) throw new Error("Inbox exceeds search safety limits");
        }
      }
      const recent = [...new Set(ids)].sort((a, b) => b - a).slice(0, MAX_MESSAGES_PER_SYNC);
      if (!recent.length) return {uidValidity,messages:[]};

      const fetchTag = nextTag();
      const fieldsToFetch = "FROM SUBJECT DATE MESSAGE-ID" + (folder === "INBOX" ? " IN-REPLY-TO REFERENCES" : "");
      const expectedFields = fieldsToFetch.split(" ").sort().join(" ");
      await wire.write(`${fetchTag} UID FETCH ${recent.join(",")} (UID BODY.PEEK[HEADER.FIELDS (${fieldsToFetch})])\r\n`);
      const found = new Map<number, MailEnvelope>();
      for (let step = 0; step < MAX_MESSAGES_PER_SYNC * 5 + 100; step++) {
        const line = await wire.readLine();
        if (line.startsWith(`${fetchTag} `)) {
          if (!new RegExp(`^${fetchTag} OK(?:\\s|$)`, "i").test(line)) {
            throw new Error("IMAP header fetch failed");
          }
          return {uidValidity,messages:[...found.values()].sort((a, b) => b.uid - a.uid)};
        }
        const match = /^\* \d+ FETCH \(.*?\bUID (\d+)\b.+?BODY\[HEADER\.FIELDS \(([A-Z -]+)\)\](?:<0>)? \{(\d+)\}$/i.exec(line);
        if (!match) {
          if (/\{\d+\+?\}$/.test(line)) throw Error("Unexpected IMAP header literal");
          continue;
        }
        const uid = Number(match[1]);
        const fields = match[2].toUpperCase().split(/ +/).sort().join(" ");
        const size = Number(match[3]);
        if (fields !== expectedFields || size < 0 || size > 32_768 || found.has(uid))
          throw Error("Unexpected IMAP header fetch response");
        if (!recent.includes(uid)) throw new Error("Unexpected IMAP UID in fetch result");
        const bytes = await wire.readBytes(size);
        found.set(uid, parseMailHeaderLiteral(bytes, uid, uidValidity));
        // Usually the literal is followed by a blank line and a closing ")".
        // Remaining IMAP response lines are consumed by the main read loop.
      }
      throw new Error("IMAP header fetch exceeded safety limits");
    } finally {
      wire.close();
    }
  }
}
