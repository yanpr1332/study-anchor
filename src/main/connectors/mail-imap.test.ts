import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ImapInboxReader, decodeMailHeader, parseMailHeaderLiteral } from "./mail-imap";
import type { MailWire } from "./mail-wire";

class TranscriptWire implements MailWire {
  writes: string[] = [];
  closed = false;
  constructor(private readonly lines: string[],private readonly literals:Buffer[] = []) {}
  async readLine():Promise<string>{
    const next=this.lines.shift();
    if (next===undefined) throw new Error("Unexpected IMAP transcript EOF");
    return next;
  }
  async readBytes(n:number):Promise<Buffer>{
    const next=this.literals.shift();
    if (!next || next.length!==n) throw new Error("Unexpected literal framing");
    return next;
  }
  async write(value:string|Buffer):Promise<void>{this.writes.push(value.toString());}
  close():void{this.closed=true;}
}
const credentials={email:"student@sjtu.edu.cn",username:"student",password:"secret"};

describe("IMAP read-only inbox",()=>{
  it("fetches only recent header fields and preserves UIDVALIDITY",async()=>{
    const first=Buffer.from("From: Teacher <t@sjtu.edu.cn>\r\nSubject: =?UTF-8?B?5L2g5aW9?=\r\nDate: Tue, 10 Nov 2026 09:00:00 +0800\r\nMessage-ID: <x@sjtu.edu.cn>\r\nIn-Reply-To: <parent@example.edu>\r\nReferences: <root@example.edu>\r\n <parent@example.edu>\r\n\r\n","utf8");
    const second=Buffer.from("From: Another <a@sjtu.edu.cn>\r\nSubject: Exam\r\n\r\n");
    const wire=new TranscriptWire([
      "* OK IMAP4 ready",
      "A0001 OK authenticated",
      "* FLAGS (\\Seen)",
      "* OK [UIDVALIDITY 128] valid",
      "A0002 OK EXAMINE completed",
      "* SEARCH 3 5",
      "A0003 OK SEARCH completed",
      `* 2 FETCH (UID 5 BODY[HEADER.FIELDS (FROM SUBJECT DATE MESSAGE-ID IN-REPLY-TO REFERENCES)] {${first.length}}`,
      ")",
      `* 1 FETCH (UID 3 BODY[HEADER.FIELDS (FROM SUBJECT DATE MESSAGE-ID IN-REPLY-TO REFERENCES)] {${second.length}}`,
      ")",
      "A0004 OK UID FETCH completed",
    ],[first,second]);
    const client=new ImapInboxReader(async()=>wire);
    const response=await client.readRecent(credentials);
    expect(response.uidValidity).toBe(128);
    expect(response.messages).toHaveLength(2);
    expect(response.messages[0]).toMatchObject({uid:5,uidValidity:128,subject:"你好",
      threadReferences:["<parent@example.edu>","<root@example.edu>"]});
    expect(wire.writes.join("")).toContain('EXAMINE "INBOX"');
    expect(wire.writes.join("")).toContain("BODY.PEEK[HEADER.FIELDS");
    expect(wire.writes.join("")).not.toContain("STORE");
    expect(wire.closed).toBe(true);
  });

  it("fails closed when server omits UIDVALIDITY",async()=>{
    const wire=new TranscriptWire([
      "* OK ready","A0001 OK authenticated","A0002 OK EXAMINE completed",
    ]);
    await expect(new ImapInboxReader(async()=>wire).readRecent(credentials))
      .rejects.toThrow("UIDVALIDITY");
    expect(wire.closed).toBe(true);
  });


  it("retrieves one approved UID with EXAMINE + BODY.PEEK and no STORE",async()=>{
    const bytes=Buffer.from("From: Teacher\r\nSubject: Lab\r\n"+
      "Content-Type: text/plain; charset=utf-8\r\n\r\nLab due 2026-12-16");
    const wire=new TranscriptWire([
      "* OK connected","A0001 OK login","* FLAGS (\\Seen)",
      "* OK [UIDVALIDITY 4] stable","A0002 OK selected",
      "* 1 FETCH (UID 7 BODY[]<0> {"+bytes.length+"}",
      ")","A0003 OK fetched",
    ],[bytes]);
    const result=await new ImapInboxReader(async()=>wire).readBody(credentials,7,4);
    expect(result.envelope).toMatchObject({uid:7,uidValidity:4,subject:"Lab"});
    expect(result.body).toContain("Lab due 2026-12-16");
    expect(wire.writes.join("")).toContain("UID FETCH 7 (UID BODY.PEEK[]<0.65536>)");
    expect(wire.writes.join("")).not.toContain(" STORE ");
    expect(wire.closed).toBe(true);
  });
  it("refuses an invalid UIDVALIDITY before IMAP body retrieval",async()=>{
    const wire=new TranscriptWire([
      "* OK connected","A0001 OK login","* OK [UIDVALIDITY 8] changed","A0002 OK selected",
    ]);
    await expect(new ImapInboxReader(async()=>wire).readBody(credentials,7,4))
      .rejects.toThrow("UIDVALIDITY changed");
    expect(wire.writes.join("")).not.toContain("BODY.PEEK[]");
    expect(wire.closed).toBe(true);
  });
  it("reads only visible addressing fields of the selected UID, never body or Bcc",async()=>{
    const bytes=Buffer.from("From: teacher@example.org\r\nSubject: Lab\r\n"
      +"To: student@sjtu.edu.cn,\r\n peer@example.org\r\nCc: mentor@example.org\r\n"
      +"Bcc: private@example.org\r\n\r\n");
    const wire=new TranscriptWire([
      "* PREAUTH connected","* OK [UIDVALIDITY 4] stable","A0001 OK selected",
      "* 1 FETCH (UID 7 BODY[HEADER.FIELDS (FROM SUBJECT DATE MESSAGE-ID REPLY-TO TO CC)]<0> {"+bytes.length+"}",
      ")","A0002 OK fetched",
    ],[bytes]);
    const result=await new ImapInboxReader(async()=>wire).readReplyHeaders(credentials,7,4);
    expect(result.headers).toEqual({
      from:"teacher@example.org",to:"student@sjtu.edu.cn, peer@example.org",cc:"mentor@example.org",replyTo:undefined,
    });
    expect(wire.writes.join("")).toContain("BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE MESSAGE-ID REPLY-TO TO CC)]<0.8192>");
    expect(wire.writes.join("")).not.toMatch(/BCC|BODY\.PEEK\[\]|STORE/);
    expect(wire.closed).toBe(true);
  });

  it("rejects repeated routing headers rather than preferring one",async()=>{
    const bytes=Buffer.from("From: teacher@example.org\r\nTo: a@example.org\r\nTo: b@example.org\r\n\r\n");
    const wire=new TranscriptWire([
      "* PREAUTH connected","* OK [UIDVALIDITY 4] stable","A0001 OK selected",
      "* 1 FETCH (UID 7 BODY[HEADER.FIELDS (FROM SUBJECT DATE MESSAGE-ID REPLY-TO TO CC)]<0> {"+bytes.length+"}",
      ")","A0002 OK fetched",
    ],[bytes]);
    await expect(new ImapInboxReader(async()=>wire).readReplyHeaders(credentials,7,4))
      .rejects.toThrow("重复的地址头");
  });

  it("decodes and sanitizes RFC 2047 header text",()=>{
    expect(decodeMailHeader("=?UTF-8?B?5L2g5aW9?=")).toBe("你好");
    expect(decodeMailHeader("Hello\r\nBcc: fake")).not.toContain("\r");
    expect(parseMailHeaderLiteral(Buffer.from("Subject: Subject\r\n\r\n"),1,2).subject).toBe("Subject");
  });
});

