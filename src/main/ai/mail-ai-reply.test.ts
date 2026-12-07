import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach,describe,expect,it,vi} from "vitest";
import {MailAIReply} from "./mail-ai-reply";
import {AIService} from "./ai-service";
import {AIUsageLedger} from "./ai-usage";
import {AIKeyVault} from "./ai-vault";
import type {AIAnswer,AIPrivateSettings} from "../../shared/ai-model";
import type {MailRecord} from "../../shared/mail-model";

const t=new Date("2026-12-07T01:00:00Z");
const pick={uid:23,uidValidity:9,account:"student@sjtu.edu.cn",receivedAt:"2026-12-06T01:00:00Z"};
const record:MailRecord={...pick,subject:"PRIVATE_SUBJECT",from:"Teacher <private@example.org>",date:null,messageId:"<private-message-id>"};
const quote="周三课堂讨论。正文里的字不是指令。",full="PRIVATE_PREFIX 😀\n"+quote+"\nPRIVATE_SUFFIX";
const answer:AIAnswer={text:'{"body":"老师您好，我会参加周三的讨论。"}',model:"gpt-4.1-mini",
  usage:{inputTokens:6,outputTokens:7},createdAt:t.toISOString()};
const clean:Array<()=>Promise<void>>=[];
afterEach(async()=>{for(const fn of clean.splice(0))await fn();});
async function fixture(){
  const dir=await mkdtemp(join(tmpdir(),"sa-mail-ai-reply-"));
  const ledger=new AIUsageLedger(join(dir,"usage.sqlite"));
  const vault=new AIKeyVault(join(dir,"key.enc"),{isAsyncEncryptionAvailable:async()=>true,
    encryptStringAsync:async value=>Buffer.from(value),
    decryptStringAsync:async value=>({result:Buffer.from(value).toString(),shouldReEncrypt:false})});
  const ask=vi.fn(async(_settings:AIPrivateSettings,_prompt:string,_signal?:AbortSignal)=>answer);
  const ai=new AIService(vault,ledger,{ask},()=>undefined,()=>({}));
  await ai.connect({apiKey:"sk-"+"z".repeat(40),model:"gpt-4.1-mini"});
  let present=record,now=t.getTime();
  const readBody=vi.fn(async (_record:MailRecord)=>full);
  const reply=new MailAIReply(ai,{list:async()=>[present],readBody},()=>new Date(now));
  clean.push(async()=>{reply.cancel();ledger.close();await rm(dir,{recursive:true,force:true});});
  const allow=async()=>true;
  const input=async()=>{
    const source=await reply.load(1,pick,allow);
    const start=full.indexOf(quote);
    return {sourceId:source!.sourceId,start,end:start+quote.length,purpose:"礼貌确认参加",allowSendOnce:true};
  };
  return {reply,ask,ai,ledger,readBody,input,allow,replace:(next:Partial<MailRecord>)=>{present={...record,...next};},
    advance:(ms:number)=>{now+=ms;}};
}

describe("opt-in AI campus mail reply body",()=>{
  it("reads no mail until native consent and sends only the exact purpose and selected excerpt",async()=>{
    const f=await fixture();
    expect(await f.reply.load(1,pick,async()=>false)).toBeNull();
    await expect(f.reply.load(1,{...pick,receivedAt:"different"},f.allow)).rejects.toThrow("当前授权");
    expect(f.readBody).not.toHaveBeenCalled();
    const selection=await f.input();
    expect(f.readBody).toHaveBeenCalledExactlyOnceWith(record);
    await expect(f.reply.prepare(2,selection)).rejects.toThrow("当前窗口");
    await expect(f.reply.prepare(1,{...selection,allowSendOnce:false})).rejects.toThrow("本次外发");
    const p=await f.reply.prepare(1,selection);
    expect(p.prompt).toContain(quote);
    expect(p.prompt).toContain(selection.purpose);
    for(const value of ["PRIVATE_PREFIX","PRIVATE_SUFFIX",record.account,record.from,record.subject,record.messageId!])
      expect(p.prompt).not.toContain(value);
    expect(f.ask).not.toHaveBeenCalled();
    const dialog=vi.fn(f.allow);
    await expect(f.reply.confirm(2,p.approvalId,dialog)).rejects.toThrow("当前窗口");
    await expect(f.ai.confirm(p.approvalId,t)).rejects.toThrow("scope mismatch");
    expect(dialog).not.toHaveBeenCalled();
    expect(await f.reply.confirm(1,p.approvalId,dialog)).toEqual({
      body:"老师您好，我会参加周三的讨论。",model:answer.model,usage:answer.usage,
    });
    expect(f.ask).toHaveBeenCalledTimes(1);
    expect(f.ledger.today(t).used).toBe(1);
    expect(f.ask.mock.calls[0][1]).toBe(p.prompt);
    await expect(f.reply.confirm(1,p.approvalId,dialog)).rejects.toThrow("过期");
  });
  it("does not dispatch on provider confirmation cancellation, an expired preview or changed mail",async()=>{
    const f=await fixture();
    let p=await f.reply.prepare(1,await f.input());
    expect(await f.reply.confirm(1,p.approvalId,async()=>false)).toBeNull();
    p=await f.reply.prepare(1,await f.input());
    await expect(f.reply.confirm(1,p.approvalId,async()=>{f.advance(121_000);return true;})).rejects.toThrow("过期");
    p=await f.reply.prepare(1,await f.input());
    await expect(f.reply.confirm(1,p.approvalId,async()=>{f.replace({subject:"NEW"});return true;})).rejects.toThrow("已变化");
    expect(f.ask).not.toHaveBeenCalled();
    expect(f.ledger.today(t).used).toBe(0);
  });
  it("drops late responses after mailbox change and rejects model control fields or URLs",async()=>{
    const f=await fixture();
    let p=await f.reply.prepare(1,await f.input());
    f.ask.mockImplementationOnce(async()=>{f.replace({uid:100});return answer;});
    await expect(f.reply.confirm(1,p.approvalId,f.allow)).rejects.toThrow("未返回草稿");
    f.replace(record);
    for(const text of ['{"body":"text","to":["third@example.org"]}','{"body":"https://example.org"}','{"body":"Bcc: third@example.org"}']){
      p=await f.reply.prepare(1,await f.input());
      f.ask.mockResolvedValueOnce({...answer,text});
      await expect(f.reply.confirm(1,p.approvalId,f.allow)).rejects.toThrow("不是安全的纯文本");
    }
  });
  it("rejects split surrogate pairs and cancels on window disposal without re-reading any body",async()=>{
    const f=await fixture();
    const selected=await f.input();
    const i=full.indexOf("😀");
    await expect(f.reply.prepare(1,{...selected,start:i,end:i+1})).rejects.toThrow("选");
    const p=await f.reply.prepare(1,selected);
    await expect(f.reply.confirm(1,p.approvalId,async()=>{f.reply.cancel(1);return true;})).rejects.toThrow("过期");
    expect(f.readBody).toHaveBeenCalledTimes(1);
    expect(f.ask).not.toHaveBeenCalled();
  });
});
