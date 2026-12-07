import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CampusMailService } from "./mail-service";
import { CampusMailStore } from "./mail-store";
import { CampusMailVault } from "./mail-vault";
import {MailSubmissionLedger} from "./mail-submission-ledger";
import type { EncryptionProvider } from "./canvas-credentials";
import {mailTriageSource} from "../../shared/mail-triage-note";

const paths:string[]=[];
const ledgers:MailSubmissionLedger[]=[];
afterEach(()=>{for(const ledger of ledgers.splice(0))ledger.close();for(const dir of paths.splice(0))rmSync(dir,{recursive:true,force:true});});
function setup(){
  const dir=mkdtempSync(join(tmpdir(),"ate-mail-coordinator-"));
  paths.push(dir);
  const adapter:EncryptionProvider={
    isAsyncEncryptionAvailable:async()=>true,
    encryptStringAsync:async text=>Buffer.from(text).reverse(),
    decryptStringAsync:async bytes=>({result:Buffer.from(bytes).reverse().toString(),shouldReEncrypt:false}),
  };
  const store=new CampusMailStore(join(dir,"mail.sqlite"));
  const vault=new CampusMailVault(join(dir,"mail.enc"),adapter);
  const imap={readRecent:vi.fn(async()=>({uidValidity:3,messages:[
    {uid:7,uidValidity:3,from:"Teacher",subject:"Homework",date:null,messageId:null},
  ]}))};
  const smtp={send:vi.fn<import("./mail-smtp").SmtpSender["send"]>(async()=>({status:"accepted",code:250}))};
  const submissionPath=join(dir,"submissions.sqlite"),ledger=new MailSubmissionLedger(submissionPath,adapter);
  ledgers.push(ledger);
  const service=new CampusMailService(vault,store,imap,smtp,undefined,null,ledger);
  const credentials={email:"student@sjtu.edu.cn",username:"student",password:"secret"};
  return {dir,store,vault,imap,smtp,service,credentials,adapter,submissionPath};
}

const approve = async () => true;

