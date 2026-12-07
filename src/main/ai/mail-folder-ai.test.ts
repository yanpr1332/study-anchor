import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import {afterEach,describe,expect,it,vi} from "vitest";
import {MailFolderAI} from "./mail-folder-ai";
import {AIService} from "./ai-service";
import {AIUsageLedger} from "./ai-usage";
import {AIKeyVault} from "./ai-vault";
import {CampusMailService} from "../connectors/mail-service";
import {CampusMailStore} from "../connectors/mail-store";
import {CampusMailVault} from "../connectors/mail-vault";
import {MAIL_FOLDER_AI_SCOPE_TTL} from "../../shared/mail-folder-ai";
import type {AIPrivateSettings} from "../../shared/ai-model";

const clock=new Date("2026-12-07T01:00:00Z");
const cleanup:Array<()=>Promise<void>>=[];
afterEach(async()=>{vi.restoreAllMocks();for(const f of cleanup.splice(0))await f();});
async function fixture(){
  const dir=await mkdtemp(join(tmpdir(),"sa-folder-ai-"));
  const crypto={isAsyncEncryptionAvailable:async()=>true,encryptStringAsync:async(text:string)=>Buffer.from(text),
    decryptStringAsync:async(data:Buffer)=>({result:data.toString(),shouldReEncrypt:false})};
  const record=(uid:number,subject:string)=>({uid,uidValidity:27,from:"SYNTHETIC_SENDER",subject,date:null,
    messageId:"HIDDEN_MESSAGE_ID"});
  const readRecent=vi.fn(async(_cred:unknown,folder="INBOX")=>({uidValidity:27,messages:
    folder==="Archive"?[record(1,"SELECTED_TOPIC"),record(2,"UNSELECTED_TOPIC")]:
    folder==="Staff"?[record(1,"OTHER_FOLDER_TOPIC")]:[record(1,"INBOX_TOPIC")]}));
  const readBody=vi.fn(),smtp={send:vi.fn()};
  const listFolders=vi.fn(async()=>[{wireName:"Archive",label:"LOCAL_FOLDER_LABEL"},{wireName:"Staff",label:"Staff"}]);
  const account=new CampusMailVault(join(dir,"mail.enc"),crypto), store=new CampusMailStore(":memory:");
  const mail=new CampusMailService(account,store,{readRecent,listFolders,readBody},smtp);
  await mail.connect({email:"student@sjtu.edu.cn",username:"student",password:"fixture-only"});
  const folders=await mail.discoverFolders();
  const archive=async()=>mail.previewFolder(folders[0].id,1);
  const staff=async()=>mail.previewFolder(folders[1].id,1);
  const ledger=new AIUsageLedger(join(dir,"usage.sqlite"));
  const ask=vi.fn(async(_settings:AIPrivateSettings,_prompt:string)=>({
    text:'{"items":[{"ref":1,"triage":{"summary":"A synthetic category","importance":"normal","category":"course"}}]}',
    model:"gpt-4.1-mini",usage:{inputTokens:12,outputTokens:8},createdAt:clock.toISOString(),
  }));
  const ai=new AIService(new AIKeyVault(join(dir,"ai.enc"),crypto),ledger,{ask},()=>undefined,()=>({}));
  await ai.connect({apiKey:"sk-"+"t".repeat(40),model:"gpt-4.1-mini"});
  const service=new MailFolderAI(ai,(owner,ids)=>mail.folderAnalysis(owner,ids),()=>clock);
  cleanup.push(async()=>{service.cancel();ledger.close();store.close();await rm(dir,{recursive:true,force:true});});
  return {mail,archive,staff,service,ai,ask,ledger,readRecent,readBody,smtp};
}

