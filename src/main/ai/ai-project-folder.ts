import {randomUUID} from "node:crypto";
import {constants,type BigIntStats} from "node:fs";
import {lstat,open,opendir,realpath} from "node:fs/promises";
import {basename,dirname,extname,join,normalize,parse,resolve} from "node:path";
import {TextDecoder} from "node:util";
import {parseAIProjectId} from "../../shared/ai-project-model";
import type {AIProjectFolderExcerpt,AIProjectFolderFile,AIProjectFolderView} from "../../shared/ai-project-folder-model";
import {localAbsolute} from "../local-media-io";

export const PROJECT_FOLDER_TTL=30*60*1000;
const maxEntries=256,maxFiles=40,maxActiveGrants=16,maxFileBytes=64*1024;
const maxExcerptChars=12_000;
const noGrant="本机文件夹权限已撤销、过期或不属于此项目。";
const folderChanged="已授权的文件夹已变化，请重新选择。";
const unsafeFile="文件已变化或不在有效授权范围内，请重新选择文件夹。";
const noProject="请选择一个未归档的 AI 项目。";
type ScopedFile=AIProjectFolderFile&{entry:BigIntStats};
type FolderGrant={owner:number;root:string;stat:BigIntStats;expires:number;files:ScopedFile[]};

function samePath(a:string,b:string):boolean{
  const a1=normalize(a),b1=normalize(b);
  return process.platform==="win32"?a1.toLowerCase()===b1.toLowerCase():a1===b1;
}
const sameObject=(a:BigIntStats,b:BigIntStats)=>a.ino!==0n&&a.ino===b.ino&&a.dev===b.dev&&a.birthtimeNs===b.birthtimeNs;
const stableFile=(expected:BigIntStats,current:BigIntStats)=>current.isFile()&&!current.isSymbolicLink()&&current.nlink===1n&&
  sameObject(expected,current)&&expected.size===current.size&&expected.mtimeNs===current.mtimeNs&&expected.ctimeNs===current.ctimeNs;
const supported=(name:string)=>name.length<=200&&!name.startsWith(".")&&!/[\\/:\x00-\x1f\x7f]/.test(name)&&
  [".txt",".md",".markdown"].includes(extname(name).toLowerCase());

async function assertRoot(grant:Pick<FolderGrant,"root"|"stat">){
  try{
    const current=await lstat(grant.root,{bigint:true});
    if(!current.isDirectory()||current.isSymbolicLink()||!sameObject(grant.stat,current)||
      !samePath(await realpath(grant.root),grant.root))throw Error(folderChanged);
  }catch{throw Error(folderChanged);}
}

async function scanSelectedRoot(path:string):Promise<Pick<FolderGrant,"root"|"stat"|"files">>{
  if(!localAbsolute(path)||path.length>4096)throw Error("请选择普通本机文件夹。");
  const absolute=resolve(path),root=await realpath(absolute);
  if(!localAbsolute(root)||samePath(root,parse(root).root))throw Error("请选择具体文件夹，不要选择驱动器或系统根目录。");
  const [picked,stat]=await Promise.all([lstat(absolute,{bigint:true}),lstat(root,{bigint:true})]);
  if(!picked.isDirectory()||picked.isSymbolicLink()||!stat.isDirectory()||stat.isSymbolicLink()||!sameObject(picked,stat))
    throw Error("请选择普通本机文件夹，不能选择链接。");
  const dir=await opendir(root),files:ScopedFile[]=[];
  let visits=0;
  try{
    for(let entry=await dir.read();entry!==null;entry=await dir.read()){
      if(++visits>maxEntries)throw Error("文件夹项目过多，请选择更小的文件夹。");
      if(!entry.isFile()||entry.isSymbolicLink()||!supported(entry.name))continue;
      const full=join(root,entry.name);
      try{
        const info=await lstat(full,{bigint:true});
        if(!info.isFile()||info.isSymbolicLink()||info.ino===0n||info.nlink!==1n||info.size>BigInt(maxFileBytes)||
          !samePath(dirname(full),root)||!samePath(await realpath(full),full))continue;
        files.push({id:randomUUID(),name:entry.name,bytes:Number(info.size),entry:info});
      }catch{/* Entries moved or unreadable during listing are not available for use. */}
      if(files.length>maxFiles)throw Error("文件夹中可预览的文件过多，请选择更小的文件夹。");
    }
  }finally{await dir.close();}
  await assertRoot({root,stat});
  files.sort((a,b)=>a.name.localeCompare(b.name,"zh-CN"));
  return {root,stat,files};
}