describe("explicitly saved local mail triage",()=>{
  const triage={summary:"A privately corrected summary",importance:"high",category:"course"} as const;
  it("persists only encrypted summaries on the selected cached message and prevents stale edits",async()=>{
    const {dir,store,vault,imap,smtp,credentials,adapter}=setup();
    const readBody=vi.fn();
    const reader={...imap,readBody};
    const service=new CampusMailService(vault,store,reader,smtp,undefined,null,null,adapter);
    let nextStore:CampusMailStore|undefined;
    try{
      await service.connect(credentials);
      const source=mailTriageSource((await service.list())[0]);
      expect(await service.readTriage(source)).toBeNull();
      await expect(service.writeTriage({source,revision:null,triage,body:"Original body"})).rejects.toThrow("无效");
      await expect(service.writeTriage({source:{...source,from:"changed"},revision:null,triage})).rejects.toThrow("已变化");
      const saved=(await service.writeTriage({source,revision:null,triage}))!;
      await expect(service.writeTriage({source,revision:null,triage})).rejects.toThrow("已经修改");
      service.setInboxAI({account:source.account,enabled:false});
      expect(await service.readTriage(source)).toEqual(saved);
      await service.sync();
      expect(await service.readTriage(source)).toEqual(saved);
      expect((await service.list())[0]).not.toHaveProperty("triage");
      store.close();
      expect(readFileSync(join(dir,"mail.sqlite")).includes(Buffer.from(triage.summary))).toBe(false);
      nextStore=new CampusMailStore(join(dir,"mail.sqlite"));
      const reopened=new CampusMailService(vault,nextStore,reader,smtp,undefined,null,null,adapter);
      await reopened.initialize();
      expect(await reopened.readTriage(source)).toEqual(saved);
      await expect(reopened.readTriage({...source,account:"other@sjtu.edu.cn"})).rejects.toThrow("切换");
      await reopened.writeTriage({source,revision:saved.revision,triage:null});
      expect(await reopened.readTriage(source)).toBeNull();
      expect(imap.readRecent).toHaveBeenCalledTimes(2);
      expect(readBody).not.toHaveBeenCalled();
      expect(smtp.send).not.toHaveBeenCalled();
    }finally{if(nextStore)nextStore.close();else try{store.close();}catch{/* already closed */}}
  });

  it("does not persist without OS encryption or after the selected header changes during encryption",async()=>{
    const {store,vault,imap,smtp,credentials,adapter}=setup();
    try{
      const noCrypto=new CampusMailService(vault,store,imap,smtp);
      await noCrypto.connect(credentials);
      const source=mailTriageSource((await noCrypto.list())[0]);
      await expect(noCrypto.writeTriage({source,revision:null,triage})).rejects.toThrow("系统加密不可用");
      const inFlight=new CampusMailService(vault,store,imap,smtp,undefined,null,null,{
        ...adapter,encryptStringAsync:async text=>{
          store.merge(source.account,source.uidValidity,[{...source,subject:"Different header"}]);
          return adapter.encryptStringAsync(text);
        },
      });
      await inFlight.initialize();
      await expect(inFlight.writeTriage({source,revision:null,triage})).rejects.toThrow("已变化");
      expect(await inFlight.readTriage(mailTriageSource((await inFlight.list())[0]))).toBeNull();
    }finally{store.close();}
  });

  it("drops notes after contradictory cache metadata, UIDVALIDITY rotation or disconnect",async()=>{
    const {store,vault,imap,smtp,credentials,adapter}=setup();
    const service=new CampusMailService(vault,store,imap,smtp,undefined,null,null,adapter);
    try{
      await service.connect(credentials);
      const source=mailTriageSource((await service.list())[0]);
      await service.writeTriage({source,revision:null,triage});
      store.merge(source.account,source.uidValidity,[{...source,messageId:"changed"}]);
      const changed=mailTriageSource((await service.list())[0]);
      expect(await service.readTriage(changed)).toBeNull();
      await service.writeTriage({source:changed,revision:null,triage});
      store.merge(source.account,source.uidValidity+1,[{...source,uidValidity:source.uidValidity+1}]);
      const replacement=mailTriageSource((await service.list())[0]);
      expect(await service.readTriage(replacement)).toBeNull();
      await expect(service.readTriage(changed)).rejects.toThrow("已变化");
      await service.writeTriage({source:replacement,revision:null,triage});
      await service.disconnect();
      await expect(service.readTriage(replacement)).rejects.toThrow("断开");
      await service.connect(credentials);
      expect(await service.readTriage(mailTriageSource((await service.list())[0]))).toBeNull();
    }finally{store.close();}
  });
});

