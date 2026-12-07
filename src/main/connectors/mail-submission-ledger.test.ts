import {createHash} from "node:crypto";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {afterEach,describe,expect,it,vi} from "vitest";
import {createMailMessageId} from "./mail-smtp";
import {MailSubmissionLedger,submissionFingerprint} from "./mail-submission-ledger";
import type {EncryptionProvider} from "./canvas-credentials";

const closers:Array<()=>void>=[];
afterEach(()=>{vi.useRealTimers();for(const close of closers.splice(0).reverse())close();});
const account="first@sjtu.edu.cn",other="second@sjtu.edu.cn";
const fp=submissionFingerprint({to:["a@example.org"],subject:"top secret",body:"A secret SMTP body"},[]);
function fixture(){
  const dir=mkdtempSync(join(tmpdir(),"sa-submissions-")),path=join(dir,"test.sqlite");
  closers.push(()=>rmSync(dir,{recursive:true,force:true}));
  const crypto:EncryptionProvider={isAsyncEncryptionAvailable:async()=>true,
    encryptStringAsync:async input=>Buffer.from(input).reverse(),
    decryptStringAsync:async input=>({result:Buffer.from(input).reverse().toString(),shouldReEncrypt:false})};
  const open=()=>{
    const ledger=new MailSubmissionLedger(path,crypto);
    closers.push(()=>ledger.close());
    return ledger;
  };
  return {path,crypto,open};
}
describe("encrypted local SMTP receipts",()=>{
  it("captures abandoned reservation and cannot reconcile pending, cross-account, or in-flight entries",async()=>{
    vi.useFakeTimers();
    const f=fixture(),a=f.open(),id=createMailMessageId();
    await a.begin(account,fp,id);
    const b=f.open();
    expect(await b.list(other)).toEqual([]);
    expect((await b.list(account))[0]).toMatchObject({messageId:id,status:"pending"});
    await expect(b.reconcile(account,id,"retry_allowed")).rejects.toThrow("等待");
    await expect(b.begin(account,fp,createMailMessageId())).rejects.toThrow("不要重复发送");
    vi.setSystemTime(Date.now()+181_000);
    expect((await b.list(account))[0].status).toBe("uncertain");
    await expect(b.reconcile(other,id,"retry_allowed")).rejects.toThrow("不是待核对");
    await b.reconcile(account,id,"observed_by_user");
    expect((await a.list(account))[0].status).toBe("observed_by_user");
    await expect(a.begin(account,fp,createMailMessageId())).rejects.toThrow("不要重复发送");
  });

  it("optimistic compare-and-swap rejects duplicate reservation across two ledger handles",async()=>{
    const f=fixture(),a=f.open(),b=f.open();
    const result=await Promise.allSettled([a.begin(account,fp,createMailMessageId()),b.begin(account,fp,createMailMessageId())]);
    expect(result.filter(item=>item.status==="fulfilled")).toHaveLength(1);
    expect(result.filter(item=>item.status==="rejected")).toHaveLength(1);
    expect(await a.list(account)).toHaveLength(1);
    const raw=new DatabaseSync(f.path,{readOnly:true});
    try{
      const row=raw.prepare("SELECT sealed FROM submission_receipts").get() as {sealed:Uint8Array};
      const stored=JSON.parse(Buffer.from(row.sealed).reverse().toString())[0];
      expect(Object.keys(stored).sort()).toEqual(["account","attemptedAt","code","fingerprint","messageId","status"]);
      expect(Buffer.from(row.sealed).toString()).not.toContain(account);
      expect(JSON.stringify(stored)).not.toContain("top secret");
    }finally{raw.close();}
  });

  it("preserves old To-only hashes and blocks unchanged envelope retries across group moves",async()=>{
    const {open}=fixture(),a=open();
    const draft={to:["a@example.org","b@example.org"],subject:"Fixture",body:"Unchanged"};
    const oldDigest=createHash("sha256").update(JSON.stringify([draft.to,draft.subject,draft.body,null,[]])).digest("hex");
    expect(submissionFingerprint(draft,[])).toBe(oldDigest);
    const moved=submissionFingerprint({...draft,to:[draft.to[0]],bcc:[draft.to[1]]},[]);
    expect(moved).toBe(oldDigest);
    await a.begin(account,oldDigest,createMailMessageId());
    await expect(a.begin(account,moved,createMailMessageId())).rejects.toThrow("不要重复发送");
    expect(submissionFingerprint({...draft,cc:["new@example.org"]},[])).not.toBe(oldDigest);
  });

  it("fails closed if encryption is unavailable or bytes cannot be decoded",async()=>{
    const f=fixture(),a=f.open(),id=createMailMessageId();
    f.crypto.isAsyncEncryptionAvailable=async()=>false;
    await expect(a.begin(account,fp,id)).rejects.toThrow("系统加密不可用");
    f.crypto.isAsyncEncryptionAvailable=async()=>true;
    await a.begin(account,fp,id);
    f.crypto.decryptStringAsync=async()=>({result:"corrupt",shouldReEncrypt:false});
    await expect(a.begin(other,fp,createMailMessageId())).rejects.toThrow("未覆盖");
  });
});