describe("IMAP folder previews", () => {
  it("discovers quoted, literal and modified UTF-7 names without selecting folders", async () => {
    const literal = Buffer.from("团队归档");
    const wire = new TranscriptWire([
      "* OK ready", "A0001 OK authenticated",
      '* LIST () "/" "Inbox"',
      '* LIST (\\Noselect) "/" "Parent"',
      '* LIST () "/" "Sent Items"',
      '* LIST () "/" "&U9FO9g-"',
      '* LIST () "/" "Course/\\"special\\""',
      '* LIST () "/" {' + literal.length + '}',
      "",
      "A0002 OK listed",
    ], [literal]);
    const reader = new ImapInboxReader(async () => wire);
    expect(await reader.listFolders(credentials)).toEqual(expect.arrayContaining([
      { wireName: "Sent Items", label: "Sent Items" },
      { wireName: "&U9FO9g-", label: "发件" },
      { wireName: "Course/\"special\"", label: "Course/\"special\"" },
      { wireName: "团队归档", label: "团队归档" },
    ]));
    expect(wire.writes.map(line => line.split(" ")[1])).toEqual(["LOGIN", "LIST"]);
    expect(wire.closed).toBe(true);
  });

  it("selects exactly the discovery spelling with a read-only command", async () => {
    const literal = Buffer.from("From: Fixture author\r\nSubject: Archive entry\r\n\r\n");
    const wire = new TranscriptWire([
      "* OK ready", "A0001 OK auth", "* OK [UIDVALIDITY 4] stable", "A0002 OK selected",
      "* SEARCH 7", "A0003 OK search done",
      "* 1 FETCH (UID 7 BODY[HEADER.FIELDS (FROM SUBJECT DATE MESSAGE-ID)] {" + literal.length + "}",
      ")", "A0004 OK complete",
    ], [literal]);
    const reader = new ImapInboxReader(async () => wire);
    await expect(reader.readRecent(credentials, "Archive/\"Course\"")).resolves
      .toMatchObject({ messages: [{ subject: "Archive entry" }] });
    expect(wire.writes[1]).toBe('A0002 EXAMINE "Archive/\\"Course\\""\r\n');
    expect(wire.writes[3]).toContain("BODY.PEEK[HEADER.FIELDS");
    expect(wire.writes[3]).not.toContain("REFERENCES");
    expect(wire.writes.join("")).not.toContain("STORE");
    await expect(reader.readRecent(credentials, "bad\r\nfolder")).rejects.toThrow("Invalid selected");
  });

  it("rejects oversized or unrecognized literal framing", async () => {
    const wire = new TranscriptWire(["* OK ready", "A0001 OK auth", '* LIST () "/" {513}']);
    await expect(new ImapInboxReader(async () => wire).listFolders(credentials))
      .rejects.toThrow("safe read cap");
    expect(wire.closed).toBe(true);
  });
});