describe("mail read-sync versus explicit SMTP consent",()=>{
  it("connects, stores headers, syncs idempotently, never sends during polling",async()=>{
    const {store,service,smtp,imap,credentials}=setup();
    const first=await service.connect(credentials);
    expect(first).toMatchObject({connected:true,messageCount:1});
    await service.sync();
    await service.sync();
    expect(imap.readRecent).toHaveBeenCalledTimes(3);
    expect(store.list(credentials.email)).toHaveLength(1);
    expect(smtp.send).not.toHaveBeenCalled();
    store.close();
  });

  it("requires a preview and one-time manual confirmation before any mail is sent",async()=>{
    const {store,service,smtp,credentials}=setup();
    await service.connect(credentials);
    const draft={to:["student2@sjtu.edu.cn"],subject:"Project",body:"Please read"};
    const preview=await service.prepareSend(draft);
    expect(preview).toMatchObject({...draft,from:credentials.email});
    expect(smtp.send).not.toHaveBeenCalled();
    expect(await service.confirmSend(preview.confirmationId, 0, approve)).toMatchObject({kind:"result",entry:{status:"accepted",code:250},recorded:true});
    expect(smtp.send).toHaveBeenCalledTimes(1);
    await expect(service.confirmSend(preview.confirmationId, 0, approve)).rejects.toThrow("expired");
    expect(smtp.send).toHaveBeenCalledTimes(1);
    store.close();
  });

  it("invalidates stale confirmations when a new draft is reviewed",async()=>{
    const {store,service,credentials,smtp}=setup();
    await service.connect(credentials);
    const old=await service.prepareSend({to:["first@example.com"],subject:"A",body:"1"});
    const next=await service.prepareSend({to:["second@example.com"],subject:"B",body:"2"});
    await expect(service.confirmSend(old.confirmationId, 0, approve)).rejects.toThrow("expired");
    await expect(service.confirmSend(next.confirmationId, 0, approve)).rejects.toThrow("expired");
    expect(smtp.send).not.toHaveBeenCalled();
    store.close();
  });

  it("disconnect deletes cached headers and encrypted credentials",async()=>{
    const {store,vault,service,credentials}=setup();
    await service.connect(credentials);
    const preview=await service.prepareSend({to:["x@example.com"],subject:"Hi",body:"Body"});
    await service.disconnect();
    expect(await vault.load()).toBeNull();
    expect(store.list(credentials.email)).toHaveLength(0);
    await expect(service.confirmSend(preview.confirmationId, 0, approve)).rejects.toThrow("expired");
    store.close();
  });

  it("prepares reply-all and forward as separate authorized reads without sending",async()=>{
    const {store,vault,imap,smtp,credentials}=setup();
    try {
      const envelope={uid:7,uidValidity:3,from:"Teacher",subject:"Homework",date:null,messageId:null};
      const readReplyHeaders=vi.fn(async()=>({envelope,headers:{from:"teacher@example.org",cc:"peer@example.org"}}));
      const readBody=vi.fn(async()=>({envelope,body:"Synthetic original body"}));
      const service=new CampusMailService(vault,store,{readRecent:imap.readRecent,readReplyHeaders,readBody},smtp);
      await service.connect(credentials);
      const [source]=await service.list();
      await expect(service.deriveDraft("reply-all",{...source,receivedAt:"older"})).rejects.toThrow("changed");
      expect(readReplyHeaders).not.toHaveBeenCalled();
      expect(await service.deriveDraft("reply-all",source)).toMatchObject({
        to:["teacher@example.org"],cc:["peer@example.org"],body:"",
      });
      expect(readBody).not.toHaveBeenCalled();
      expect(await service.deriveDraft("forward",source)).toMatchObject({
        to:[],body:expect.stringContaining("> Synthetic original body"),
      });
      expect(smtp.send).not.toHaveBeenCalled();
    } finally {store.close();}
  });

  it("reads text for one approved cached UID only and never persists body",async()=>{
    const {store,vault,imap,smtp,credentials}=setup();
    const readBody=vi.fn(async(_creds:typeof credentials,uid:number,validity:number)=>({
      envelope:{uid,uidValidity:validity,from:"Teacher",
        subject:"Homework",date:null,messageId:null},
      body:"Report due 2026-12-13",
    }));
    const service=new CampusMailService(vault,store,{readRecent:imap.readRecent,readBody},smtp);
    await service.connect(credentials);
    const record=store.list(credentials.email)[0];
    expect(readBody).not.toHaveBeenCalled();
    const text=await service.readApprovedBody(record);
    expect(text).toContain("Report due 2026-12-13");
    expect(readBody).toHaveBeenCalledWith(
      expect.objectContaining({email:credentials.email}),7,3,
    );
    expect(store.list(credentials.email)[0]).not.toHaveProperty("body");
    await service.sync();
    expect(readBody).toHaveBeenCalledTimes(1);
    await expect(service.readApprovedBody({...record,uid:99})).rejects.toThrow("changed");
    store.close();
  });
  it("rejects in-flight body content after mailbox authorization is revoked",async()=>{
    const {store,vault,imap,smtp,credentials}=setup();
    let done:(value:{envelope:{uid:number;uidValidity:number;from:string;subject:string;
      date:null;messageId:null};body:string})=>void=()=>{};
    const readBody=vi.fn(()=>new Promise<{
      envelope:{uid:number;uidValidity:number;from:string;subject:string;
        date:null;messageId:null};body:string;
    }>(resolve=>{done=resolve;}));
    const service=new CampusMailService(vault,store,{readRecent:imap.readRecent,readBody},smtp);
    await service.connect(credentials);
    const original=store.list(credentials.email)[0];
    const reading=service.readApprovedBody(original);
    // Wait until the mocked network reader is entered.
    for(let attempt=0;!readBody.mock.calls.length&&attempt<100;attempt++)
      await new Promise(resolve=>setTimeout(resolve,2));
    expect(readBody).toHaveBeenCalledTimes(1);
    await service.disconnect();
    done({envelope:{uid:7,uidValidity:3,from:"Teacher",
      subject:"Homework",date:null,messageId:null},body:"secret"});
    await expect(reading).rejects.toThrow("authorization changed");
    expect(store.list(credentials.email)).toHaveLength(0);
    store.close();
  });

  it("failed IMAP login never saves a password",async()=>{
    const {store,vault,credentials}=setup();
    const service=new CampusMailService(vault,store,{
      readRecent:async()=>{throw Error("login failed: secret");},
    },{send:async()=>({status:"accepted",code:250})});
    await expect(service.connect(credentials)).rejects.toThrow();
    expect(await vault.load()).toBeNull();
    store.close();
  });

  it("keeps cached mail if a scheduled sync fails",async()=>{
    const {store,vault,credentials,service,imap}=setup();
    await service.connect(credentials);
    imap.readRecent.mockRejectedValueOnce(Error("raw server secret"));
    const status=await service.sync();
    expect(status.lastError).toContain("邮箱同步失败");
    expect(status.lastError).not.toContain("raw server secret");
    expect(store.list(credentials.email)).toHaveLength(1);
    expect(await vault.load()).not.toBeNull();
    store.close();
  });
});


