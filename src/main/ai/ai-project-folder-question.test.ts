import {mkdtemp,mkdir,realpath,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach,describe,expect,it,vi} from "vitest";
import type {AIAnswer,AIPrivateSettings} from "../../shared/ai-model";
import {AIProjectFolders} from "./ai-project-folder";
import {AIProjectFolderQuestion} from "./ai-project-folder-question";
import {AIService} from "./ai-service";
import {AIUsageLedger} from "./ai-usage";
import {AIKeyVault} from "./ai-vault";

const projectId="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222";
const here="Approved part only";
const local="PREFIX PRIVATE ☀️\n"+here+"\nSUFFIX PRIVATE 😀";
const good={text:'{"status":"answered","answer":"Synthetic answer.","citations":["E1"]}',
  model:"gpt-4.1-mini",createdAt:"2026-12-07T01:00:00Z",usage:{inputTokens:5,outputTokens:5}};
const clock=new Date("2026-12-07T01:00:00Z");
const dirs:string[]=[],ledgers:AIUsageLedger[]=[];
afterEach(async()=>{
  for(const ledger of ledgers.splice(0))ledger.close();
  for(const dir of dirs.splice(0))await rm(dir,{recursive:true,force:true});
});
async function fixture(scoped=false){
  const dir=await mkdtemp(join(tmpdir(),"sa-folder-question-"));dirs.push(dir);
  const approved=join(dir,"approved");
  await mkdir(approved);
  const file=join(approved,"Do not send filename.md");
  await writeFile(file,local);
  const vault=new AIKeyVault(join(dir,"test-key.enc"),{isAsyncEncryptionAvailable:async()=>true,
    encryptStringAsync:async s=>Buffer.from(s).reverse(),
    decryptStringAsync:async b=>({result:Buffer.from(b).reverse().toString(),shouldReEncrypt:false})});
  const ledger=new AIUsageLedger(join(dir,"usage.sqlite"));ledgers.push(ledger);
  const ask=vi.fn(async(_settings:AIPrivateSettings,_prompt:string,_signal?:AbortSignal):Promise<AIAnswer>=>good);
  const ai=new AIService(vault,ledger,{ask},()=>undefined,()=>({}));
  await ai.connect({apiKey:"sk-"+"a".repeat(40),model:"gpt-4.1-mini"});
  let active=true,now=clock.getTime();
  const folders=new AIProjectFolders(id=>active&&(id===projectId||id===other),()=>now);
  const root=await realpath(dir);
  const grant=await folders.choose(8,projectId,async()=>scoped?root:approved,
    scoped?{pickDirectories:async()=>[join(root,"approved")]}:undefined);
  const input={projectId,fileId:grant!.files[0].id,start:local.indexOf(here),
    end:local.indexOf(here)+here.length,question:"What is present?",allowSendOnce:true};
  const q=new AIProjectFolderQuestion(folders,ai,()=>new Date(now));
  return {q,input,ai,ask,ledger,folders,file,dir,advance:(ms:number)=>{now+=ms;},archive:()=>{active=false;}};
}