describe("single-mail BODYSTRUCTURE preview",()=>{
  const payload='("APPLICATION" "PDF" ("NAME" "report.pdf") NIL NIL "BASE64" 234)';
  const preauth=["* PREAUTH ready","* OK [UIDVALIDITY 42]","A0002 OK examined"];

  it("requests only UID and BODYSTRUCTURE and accepts both metadata attribute orders",async()=>{
    for (const row of ["UID 7 BODYSTRUCTURE "+payload,"BODYSTRUCTURE "+payload+" UID 7"]) {
      const wire=new TranscriptWire([...preauth,"* 1 FETCH ("+row+")","A0003 OK complete"]);
      await expect(new ImapInboxReader(async()=>wire).readAttachmentMetadata(credentials,7,42))
        .resolves.toEqual([{name:"report.pdf",mediaType:"application/pdf",encodedBytes:234}]);
      expect(wire.writes).toEqual(['A0002 EXAMINE "INBOX"\r\n',"A0003 UID FETCH 7 (UID BODYSTRUCTURE)\r\n"]);
      expect(wire.closed).toBe(true);
    }
  });

  it("rejects a different UID, mailbox generation, or unexpected literal without reading payloads",async()=>{
    const old=new TranscriptWire([...preauth]);
    await expect(new ImapInboxReader(async()=>old).readAttachmentMetadata(credentials,7,99))
      .rejects.toThrow("UIDVALIDITY");
    expect(old.writes).toHaveLength(1);
    for (const [row,reason] of [["* 1 FETCH (UID 8 BODYSTRUCTURE "+payload+")","不匹配"],["* 1 FETCH (UID 7 BODY[] {999}","不支持"]]) {
      const wire=new TranscriptWire([...preauth,row,"A0003 OK complete"]);
      await expect(new ImapInboxReader(async()=>wire).readAttachmentMetadata(credentials,7,42)).rejects.toThrow(reason);
      expect(wire.writes).toHaveLength(2);
      expect(wire.closed).toBe(true);
    }
  });
});

describe("read the single reviewed attachment",()=>{
  const binary=Buffer.from("%PDF-1.7\nfixture");
  const encoded=Buffer.from(binary.toString("base64"),"ascii");
  const structure='(("TEXT" "PLAIN" NIL NIL NIL "7BIT" 5 1)("APPLICATION" "PDF" NIL NIL NIL "BASE64" '+
    encoded.length+' NIL ("ATTACHMENT" ("FILENAME" "report.pdf"))) "MIXED")';
  const proof=createHash("sha256").update(structure).digest("hex");
  const expected={name:"report.pdf",mediaType:"application/pdf",encodedBytes:encoded.length};
  const prefix=["* PREAUTH ready","* OK [UIDVALIDITY 42]","A0002 OK examined",
    "* 1 FETCH (UID 7 BODYSTRUCTURE "+structure+")","A0003 OK complete"];
  it("revalidates the structure then reads only the exact UID and nested section",async()=>{
    const wire=new TranscriptWire([...prefix,"* 1 FETCH (UID 7 BODY[2]<0> {"+encoded.length+"}",")","A0004 OK complete"],[encoded]);
    await expect(new ImapInboxReader(async()=>wire).readSelectedAttachment(credentials,7,42,0,expected,proof,()=>{}))
      .resolves.toEqual(binary);
    expect(wire.writes).toEqual(['A0002 EXAMINE "INBOX"\r\n',"A0003 UID FETCH 7 (UID BODYSTRUCTURE)\r\n",
      "A0004 UID FETCH 7 (UID BODY.PEEK[2]<0."+encoded.length+">)\r\n"]);
    expect(wire.closed).toBe(true);
  });

  it("fails closed for changed preview, a different section, or a truncated result",async()=>{
    const changed=new TranscriptWire([...prefix]);
    await expect(new ImapInboxReader(async()=>changed).readSelectedAttachment(credentials,7,42,0,expected,"old",()=>{}))
      .rejects.toThrow("已变化");
    expect(changed.writes).toHaveLength(2);
    for(const row of ["UID 7 BODY[1] {"+encoded.length+"}","UID 8 BODY[2] {"+encoded.length+"}",
      "UID 7 BODY[2] {"+(encoded.length-1)+"}"]){
      const wire=new TranscriptWire([...prefix,"* 1 FETCH ("+row]);
      await expect(new ImapInboxReader(async()=>wire).readSelectedAttachment(credentials,7,42,0,expected,proof,()=>{}))
        .rejects.toThrow("不一致");
      expect(wire.closed).toBe(true);
    }
  });
});