describe("outgoing local attachments and single-send review",()=>{
  const draft={to:["recipient@example.org"],subject:"课程材料",body:"请查收"};
  const owner=12;

  it("binds exact picker selection to the owner and complete preview before transmitting bytes",async()=>{
    const {dir,store,service,smtp,credentials}=setup();
    try {
      await service.connect(credentials);
      const file=join(dir,"读书笔记.txt");
      const content=Buffer.from("synthetic data");
      writeFileSync(file,content);
      const picked=await service.pickAttachment(owner,async()=>file);
      expect(picked).toEqual([{id:expect.any(String),name:"读书笔记.txt",bytes:content.length}]);
      await expect(service.prepareSend({...draft,attachmentIds:[picked[0].id]},owner+1)).rejects.toThrow("选择已变化");
      await expect(service.prepareSend({...draft,attachmentIds:[],path:file},owner)).rejects.toThrow("Unexpected");
      await expect(service.prepareSend(draft,owner)).rejects.toThrow("选择已变化");
      const preview=await service.prepareSend({...draft,attachmentIds:[picked[0].id]},owner);
      expect(preview).toMatchObject({...draft,from:credentials.email,attachments:picked});
      expect(JSON.stringify(preview)).not.toContain(dir);
      await expect(service.confirmSend(preview.confirmationId,owner+1,approve)).rejects.toThrow("expired");
      const dialog=vi.fn(async review=>{
        expect(review).toEqual(preview);
        expect(smtp.send).not.toHaveBeenCalled();
        return true;
      });
      expect(await service.confirmSend(preview.confirmationId,owner,dialog)).toMatchObject({kind:"result",entry:{status:"accepted",code:250},recorded:true});
      expect(smtp.send).toHaveBeenCalledExactlyOnceWith(credentials,draft,[{name:"读书笔记.txt",content}],expect.stringMatching(/@study-anchor\.local>$/),expect.any(Function));
      await expect(service.confirmSend(preview.confirmationId,owner,approve)).rejects.toThrow("expired");
      expect((await service.prepareSend(draft,owner)).attachments).toEqual([]);
    } finally {store.close();}
  });

  it("rejects unsupported, empty, unsafe and over-limit picker entries atomically",async()=>{
    const {dir,store,service,credentials}=setup();
    try{
      await service.connect(credentials);
      for(const [name,data] of [["test.exe","MZ"],["empty.pdf",""]] as const){
        const file=join(dir,name);writeFileSync(file,data);
        await expect(service.pickAttachment(owner,async()=>file)).rejects.toThrow("普通文档");
      }
      const oversize=join(dir,"large.pdf");writeFileSync(oversize,Buffer.alloc(5*1024*1024+1));
      await expect(service.pickAttachment(owner,async()=>oversize)).rejects.toThrow("5 MiB");
      const files=Array.from({length:3},(_,i)=>join(dir,`part${i}.pdf`));
      for(const file of files)writeFileSync(file,Buffer.alloc(4*1024*1024));
      await service.pickAttachment(owner,async()=>files[0]);
      const kept=await service.pickAttachment(owner,async()=>files[1]);
      await expect(service.pickAttachment(owner,async()=>files[2])).rejects.toThrow("合计不能超过");
      expect(await service.pickAttachment(owner,async()=>null)).toEqual(kept);
      service.cancelCompose(owner);
      for(let i=0;i<5;i++){
        const part=join(dir,`short${i}.txt`);writeFileSync(part,String(i));
        await service.pickAttachment(owner,async()=>part);
      }
      const picker=vi.fn(async()=>null);
      await expect(service.pickAttachment(owner,picker)).rejects.toThrow("最多附上");
      expect(picker).not.toHaveBeenCalled();
    }finally{store.close();}
  });

  it("rejects changed bytes even with equal file size, and cancels a send on remove or reauthorization",async()=>{
    const {dir,store,service,smtp,credentials}=setup();
    try{
      await service.connect(credentials);
      const file=join(dir,"notes.txt");writeFileSync(file,"before");
      let picked=await service.pickAttachment(owner,async()=>file);
      let p=await service.prepareSend({...draft,attachmentIds:picked.map(f=>f.id)},owner);
      await expect(service.confirmSend(p.confirmationId,owner,async()=>{
        writeFileSync(file,"AFTER!");
        return true;
      })).rejects.toThrow("附件已更改");
      service.removeAttachment(owner,picked[0].id);
      picked=await service.pickAttachment(owner,async()=>file);
      p=await service.prepareSend({...draft,attachmentIds:picked.map(f=>f.id)},owner);
      await expect(service.confirmSend(p.confirmationId,owner,async()=>{
        service.removeAttachment(owner,picked[0].id);
        return true;
      })).rejects.toThrow("已变化");
      p=await service.prepareSend(draft,owner);
      await expect(service.confirmSend(p.confirmationId,owner,async()=>{
        await service.connect(credentials);
        return true;
      })).rejects.toThrow("已变化");
      expect(smtp.send).not.toHaveBeenCalled();
    }finally{store.close();}
  });

  it("keeps the selection on cancel or an uncertain SMTP error without enabling token reuse",async()=>{
    const {dir,store,service,smtp,credentials}=setup();
    try{
      await service.connect(credentials);
      const file=join(dir,"paper.md");writeFileSync(file,"safe");
      const picked=await service.pickAttachment(owner,async()=>file);
      const input={...draft,attachmentIds:[picked[0].id]};
      const first=await service.prepareSend(input,owner);
      expect(await service.confirmSend(first.confirmationId,owner,async()=>false)).toEqual({kind:"canceled"});
      await expect(service.confirmSend(first.confirmationId,owner,approve)).rejects.toThrow("expired");
      expect(smtp.send).not.toHaveBeenCalled();
      const next=await service.prepareSend(input,owner);
      smtp.send.mockResolvedValueOnce({status:"uncertain",code:null});
      await expect(service.confirmSend(next.confirmationId,owner,approve)).resolves.toMatchObject({kind:"result",entry:{status:"uncertain"}});
      await expect(service.confirmSend(next.confirmationId,owner,approve)).rejects.toThrow("expired");
      expect(smtp.send).toHaveBeenCalledTimes(1);
      expect((await service.prepareSend(input,owner)).attachments).toEqual(picked);
      service.cancelCompose(owner);
      await expect(service.prepareSend(input,owner)).rejects.toThrow("选择已变化");
    }finally{store.close();}
  });
});