describe("selected non-inbox folder triage",()=>{
  it("sends exactly selected header fields, only once, without another mailbox read",async()=>{
    const f=await fixture(),[row]=await f.archive(),id=row.analysisId!;
    const p=await f.service.prepare(1,[id]);
    expect(p.prompt).toContain("SELECTED_TOPIC");
    for(const secret of ["UNSELECTED_TOPIC","INBOX_TOPIC","OTHER_FOLDER_TOPIC","LOCAL_FOLDER_LABEL","HIDDEN_MESSAGE_ID",id,"student@sjtu"])
      expect(p.prompt).not.toContain(secret);
    expect(f.ask).not.toHaveBeenCalled();
    await expect(f.service.confirm(2,p.approvalId)).rejects.toThrow("取消");
    await expect(f.ai.confirm(p.approvalId,clock)).rejects.toThrow("scope mismatch");
    expect(await f.service.confirm(1,p.approvalId)).toMatchObject({items:[{id,triage:{category:"course"}}]});
    expect(f.ask.mock.calls[0][1]).toBe(p.prompt);
    await expect(f.service.confirm(1,p.approvalId)).rejects.toThrow("取消");
    expect(f.ledger.today(clock).used).toBe(1);
    expect(f.readRecent).toHaveBeenCalledTimes(2);
    expect(f.readBody).not.toHaveBeenCalled();
    expect(f.smtp.send).not.toHaveBeenCalled();
    expect(await f.mail.list()).toMatchObject([{subject:"INBOX_TOPIC"}]);
  });

  it("rejects invalid IDs, cross-window access, and a prior folder's IDs after selection changes",async()=>{
    const f=await fixture(),[row]=await f.archive();
    const id=row.analysisId!;
    await expect(f.service.prepare(1,[id,id])).rejects.toThrow("重复");
    await expect(f.service.prepare(1,[randomUUID()])).rejects.toThrow("不属于当前文件夹");
    await expect(f.service.prepare(2,[id])).rejects.toThrow("快照");
    const p=await f.service.prepare(1,[id]);
    const [newFolder]=await f.staff();
    await expect(f.service.confirm(1,p.approvalId)).rejects.toThrow("快照");
    await expect(f.service.prepare(1,[id])).rejects.toThrow("不属于当前文件夹");
    expect(newFolder.analysisId).not.toBe(id);
    expect(f.ask).not.toHaveBeenCalled();
  });

  it("checks scope expiry, disconnect and cancel rather than silently sending or billing",async()=>{
    const f=await fixture(),now=vi.spyOn(Date,"now");
    now.mockReturnValue(clock.getTime());
    const [row]=await f.archive(),p=await f.service.prepare(1,[row.analysisId!]);
    now.mockReturnValue(clock.getTime()+MAIL_FOLDER_AI_SCOPE_TTL);
    await expect(f.service.confirm(1,p.approvalId)).rejects.toThrow("过期");
    const [next]=await f.archive(),q=await f.service.prepare(1,[next.analysisId!]);
    f.mail.clearFolderSnapshot();
    await expect(f.service.confirm(1,q.approvalId)).rejects.toThrow("快照");
    const [third]=await f.archive(),another=await f.service.prepare(1,[third.analysisId!]);
    await f.mail.disconnect();
    await expect(f.service.confirm(1,another.approvalId)).rejects.toThrow("快照");
    expect(f.ask).not.toHaveBeenCalled();
    expect(f.ledger.today(clock).used).toBe(0);
  });

  it("rejects hallucinated source references and never displays a result after folder removal",async()=>{
    const f=await fixture(),[row]=await f.archive(),p=await f.service.prepare(1,[row.analysisId!]);
    f.ask.mockResolvedValueOnce({text:'{"items":[{"ref":2,"triage":{"summary":"Unknown source","importance":"normal","category":"other"}}]}',
      model:"mock",usage:{inputTokens:6,outputTokens:5},createdAt:clock.toISOString()});
    await expect(f.service.confirm(1,p.approvalId)).rejects.toThrow("引用无效");
    const q=await f.service.prepare(1,[row.analysisId!]);
    f.ask.mockImplementationOnce(async()=>{
      f.mail.clearFolderSnapshot();
      return {text:"",model:"mock",usage:{inputTokens:1,outputTokens:1},createdAt:clock.toISOString()};
    });
    await expect(f.service.confirm(1,q.approvalId)).rejects.toThrow("已发送");
  });
});
