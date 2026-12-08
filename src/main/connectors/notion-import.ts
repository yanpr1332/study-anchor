import {createHash,randomUUID} from "node:crypto";
import {mkdir,rename,rm,writeFile} from "node:fs/promises";
import {dirname} from "node:path";
import {readBounded} from "../local-media-io";
import type {EncryptionProvider} from "./canvas-credentials";
import {NOTION_ACCESS_ERRORS} from "../../shared/notion-import-model";
import type {NotionAccessError,NotionConnectionStatus,NotionColumn,NotionMapping,NotionPreview,NotionTaskDraft,NotionCommitResult,NotionTaskPlan,NotionNotePlan} from "../../shared/notion-import-model";
import {parseCreateTask} from "../../shared/local-model";
import {parseQuickCapture,QUICK_NOTE_MAX_BODY} from "../../shared/quick-capture-model";

const version="2026-12-01",origin="https://api.notion.com";
const record=(x:unknown):Record<string,unknown>|null=>x&&typeof x==="object"&&!Array.isArray(x)?x as Record<string,unknown>:null;
function credential(raw:unknown):string{
  if(typeof raw!=="string"||!/^(?:ntn_|secret_)[A-Za-z0-9_-]{10,250}$/.test(raw.trim()))
    throw new Error("请输入 Notion 集成令牌。");
  return raw.trim();
}
export function notionResourceId(raw:unknown):string{
  if(typeof raw!=="string")throw Error("请输入精确的 Notion 页面或数据源 ID。");
  const input=raw.trim().toLowerCase();
  if(!/^(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.test(input))
    throw Error("请输入精确的 Notion 页面或数据源 ID。");
  const id=input.replace(/-/g,"");
  return id.slice(0,8)+"-"+id.slice(8,12)+"-"+id.slice(12,16)+"-"+id.slice(16,20)+"-"+id.slice(20);
}
/** IDs stay deterministic across retries; the namespace prevents collisions with other imports. */
export function notionLocalId(kind:"note"|"task",remote:string):string{
  const b=createHash("sha256").update("study-anchor:notion:"+kind+":"+notionResourceId(remote)).digest().subarray(0,16);
  b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
  return notionResourceId(b.toString("hex"));
}
async function responseJson(res:Response):Promise<Record<string,unknown>>{
  if(!res.body)throw Error("Notion 返回了无效响应。");
  const r=res.body.getReader(),chunks:Uint8Array[]=[];
  let size=0;
  try{
    while(true){
      const {value,done}=await r.read();
      if(done)break;
      size+=value.length;
      if(size>2*1024*1024)throw Error();
      chunks.push(value);
    }
    const parsed=record(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    if(!parsed)throw Error();
    return parsed;
  }catch{
    await r.cancel().catch(()=>undefined);
    throw Error("Notion 返回了无效响应。");
  }finally{r.releaseLock();}
}
class NotionRequestError extends Error {
  constructor(readonly code:NotionAccessError,message:string){super(message);}
}
class NotionApi{
  constructor(private readonly token:string,private readonly transport:typeof fetch){}
  private async request(path:string,signal:AbortSignal,body?:Record<string,unknown>){
    signal.throwIfAborted();
    let res:Response;
    try{
      res=await this.transport(origin+path,{method:body?"POST":"GET",redirect:"error",
        headers:{Authorization:"Bearer "+this.token,"Notion-Version":version,
          Accept:"application/json",...(body?{"Content-Type":"application/json"}:{})},
        ...(body?{body:JSON.stringify(body)}:{}),
        signal:AbortSignal.any([signal,AbortSignal.timeout(15_000)])});
    }catch{
      signal.throwIfAborted();
      throw new NotionRequestError("network","无法连接 Notion，请检查网络后重试。");
    }
    if(!res.ok){
      await res.body?.cancel().catch(()=>undefined);
      if(res.status===401)throw new NotionRequestError("credential","Notion 令牌无效或已撤销。");
      if(res.status===403||res.status===404)throw new NotionRequestError("source","Notion 未授予该来源读取权限，或该 ID 不存在。");
      if(res.status===429)throw new NotionRequestError("throttled","Notion 读取受到限流，请稍后重试。");
      throw new NotionRequestError("provider","Notion 暂无法完成读取。");
    }
    try{return await responseJson(res);}
    catch{
      signal.throwIfAborted();
      throw new NotionRequestError("provider","Notion 返回了无效响应。");
    }
  }
  async verify(signal:AbortSignal){
    const self=await this.request("/v1/users/me",signal);
    if(self.object!=="user"||self.type!=="bot")throw Error("请使用工作区内部集成令牌。");
  }
  async object(kind:"pages"|"data_sources",id:string,signal:AbortSignal){
    const raw=await this.request("/v1/"+kind+"/"+id,signal);
    if(raw.object!==(kind==="pages"?"page":"data_source")||notionResourceId(raw.id)!==id||raw.in_trash===true||raw.archived===true)
      throw Error("Notion 来源已变化或不可读取。");
    return raw;
  }
  async list(kind:"blocks"|"rows",id:string,signal:AbortSignal,properties?:string[]){
    const all:unknown[]=[],visited=new Set<string>();
    let cursor:string|undefined;
    for(let i=0;i<8;i++){
      const query=new URLSearchParams({page_size:"25",...(cursor?{start_cursor:cursor}:{})});
      for(const field of properties??[])query.append("filter_properties",field);
      const r=kind==="blocks"?await this.request("/v1/blocks/"+id+"/children?"+query,signal):
        await this.request("/v1/data_sources/"+id+"/query?"+new URLSearchParams(query.getAll("filter_properties").map(v=>["filter_properties",v])),signal,
          {page_size:25,...(cursor?{start_cursor:cursor}:{})});
      if(r.object!=="list"||!Array.isArray(r.results)||r.results.length>25||typeof r.has_more!=="boolean")
        throw Error("Notion 返回了无效分页。");
      all.push(...r.results);
      if(!r.has_more)return all;
      const next=r.next_cursor;
      if(typeof next!=="string"||!next||next.length>500||visited.has(next))throw Error("Notion 返回了无效分页。");
      visited.add(next);cursor=next;
    }
    throw Error("Notion 来源超出单次读取上限，未保存任何内容。");
  }
}
function plain(raw:unknown):string{
  if(!Array.isArray(raw))return "";
  return raw.slice(0,100).map(r=>{
    const x=record(r);
    // No mentions, embeds, HTML, hrefs, or code execution.
    return x?.type==="text"&&typeof x.plain_text==="string"?x.plain_text:"";
  }).join("").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,"");
}
const straight=(value:string,limit:number)=>value.replace(/[\r\n\t]/g," ").trim().slice(0,limit);
function columns(source:Record<string,unknown>):NotionColumn[]{
  const fields=record(source.properties);
  if(!fields||Object.keys(fields).length>200)throw Error("Notion 数据源没有可用字段。");
  const result:NotionColumn[]=[];
  for(const [name,value] of Object.entries(fields)){
    const field=record(value);
    if(field&&(field.type==="title"||field.type==="rich_text"||field.type==="date")&&typeof field.id==="string"&&
      field.id&&field.id.length<=150&&name.length<=200)
      result.push({id:field.id,name,type:field.type});
  }
  return result;
}
function usableTitle(source:Record<string,unknown>):string{
  const property=Object.values(record(source.properties)??{}).map(record).find(f=>f?.type==="title");
  return straight(plain(source.title??property?.title),120)||"Notion 未命名资料";
}
function mapRequest(input:unknown):{kind:"note";sourceId:string}|{kind:"tasks";sourceId:string;mapping:NotionMapping}{
  const r=record(input);
  if(!r)throw Error("无效的 Notion 导入请求。");
  const sourceId=notionResourceId(r.sourceId);
  if(r.kind==="note"&&Object.keys(r).sort().join(",")==="kind,sourceId")return {kind:"note",sourceId};
  const m=record(r.mapping);
  if(r.kind!=="tasks"||Object.keys(r).sort().join(",")!=="kind,mapping,sourceId"||!m||
    Object.keys(m).some(k=>!["title","description","dueDate"].includes(k))||typeof m.title!=="string"||
    Object.values(m).some(v=>typeof v!=="string"||!v||v.length>150))throw Error("无效的 Notion 字段映射。");
  return {kind:"tasks",sourceId,mapping:m as NotionMapping};
}
type Candidate=Omit<Extract<NotionPreview,{kind:"note"}>,"id">|Omit<Extract<NotionPreview,{kind:"tasks"}>,"id">;
async function readPreview(api:NotionApi,req:ReturnType<typeof mapRequest>,signal:AbortSignal):Promise<Candidate>{
  if(req.kind==="note"){
    const head=await api.object("pages",req.sourceId,signal),blocks=await api.list("blocks",req.sourceId,signal);
    const lines:string[]=[];
    let skippedBlocks=0;
    for(const item of blocks){
      const b=record(item),type=b?.type;
      if(typeof type!=="string"||!["paragraph","heading_1","heading_2","heading_3","bulleted_list_item","numbered_list_item","to_do","quote"].includes(type)){
        skippedBlocks++;continue;
      }
      if(b?.has_children===true)skippedBlocks++;
      const text=plain(record(b?.[type])?.rich_text).trim();
      if(text)lines.push(text);
    }
    const title=usableTitle(head),text=lines.join("\n\n");
    if(!text||text.length>QUICK_NOTE_MAX_BODY)throw Error("Notion 页面没有可导入文本，或超过本机笔记长度限制。");
    parseQuickCapture({kind:"note",title,text});
    return {kind:"note",title,text,skippedBlocks};
  }
  const head=await api.object("data_sources",req.sourceId,signal),schema=columns(head);
  const selected=req.mapping;
  if(!schema.some(c=>c.id===selected.title&&c.type==="title")||
    (selected.description!==undefined&&!schema.some(c=>c.id===selected.description&&c.type==="rich_text"))||
    (selected.dueDate!==undefined&&!schema.some(c=>c.id===selected.dueDate&&c.type==="date")))
    throw Error("Notion 数据源字段缺失或类型已变化，请重新映射。");
  const pages=await api.list("rows",req.sourceId,signal,Object.values(selected));
  const drafts=new Map<string,NotionTaskDraft>(),seenIds=new Set<string>();
  let skippedRows=0;
  for(const page of pages){
    const p=record(page),parent=record(p?.parent);
    if(p?.object!=="page"||p.in_trash===true||p.archived===true){skippedRows++;continue;}
    if(parent?.type!=="data_source_id"||notionResourceId(parent.data_source_id)!==req.sourceId)
      throw Error("Notion 返回数据源之外的记录，未导入。");
    const id=notionResourceId(p.id);
    if(seenIds.has(id))throw Error("Notion 返回了重复任务，未导入。");
    seenIds.add(id);
    const fields=Object.values(record(p.properties)??{}).map(record);
    const find=(key:string|undefined,type:string)=>fields.find(f=>key!==undefined&&f?.id===key&&f.type===type);
    const title=straight(plain(find(selected.title,"title")?.title),120);
    if(!title){skippedRows++;continue;}
    const description=find(selected.description,"rich_text"),dateColumn=find(selected.dueDate,"date");
    if((selected.description!==undefined&&!description)||(selected.dueDate!==undefined&&!dateColumn)){
      skippedRows++;continue;
    }
    const desc=plain(description?.rich_text).trim().slice(0,1000);
    const due=record(dateColumn?.date)?.start;
    if(dateColumn&&dateColumn.date!==null&&(typeof due!=="string"||!/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(due))){
      skippedRows++;continue;
    }
    const dueDate=typeof due==="string"?due.slice(0,10):null;
    try{parseCreateTask({title,description:desc,dueDate});}
    catch{skippedRows++;continue;}
    drafts.set(id,{id,title,description:desc,dueDate});
  }
  return {kind:"tasks",title:usableTitle(head),rows:[...drafts.values()].sort((a,b)=>a.id.localeCompare(b.id)),skippedRows};
}
type ConnectionRecord={token:string;lastSuccessfulSyncAt:string|null;lastAccessError:NotionAccessError|null};
const newConnection=(token:string):ConnectionRecord=>({token,lastSuccessfulSyncAt:null,lastAccessError:null});
function readConnection(clear:string):ConnectionRecord{
  // Older versions encrypted only the raw token. They have no sync history.
  if(!clear.startsWith("{"))return newConnection(credential(clear));
  const v=record(JSON.parse(clear));
  if(!v||v.version!==1)throw Error("Invalid Notion connection");
  const stamp=v.lastSuccessfulSyncAt,kind=v.lastAccessError;
  if(stamp!==null&&(typeof stamp!=="string"||!Number.isFinite(Date.parse(stamp))||new Date(stamp).toISOString()!==stamp))
    throw Error("Invalid Notion timestamp");
  if(kind!==null&&!NOTION_ACCESS_ERRORS.includes(kind as NotionAccessError))throw Error("Invalid Notion error code");
  return {token:credential(v.token),lastSuccessfulSyncAt:stamp,lastAccessError:kind as NotionAccessError|null};
}
export class NotionVault{
  constructor(private readonly file:string,private readonly crypto:EncryptionProvider,private readonly trusted=()=>true){}
  private async requireEncryption(){
    if(!this.trusted()||!await this.crypto.isAsyncEncryptionAvailable())throw Error("本机系统加密不可用，不会保存 Notion 令牌。");
  }
  async load():Promise<ConnectionRecord|null>{
    let data:Buffer;
    try{data=await readBounded(this.file,16*1024);}
    catch(e){if((e as NodeJS.ErrnoException).code==="ENOENT")return null;throw Error("无法读取本机 Notion 连接。");}
    await this.requireEncryption();
    try{return readConnection((await this.crypto.decryptStringAsync(data)).result);}
    catch{throw Error("无法读取本机 Notion 连接。");}
  }
  async save(value:ConnectionRecord,signal?:AbortSignal){
    await this.requireEncryption();
    const bytes=await this.crypto.encryptStringAsync(JSON.stringify({...value,version:1}));
    await mkdir(dirname(this.file),{recursive:true});
    const tmp=this.file+"."+randomUUID()+".tmp";
    try{await writeFile(tmp,bytes,{mode:0o600,flag:"wx"});signal?.throwIfAborted();await rename(tmp,this.file);}
    finally{await rm(tmp,{force:true});}
  }
  clear(){return rm(this.file,{force:true});}
}
export function notionTaskScope(sourceId:string,m:NotionMapping){
  return createHash("sha256").update(JSON.stringify([sourceId,m.title,m.description??null,m.dueDate??null])).digest("hex");
}
type TaskRead=Extract<Candidate,{kind:"tasks"}>;
type TaskRequest=Extract<ReturnType<typeof mapRequest>,{kind:"tasks"}>;
type PlanNote=(read:Extract<Candidate,{kind:"note"}>,sourceId:string)=>NotionNotePlan;
type PlanTasks=(read:TaskRead,request:TaskRequest)=>ReadonlyMap<string,NotionTaskPlan>;
type Stage={key:string;preview:NotionPreview;request:ReturnType<typeof mapRequest>;expires:number;digest:string};
export class NotionImportService{
  private stage:Stage|null=null;
  private active:AbortController|null=null;
  private pending:Promise<unknown>|null=null;
  private activeKey:string|undefined;
  constructor(private readonly vault:NotionVault,private readonly transport:typeof fetch=fetch,private readonly now=()=>Date.now()){}
  private run<T>(job:(signal:AbortSignal)=>Promise<T>,key?:string):Promise<T>{
    if(this.active)return Promise.reject(Error("另一个 Notion 操作正在进行。"));
    const ctrl=new AbortController();this.active=ctrl;this.activeKey=key;
    const p=job(AbortSignal.any([ctrl.signal,AbortSignal.timeout(75_000)]))
      .finally(()=>{this.active=null;this.pending=null;this.activeKey=undefined;});
    this.pending=p;
    return p;
  }
  private async withConnection<T>(signal:AbortSignal,kind:"read"|"commit",job:(api:NotionApi)=>Promise<T>):Promise<T>{
    const saved=await this.vault.load();
    if(!saved)throw Error("请先连接 Notion。");
    const connection=this.volatileStatus?.token===saved.token?this.volatileStatus:saved;
    const api=new NotionApi(connection.token,this.transport);
    let result:T;
    try{result=await job(api);}
    catch(err){
      if(err instanceof NotionRequestError&&!signal.aborted)
        await this.journal({...connection,lastAccessError:err.code},signal);
      throw err;
    }
    if(kind==="commit")
      // The local transaction already succeeded. Never turn a metadata
      // failure into an apparent rollback or invite a duplicate retry.
      await this.journal({...connection,lastSuccessfulSyncAt:new Date(this.now()).toISOString(),lastAccessError:null});
    else if(connection.lastAccessError!==null&&!signal.aborted)
      await this.journal({...connection,lastAccessError:null},signal);
    return result;
  }
  private volatileStatus:ConnectionRecord|null=null;
  private async journal(value:ConnectionRecord,signal?:AbortSignal){
    try{await this.vault.save(value,signal);this.volatileStatus=null;}
    catch{if(!signal?.aborted)this.volatileStatus=value;}
  }
  async status():Promise<NotionConnectionStatus>{
    const saved=await this.vault.load();
    if(!saved)return {connected:false};
    const visible=this.volatileStatus?.token===saved.token?this.volatileStatus:saved;
    return {connected:true,lastSuccessfulSyncAt:visible.lastSuccessfulSyncAt,lastAccessError:visible.lastAccessError};
  }
  connect(key:string,token:unknown){
    return this.run(async signal=>{
      this.stage=null;
      const valid=credential(token);await new NotionApi(valid,this.transport).verify(signal);
      signal.throwIfAborted();await this.vault.save(newConnection(valid),signal);this.volatileStatus=null;
      return {connected:true};
    },key);
  }
  disconnect(){
    if(this.active)return Promise.reject(Error("请先取消正在进行的 Notion 操作。"));
    return this.run(async()=>{this.stage=null;await this.vault.clear();this.volatileStatus=null;return {connected:false};});
  }
  async cancel(key?:string){
    if(!key||this.stage?.key===key)this.stage=null;
    if(!key||this.activeKey===key){this.active?.abort();await this.pending?.catch(()=>undefined);}
  }
  listColumns(key:string,sourceId:unknown){
    return this.run(async signal=>{
      this.stage=null;
      const id=notionResourceId(sourceId);
      return this.withConnection(signal,"read",async api=>columns(await api.object("data_sources",id,signal)));
    },key);
  }
  preview(key:string,raw:unknown,planTasks?:PlanTasks,planNote?:PlanNote){
    return this.run(async signal=>{
      this.stage=null;
      const request=mapRequest(raw),read=await this.withConnection(signal,"read",api=>readPreview(api,request,signal));
      signal.throwIfAborted();
      const preview:NotionPreview={...read,id:randomUUID()};
      if(preview.kind==="tasks"&&read.kind==="tasks"&&request.kind==="tasks"&&planTasks){
        const plans=planTasks(read,request);
        preview.rows=read.rows.map(row=>({...row,plan:plans.get(row.id)??{action:"protected"}}));
      }
      if(preview.kind==="note"&&read.kind==="note"&&planNote)
        preview.plan=planNote(read,request.sourceId);
      this.stage={key,preview,request,expires:this.now()+5*60_000,digest:digest(read)};
      return preview;
    },key);
  }
  commit(key:string,id:unknown,rows:unknown,write:(read:Candidate,request:ReturnType<typeof mapRequest>,selected:string[],reviewed:NotionPreview)=>NotionCommitResult){
    return this.run(async signal=>{
      const stage=this.stage;
      if(!stage||stage.key!==key||stage.preview.id!==id||stage.expires<=this.now())
        throw Error("Notion 预览已失效，请重新读取。");
      const selected=stage.preview.kind==="tasks"&&Array.isArray(rows)&&rows.length<=20?rows.map(notionResourceId):[];
      if((stage.preview.kind==="note"&&rows!==undefined)||
        (stage.preview.kind==="tasks"&&(!selected.length||selected.length>20||
          new Set(selected).size!==selected.length||!selected.every(id=>(stage.preview as Extract<NotionPreview,{kind:"tasks"}>).rows.some(r=>r.id===id)))))
        throw Error("请选择 1–20 条已预览的 Notion 任务。");
      return this.withConnection(signal,"commit",async api=>{
        const read=await readPreview(api,stage.request,signal);
        if(stage.expires<=this.now()||this.stage!==stage||digest(read)!==stage.digest)
          throw Error("Notion 内容或访问范围已变化，未写入本机。请重新预览。");
        signal.throwIfAborted();
        this.stage=null;
        return write(read,stage.request,selected,stage.preview);
      });
    },key);
  }
}
function digest(value:Candidate):string{
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