describe("MAIL-08 restart-safe SMTP recovery",()=>{
  const d={to:["z@example.org","a@example.org"],subject:"Fixture",body:"test"};
  it("checks same normalized mail after reopening, and requires separate human reconciliation before a new confirmation",async()=>{
    const f=setup();
    try{
      await f.service.connect(f.credentials);
      const p=await f.service.prepareSend(d,5);
      f.smtp.send.mockResolvedValueOnce({status:"uncertain",code:null});
      const response=await f.service.confirmSend(p.confirmationId,5,approve);
      if(response.kind!=="result")throw Error("expected receipt");
      const original=response.entry.messageId;
      expect(f.smtp.send.mock.calls[0][3]).toBe(original);
      const reopened=new MailSubmissionLedger(f.submissionPath,f.adapter);ledgers.push(reopened);
      const next=new CampusMailService(f.vault,f.store,f.imap,f.smtp,undefined,null,reopened);
      await next.initialize();
      const p2=await next.prepareSend({...d,to:[...d.to].reverse()},5);
      await expect(next.confirmSend(p2.confirmationId,5,approve)).rejects.toThrow("不要重复发送");
      expect(f.smtp.send).toHaveBeenCalledTimes(1);
      expect(await next.reconcileSubmission(original,"retry_allowed",async()=>false)).toBe(false);
      expect(await next.reconcileSubmission(original,"retry_allowed",approve)).toBe(true);
      expect(f.smtp.send).toHaveBeenCalledTimes(1);
      const p3=await next.prepareSend(d,5);
      const later=await next.confirmSend(p3.confirmationId,5,approve);
      expect(later).toMatchObject({kind:"result",entry:{status:"accepted"}});
      expect(f.smtp.send.mock.calls[1][3]).not.toBe(original);
    }finally{f.store.close();}
  });
  it("binds all recipient groups to the once-only review and resists mutated preview objects",async()=>{
    const f=setup();
    try{
      await f.service.connect(f.credentials);
      const intent={...d,cc:["copy@example.org"],bcc:["blind@example.org"]};
      const preview=await f.service.prepareSend(intent,3);
      expect(preview).toMatchObject(intent);
      preview.bcc![0]="forged@example.org";
      await f.service.confirmSend(preview.confirmationId,3,async snapshot=>{
        expect(snapshot.bcc).toEqual(intent.bcc);
        snapshot.cc!.push("also-forged@example.org");
        return true;
      });
      expect(f.smtp.send.mock.calls[0][1]).toEqual(intent);
    }finally{f.store.close();}
  });

  it("never tries SMTP when durable system-encrypted recording is unavailable",async()=>{
    const f=setup();
    try{
      const service=new CampusMailService(f.vault,f.store,f.imap,f.smtp);
      await service.connect(f.credentials);
      const p=await service.prepareSend(d,1);
      await expect(service.confirmSend(p.confirmationId,1,approve)).rejects.toThrow("加密发送记录不可用");
      expect(f.smtp.send).not.toHaveBeenCalled();
    }finally{f.store.close();}
  });
});