async function readScopedFile(grant:FolderGrant,file:ScopedFile):Promise<string>{
  await assertRoot(grant);
  const full=join(grant.root,file.name);
  if(!supported(file.name)||!samePath(dirname(full),grant.root))throw Error(unsafeFile);
  let handle:Awaited<ReturnType<typeof open>>|undefined;
  try{
    if(!samePath(await realpath(full),full)||!stableFile(file.entry,await lstat(full,{bigint:true})))throw Error(unsafeFile);
    handle=await open(full,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
    // Verify the opened object, not just the pathname. A renamed directory
    // or replaced entry cannot substitute a different file for approved bytes.
    if(!stableFile(file.entry,await handle.stat({bigint:true})))throw Error(unsafeFile);
    const bytes=Buffer.alloc(file.bytes+1);
    let offset=0;
    while(offset<bytes.length){
      const result=await handle.read(bytes,offset,bytes.length-offset,offset);
      if(!result.bytesRead)break;
      offset+=result.bytesRead;
    }
    if(offset!==file.bytes||!stableFile(file.entry,await handle.stat({bigint:true}))||
      !stableFile(file.entry,await lstat(full,{bigint:true}))||!samePath(await realpath(full),full))throw Error(unsafeFile);
    await assertRoot(grant);
    const text=new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(0,offset));
    if(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text))throw Error(unsafeFile);
    return text;
  }catch{throw Error(unsafeFile);}
  finally{await handle?.close();}
}

/** In-memory, read-only, and never called by model or provider tooling. */
export class AIProjectFolders {
  private readonly grants=new Map<string,FolderGrant>();
  private readonly choosing=new Map<string,{owner:number}>();
  private readonly reads=new Set<FolderGrant>();
  constructor(private readonly active:(id:string)=>boolean,private readonly now=()=>Date.now()){}
  private validate(raw:unknown){
    const id=parseAIProjectId(raw);
    if(!this.active(id)){this.invalidate(id);throw Error(noProject);}
    return id;
  }
  private cleanup(){
    for(const [id,g] of this.grants)if(g.expires<=this.now()||!this.active(id))this.invalidate(id);
  }
  private info(grant:FolderGrant):AIProjectFolderView{
    return {label:basename(grant.root).replace(/[\x00-\x1f\x7f]/g," "),expiresAt:new Date(grant.expires).toISOString(),
      files:grant.files.map(({id,name,bytes})=>({id,name,bytes}))};
  }
  status(owner:number,raw:unknown):AIProjectFolderView|null{
    const id=this.validate(raw);this.cleanup();
    const grant=this.grants.get(id);
    return grant?.owner===owner?this.info(grant):null;
  }
  async choose(owner:number,raw:unknown,pick:()=>Promise<string|null>):Promise<AIProjectFolderView|null>{
    const id=this.validate(raw);this.cleanup();
    if(this.choosing.has(id))throw Error("已打开文件夹选择器。");
    if(this.choosing.size>=maxActiveGrants||(!this.grants.has(id)&&this.grants.size>=maxActiveGrants))
      throw Error("本机文件夹授权已达上限，请先撤销不用的授权。");
    const pickState={owner};
    this.choosing.set(id,pickState);
    try{
      const dir=await pick();
      if(!dir)return this.status(owner,id);
      if(this.choosing.get(id)!==pickState||!this.active(id))throw Error(noGrant);
      const scanned=await scanSelectedRoot(dir);
      if(this.choosing.get(id)!==pickState||!this.active(id))throw Error(noGrant);
      if(!this.grants.has(id)&&this.grants.size>=maxActiveGrants)
        throw Error("本机文件夹授权已达上限，请先撤销不用的授权。");
      const grant={owner,...scanned,expires:this.now()+PROJECT_FOLDER_TTL};
      this.grants.set(id,grant);
      return this.info(grant);
    }finally{if(this.choosing.get(id)===pickState)this.choosing.delete(id);}
  }
  async read(owner:number,raw:unknown,fileId:unknown):Promise<AIProjectFolderExcerpt>{
    const id=this.validate(raw);this.cleanup();
    const grant=this.grants.get(id);
    if(!grant||grant.owner!==owner)throw Error(noGrant);
    const file=typeof fileId==="string"&&fileId.length===36?grant.files.find(f=>f.id===fileId):undefined;
    if(!file)throw Error(unsafeFile);
    if(this.reads.has(grant))throw Error("此项目已有文件预览正在读取。");
    this.reads.add(grant);
    try{
      const text=await readScopedFile(grant,file);
      if(!this.active(id)||this.grants.get(id)!==grant||grant.expires<=this.now())throw Error(noGrant);
      return {name:file.name,text:text.slice(0,maxExcerptChars),truncated:text.length>maxExcerptChars};
    }finally{this.reads.delete(grant);}
  }
  revoke(owner:number,raw:unknown){
    const id=parseAIProjectId(raw);
    if(this.grants.get(id)?.owner===owner)this.grants.delete(id);
    if(this.choosing.get(id)?.owner===owner)this.choosing.delete(id);
  }
  invalidate(id:string){this.grants.delete(id);this.choosing.delete(id);}
  clearOwner(owner:number){
    for(const [id,g] of this.grants)if(g.owner===owner)this.grants.delete(id);
    for(const [id,p] of this.choosing)if(p.owner===owner)this.choosing.delete(id);
  }
}