describe("one-time approved, scoped local file excerpt",()=>{
  it("includes only the exact selected characters, leaves other approvals isolated and sends once",async()=>{
    const {q,input,ai,ask,ledger,dir}=await fixture();
    await expect(q.prepare(8,{...input,allowSendOnce:false})).rejects.toThrow("本次外发");
    await expect(q.prepare(9,input)).rejects.toThrow("不属于此项目");
    const p=await q.prepare(8,input);
    expect(p.prompt).toContain(here);
    for(const privateText of ["PREFIX PRIVATE","SUFFIX PRIVATE","Do not send filename.md",dir])
      expect(p.prompt).not.toContain(privateText);
    expect(ask).not.toHaveBeenCalled();
    const allow=vi.fn(async()=>true);
    await expect(q.confirm(9,projectId,p.approvalId,allow)).rejects.toThrow("当前项目不符");
    await expect(q.confirm(8,other,p.approvalId,allow)).rejects.toThrow("当前项目不符");
    expect(allow).not.toHaveBeenCalled();
    await expect(ai.confirm(p.approvalId,clock)).rejects.toThrow("scope mismatch");
    const result=await q.confirm(8,projectId,p.approvalId,allow);
    expect(result).toMatchObject({status:"answered",source:{quote:here,name:"Do not send filename.md",start:input.start,end:input.end}});
    expect(ask).toHaveBeenCalledOnce();
    expect(ask.mock.calls[0][1]).toBe(p.prompt);
    expect(ledger.today(clock).used).toBe(1);
    await expect(q.confirm(8,projectId,p.approvalId,allow)).rejects.toThrow("当前项目不符");
  });

  it("blocks denied native approval, changed files, and revocation before provider dispatch",async()=>{
    const {q,input,ask,ledger,folders,file}=await fixture();
    let p=await q.prepare(8,input);
    expect(await q.confirm(8,projectId,p.approvalId,async()=>false)).toBeNull();
    p=await q.prepare(8,input);
    await expect(q.confirm(8,projectId,p.approvalId,async()=>{
      folders.revoke(8,projectId);return true;
    })).rejects.toThrow("撤销");
    const again=await fixture();
    p=await again.q.prepare(8,again.input);
    await writeFile(again.file,local+" modified");
    await expect(again.q.confirm(8,projectId,p.approvalId,async()=>true)).rejects.toThrow("已变化");
    expect(ask).not.toHaveBeenCalled();
    expect(again.ask).not.toHaveBeenCalled();
    expect(ledger.today(clock).used).toBe(0);
    expect(file).toContain(".md");
  });

  it("drops a provider response after project archive and rejects fabricated citations",async()=>{
    const a=await fixture();
    const p=await a.q.prepare(8,a.input);
    a.ask.mockImplementationOnce(async()=>{a.archive();return good;});
    await expect(a.q.confirm(8,projectId,p.approvalId,async()=>true)).rejects.toThrow("已发送");
    expect(a.ledger.today(clock).used).toBe(1);
    const b=await fixture();
    const fake=await b.q.prepare(8,b.input);
    b.ask.mockResolvedValueOnce({...good,text:'{"status":"answered","answer":"Invented","citations":["E2"]}'});
    await expect(b.q.confirm(8,projectId,fake.approvalId,async()=>true)).rejects.toThrow("格式或引用无效");
  });

  it("does not send an old selection if that subdirectory was excluded while confirming",async()=>{
    const {q,input,ask,ledger,folders,dir}=await fixture(true);
    const root=await realpath(dir),otherDir=join(root,"other");
    await mkdir(otherDir);
    const p=await q.prepare(8,input);
    await expect(q.confirm(8,projectId,p.approvalId,async()=>{
      await folders.choose(8,projectId,async()=>root,{pickDirectories:async()=>[otherDir]});
      return true;
    })).rejects.toThrow("撤销");
    expect(ask).not.toHaveBeenCalled();
    expect(ledger.today(clock).used).toBe(0);
  });

  it("refuses split Unicode boundaries and expiring approval even during native confirmation",async()=>{
    const {q,input,ask,advance}=await fixture();
    const high=local.indexOf("😀");
    await expect(q.prepare(8,{...input,start:high,end:high+1})).rejects.toThrow("范围");
    const p=await q.prepare(8,input);
    await expect(q.confirm(8,projectId,p.approvalId,async()=>{advance(120_001);return true;})).rejects.toThrow("过期");
    expect(ask).not.toHaveBeenCalled();
  });

  it("checks cancellation again after the asynchronous final guard, without reserving a paid request",async()=>{
    const {ai,ask,ledger}=await fixture();
    const p=ai.prepare("Synthetic final guard",clock,"project-folder");
    let enter!:()=>void,release!:()=>void;
    const waiting=new Promise<void>(r=>{enter=r;});
    const validation=new Promise<void>(r=>{release=r;});
    const run=ai.confirm(p.approvalId,clock,async()=>{enter();await validation;},"project-folder");
    const reject=expect(run).rejects.toThrow("canceled");
    await waiting;
    ai.cancelScope("project-folder");
    release();
    await reject;
    expect(ask).not.toHaveBeenCalled();
    expect(ledger.today(clock).used).toBe(0);
  });
});