describe("on-demand folder privacy", () => {
  it("issues opaque choices and never merges non-inbox headers into the inbox or sends mail", async () => {
    const { store, vault, smtp, credentials, imap } = setup();
    try {
      const remote = vi.fn(async (_credentials: typeof credentials, folder?: string) => {
        if (!folder) return imap.readRecent();
        return { uidValidity: 3, messages: [{ uid: 7, uidValidity: 3, from: "Peer",
          subject: "Private folder metadata", date: null, messageId: "<not-exported@example.edu>" }] };
      });
      const service = new CampusMailService(vault, store, {
        readRecent: remote, listFolders: async () => [{ wireName: "Archive/Exact spelling", label: "Archive" }],
      }, smtp);
      await service.connect(credentials);
      await expect(service.previewFolder("Archive/Exact spelling")).rejects.toThrow("无效");
      const choices = await service.discoverFolders();
      expect(choices).toEqual([{ id: expect.any(String), label: "Archive" }]);
      expect(choices[0].id).not.toContain("Archive");
      await expect(service.previewFolder(choices[0].id)).resolves.toEqual([
        { from: "Peer", subject: "Private folder metadata", date: null },
      ]);
      expect(remote).toHaveBeenLastCalledWith(credentials, "Archive/Exact spelling");
      expect((await service.list()).map(row => row.subject)).toEqual(["Homework"]);
      expect(smtp.send).not.toHaveBeenCalled();
      service.cancel();
      await expect(service.previewFolder(choices[0].id)).rejects.toThrow("无法读取");
      expect(remote).toHaveBeenCalledTimes(2);
    } finally { store.close(); }
  });
});

