import { describe, expect, it } from "vitest";
import { SmtpSender, formatSmtpMessage, createMailMessageId } from "./mail-smtp";
import { parseMailDraft } from "../../shared/mail-model";
import type { MailWire } from "./mail-wire";

class SmtpTranscript implements MailWire {
  writes:string[]=[];
  closed=false;
  constructor(private readonly replies:string[]){}
  async readLine(){const v=this.replies.shift();if(!v)throw Error("SMTP transcript EOF");return v;}
  async readBytes(_n:number):Promise<Buffer>{throw Error("SMTP should not read literals");}
  async write(value:string|Buffer){this.writes.push(value.toString());}
  close(){this.closed=true;}
}
const auth={email:"student@sjtu.edu.cn",username:"student",password:"private-pass"};

describe("SMTP explicit single-message transport",()=>{
  it("uses verified TLS session, AUTH PLAIN and sends one bounded plain-text MIME message",async()=>{
    const wire=new SmtpTranscript([
      "220 mail.sjtu.edu.cn ESMTP","250-hello","250 AUTH PLAIN LOGIN",
      "235 authenticated","250 sender ok","250 recipient ok",
      "354 start mail input","250 queued","221 goodbye",
    ]);
    const sender=new SmtpSender(async(host,port)=>{
      expect(host).toBe("mail.sjtu.edu.cn");
      expect(port).toBe(465);
      return wire;
    });
    await sender.send(auth,parseMailDraft({to:["dest@sjtu.edu.cn"],subject:"课程安排",body:"你好！\n请查收"}));
    const transcript=wire.writes.join("");
    expect(transcript).toContain("AUTH PLAIN ");
    expect(transcript).toContain("RCPT TO:<dest@sjtu.edu.cn>");
    expect(transcript).toContain("Content-Transfer-Encoding: base64");
    expect(transcript).toContain("\r\n.\r\n");
    expect(transcript).not.toContain("private-pass");
    expect(wire.closed).toBe(true);
  });

  it("does not continue to DATA if authentication is refused",async()=>{
    const wire=new SmtpTranscript([
      "220 ready","250-hello","250 AUTH PLAIN","535 bad credentials",
    ]);
    await expect(new SmtpSender(async()=>wire).send(auth,{
      to:["one@example.org"],subject:"Hi",body:"Test",
    })).resolves.toEqual({status:"rejected",code:535});
    expect(wire.writes.join("")).not.toContain("DATA");
  });

  it("marks delivery as uncertain after DATA if acknowledgement is lost",async()=>{
    const wire=new SmtpTranscript([
      "220 ready","250-hello","250 AUTH PLAIN","235 ok",
      "250 sender","250 recipient","354 enter data",
    ]);
    await expect(new SmtpSender(async()=>wire).send(auth,{
      to:["one@example.org"],subject:"Hi",body:"Test",
    })).resolves.toEqual({status:"uncertain",code:null});
  });

  it("sends one multipart DATA frame with exact binary bytes and a recoverable Unicode filename",async()=>{
    const wire=new SmtpTranscript([
      "220 ready","250-hello","250 AUTH PLAIN","235 ok",
      "250 sender","250 recipient","354 enter data","250 queued","221 goodbye",
    ]);
    const body=".\r\n纯文本";
    const name="一份很长的课程作业('第四周')☀.pdf";
    const content=Buffer.concat([Buffer.from([0x00,0xff,0x12]),Buffer.alloc(200,0x9c)]);
    await new SmtpSender(async()=>wire).send(auth,{to:["one@example.org"],subject:"主题",body},[{name,content}]);
    const data=wire.writes.find(line=>line.startsWith("Date:"))!;
    const boundary=/boundary="([^"]+)"/.exec(data)![1];
    const [header,text,attachment,ending]=data.split(`--${boundary}`);
    expect(header).toContain("multipart/mixed");
    expect(ending).toBe("--\r\n.\r\n");
    const [fileHeaders,encoded]=attachment.split("\r\n\r\n");
    expect(fileHeaders).toContain("Content-Disposition: attachment");
    expect(fileHeaders).not.toContain(name);
    const continued=[...fileHeaders.matchAll(/filename\*(\d+)\*=([^;\r\n]+)/g)];
    expect(continued.length).toBeGreaterThan(1);
    expect(decodeURIComponent(continued.map(segment=>segment[2]).join("").replace(/^UTF-8''/,""))).toBe(name);
    expect(Buffer.from(encoded,"base64")).toEqual(content);
    expect(Buffer.from(text.split("\r\n\r\n")[1],"base64").toString()).toBe(body);
    expect(data.match(/\r\n\.\r\n/g)).toHaveLength(1);
  });

  it("validates filenames and message headers before connecting the SMTP transport",async()=>{
    const sender=new SmtpSender(async()=>{throw new Error("must not connect");});
    const draft={to:["one@example.org"],subject:"Hi",body:"Test"};
    for (const name of ["other\r\nBcc: copy@example.org.txt","C:\\home\\secret.txt","隐藏\u202E.txt","test.exe"]){
      await expect(sender.send(auth,draft,[{name,content:Buffer.from("data")}])).rejects.not.toThrow("must not connect");
    }
    await expect(sender.send({...auth,email:"missing\r\n"},draft)).rejects.toThrow("Invalid email address");
  });

  it("uses the recorded Message-ID and classifies its final response; no retries",async()=>{
    const id=createMailMessageId();
    for(const [reply,status,code] of [["250 accepted","accepted",250],["451 rejected","rejected",451],
      ["554 rejected","rejected",554],["421 closing","uncertain",null],["damaged response","uncertain",null]] as const){
      const wire=new SmtpTranscript(["220 ready","250-hello","250 AUTH PLAIN","235 ok",
        "250 sender","250 recipient","354 data",reply]);
      const res=await new SmtpSender(async()=>wire).send(auth,{
        to:["one@example.org"],subject:"Test",body:"Test",
      },[],id);
      expect(res).toEqual({status,code});
      const output=wire.writes.join("");
      expect(output).toContain(`Message-ID: ${id}\r\n`);
      expect(output.match(/\r\n\.\r\n/g)).toHaveLength(1);
    }
  });

  it("cancels before writing message content if the final approval is no longer valid",async()=>{
    const wire=new SmtpTranscript(["220 ready","250-hello","250 AUTH PLAIN","235 ok",
      "250 sender","250 recipient","354 data"]);
    const result=await new SmtpSender(async()=>wire).send(auth,{to:["one@example.org"],subject:"Hi",body:"Test"},[],
      createMailMessageId(),()=>{throw new Error("revoked");});
    expect(result).toEqual({status:"not_submitted",code:null});
    expect(wire.writes.join("")).not.toContain("Message-ID");
  });

  it("transmits a blind address only in the SMTP envelope, not MIME or attachments",async()=>{
    const wire=new SmtpTranscript(["220 ready","250-hello","250 AUTH PLAIN","235 ok",
      "250 sender","250 to","250 cc","250 bcc","354 data","250 queued"]);
    const from=auth.email,to="recipient@example.org",cc="visible@example.org",bcc="private@example.org";
    const sender=new SmtpSender(async()=>wire);
    expect(await sender.send(auth,{to:[to],cc:[cc],bcc:[bcc],subject:"Hi",body:"Test"},
      [{name:"fixture.txt",content:Buffer.from("fixture")}])).toEqual({status:"accepted",code:250});
    expect(wire.writes.filter(x=>x.startsWith("RCPT TO"))).toEqual([to,cc,bcc].map(email=>`RCPT TO:<${email}>\r\n`));
    const mime=wire.writes.find(x=>x.startsWith("Date:"))!;
    expect(mime).toContain(`From: <${from}>`);
    expect(mime).toContain(`To: <${to}>`);
    expect(mime).toContain(`Cc: <${cc}>`);
    expect(mime).not.toContain(bcc);
    expect(mime).not.toMatch(/^Bcc:/im);
  });

  it("does not include raw Chinese subject or body in MIME headers",()=>{
    const formatted=formatSmtpMessage("student@sjtu.edu.cn",{
      to:["t@example.org"],subject:"中文",body:"中文正文",
    });
    expect(formatted).toContain("Subject: =?UTF-8?B?");
    expect(formatted).not.toContain("中文正文");
  });
});