describe("device-local inbox AI policy",()=>{
  it("blocks both AI entry points without interfering with inbox sync or manual reading",async()=>{
    const {store,vault,imap,smtp,credentials}=setup();
    const readBody=vi.fn(async()=>({envelope:{uid:7,uidValidity:3,from:"Teacher",
      subject:"Homework",date:null,messageId:null},body:"Private inbox body"}));
    const service=new CampusMailService(vault,store,{...imap,readBody},smtp);
    try {
      expect(service.inboxAIStatus()).toBeNull();
      await service.connect(credentials);
      const [record]=await service.listAIInbox();
      expect(()=>service.setInboxAI({account:"other@sjtu.edu.cn",enabled:false})).toThrow("无效");
      expect(()=>service.setInboxAI({account:credentials.email,enabled:"false"})).toThrow("无效");
      expect(()=>service.setInboxAI({account:credentials.email,enabled:false,folder:"Archive"})).toThrow("无效");
      expect(service.setInboxAI({account:credentials.email,enabled:false})).toMatchObject({enabled:false});
      await expect(service.listAIInbox()).rejects.toThrow("不允许");
      await expect(service.readAIInboxBody(record)).rejects.toThrow("不允许");
      expect(readBody).not.toHaveBeenCalled();
      await service.sync();
      await expect(service.list()).resolves.toEqual([record]);
      await expect(service.readApprovedBody(record)).resolves.toBe("Private inbox body");
      expect(smtp.send).not.toHaveBeenCalled();
      await service.disconnect();
      await service.connect({...credentials,email:"other@sjtu.edu.cn"});
      expect(service.inboxAIStatus()).toEqual({account:"other@sjtu.edu.cn",enabled:true});
      await service.disconnect();
      await service.connect(credentials);
      expect(service.inboxAIStatus()).toEqual({account:credentials.email,enabled:false});
    } finally {store.close();}
  });

  it("discards an AI body read if the setting changes during the request",async()=>{
    const {store,vault,imap,smtp,credentials}=setup();
    const envelope={uid:7,uidValidity:3,from:"Teacher",subject:"Homework",date:null,messageId:null};
    let finish!: (r:{envelope:typeof envelope;body:string})=>void;
    let started!: ()=>void;
    const entered=new Promise<void>(resolve=>{started=resolve;});
    const readBody=()=>new Promise<{envelope:typeof envelope;body:string}>(resolve=>{
      finish=resolve;started();
    });
    const service=new CampusMailService(vault,store,{...imap,readBody},smtp);
    try {
      await service.connect(credentials);
      const [record]=await service.listAIInbox();
      const pending=service.readAIInboxBody(record);
      await entered;
      service.setInboxAI({account:credentials.email,enabled:false});
      service.setInboxAI({account:credentials.email,enabled:true});
      finish({envelope,body:"Discard this old result"});
      await expect(pending).rejects.toThrow("范围已变化");
    } finally {store.close();}
  });
});

describe("per-message attachment metadata authorization",()=>{
  it("checks original and account before approval, and performs no read if declined",async()=>{
    const f=setup();
    try {
      const metadata=[{name:"handout.pdf",mediaType:"application/pdf",encodedBytes:1000}];
      const read=vi.fn(async()=>metadata);
      const service=new CampusMailService(f.vault,f.store,{...f.imap,readAttachmentMetadata:read},f.smtp);
      await service.connect(f.credentials);
      const [record]=await service.list();
      const consent=vi.fn(async()=>false);
      await expect(service.previewIncomingAttachments({...record,account:"other@sjtu.edu.cn"},consent)).rejects.toThrow();
      await expect(service.previewIncomingAttachments({...record,subject:"Forged"},consent)).rejects.toThrow();
      expect(consent).not.toHaveBeenCalled();
      await expect(service.previewIncomingAttachments(record,consent)).resolves.toBeNull();
      expect(read).not.toHaveBeenCalled();
      consent.mockResolvedValueOnce(true);
      await expect(service.previewIncomingAttachments(record,consent)).resolves.toEqual(metadata);
      expect(consent).toHaveBeenLastCalledWith("Homework");
      expect(read).toHaveBeenCalledExactlyOnceWith(f.credentials,7,3);
      expect(f.smtp.send).not.toHaveBeenCalled();
      expect(f.store.list(f.credentials.email)[0]).toEqual(record);
    } finally { f.store.close(); }
  });

  it("rejects a stale inbox after either approval or the read and releases the in-flight guard",async()=>{
    const f=setup();
    try {
      const read=vi.fn(async()=>[]);
      const service=new CampusMailService(f.vault,f.store,{...f.imap,readAttachmentMetadata:read},f.smtp);
      await service.connect(f.credentials);
      const [record]=await service.list();
      await expect(service.previewIncomingAttachments(record,async()=>{
        await expect(service.previewIncomingAttachments(record,approve)).rejects.toThrow("正在处理");
        f.store.merge(f.credentials.email,4,[]);
        return true;
      })).rejects.toThrow("已变化");
      expect(read).not.toHaveBeenCalled();
      await service.sync();
      const [current]=await service.list();
      read.mockImplementationOnce(async()=>{await service.disconnect();return [];});
      await expect(service.previewIncomingAttachments(current,approve)).rejects.toThrow("已变化");
      expect(read).toHaveBeenCalledTimes(1);
    } finally { f.store.close(); }
  });
});

describe("native one-time save approval for incoming attachments",()=>{
  it("binds choices to the owning window, consumes a canceled choice and saves without exposing payloads",async()=>{
    const f=setup();
    try {
      const meta={name:"handout.pdf",mediaType:"application/pdf",encodedBytes:12,saveProof:"fixture"};
      const read=vi.fn(async()=>Buffer.from("%PDF-fixture"));
      const service=new CampusMailService(f.vault,f.store,{...f.imap,readAttachmentMetadata:async()=>[meta],
        readSelectedAttachment:read},f.smtp);
      await service.connect(f.credentials);
      const [record]=await service.list();
      const preview=await service.previewIncomingAttachments(record,approve,1);
      const id=preview?.[0].saveId;
      expect(id).toBeTruthy();
      expect(preview?.[0]).not.toHaveProperty("saveProof");
      const choose=vi.fn(async()=>null);
      await expect(service.saveReviewedIncomingAttachment(id,2,choose,()=>true)).rejects.toThrow("无效");
      expect(choose).not.toHaveBeenCalled();
      await expect(service.saveReviewedIncomingAttachment(id,1,choose,()=>true)).resolves.toBe(false);
      expect(read).not.toHaveBeenCalled();
      await expect(service.saveReviewedIncomingAttachment(id,1,choose,()=>true)).rejects.toThrow("无效");
      const again=await service.previewIncomingAttachments(record,approve,1);
      await expect(service.saveReviewedIncomingAttachment(again?.[0].saveId,1,async()=>join(f.dir,"handout.pdf"),()=>true))
        .resolves.toBe(true);
      expect(read).toHaveBeenCalledExactlyOnceWith(f.credentials,7,3,0,{
        name:meta.name,mediaType:meta.mediaType,encodedBytes:meta.encodedBytes,
      },"fixture",expect.any(Function));
      expect(f.smtp.send).not.toHaveBeenCalled();
    } finally { f.store.close(); }
  });
});
