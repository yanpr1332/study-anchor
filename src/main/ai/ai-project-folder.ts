import {randomUUID} from "node:crypto";
import {constants,type BigIntStats} from "node:fs";
import {lstat,open,opendir,realpath} from "node:fs/promises";
import {basename,dirname,extname,join,normalize,parse,relative,resolve,sep} from "node:path";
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
type Directory={parts:string[];chain:BigIntStats[]};
type ScopedFile=AIProjectFolderFile&{entry:BigIntStats;parts?:string[];directory?:Directory;leaf?:string};
type FolderGrant={owner:number;root:string;stat:BigIntStats;expires:number;files:ScopedFile[];gitMarker?:BigIntStats;directories?:Directory[]};
type Root=Pick<FolderGrant,"root"|"stat">;
type ScopedPicker={pickDirectories:(canonicalRoot:string)=>Promise<string[]|null>};

function samePath(a:string,b:string):boolean{
  const a1=normalize(a),b1=normalize(b);
  return process.platform==="win32"?a1.toLowerCase()===b1.toLowerCase():a1===b1;
}
const sameObject=(a:BigIntStats,b:BigIntStats)=>a.ino!==0n&&a.ino===b.ino&&a.dev===b.dev&&a.birthtimeNs===b.birthtimeNs;
const stableFile=(expected:BigIntStats,current:BigIntStats)=>current.isFile()&&!current.isSymbolicLink()&&current.nlink===1n&&
  sameObject(expected,current)&&expected.size===current.size&&expected.mtimeNs===current.mtimeNs&&expected.ctimeNs===current.ctimeNs;
const supported=(name:string)=>name.length<=200&&!name.startsWith(".")&&!/[\\/:\x00-\x1f\x7f]/.test(name)&&
  [".txt",".md",".markdown"].includes(extname(name).toLowerCase());
const directoryInvalid="只能授权此文件夹下明确选定的普通子目录，不允许链接、隐藏目录或越界路径。";
const ordinaryPart=(part:string)=>part.length>0&&part.length<=200&&!part.startsWith(".")&&
  !/[\\/:\x00-\x1f\x7f]/.test(part)&&!/[. ]$/.test(part)&&
  !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part);

export const PROJECT_GIT_EXTENSIONS=[
  "txt","md","markdown","ts","tsx","js","jsx","mjs","cjs","py","rs","go","java","kt","c","h","cpp","cs","css",
];
const gitInvalid="请选择普通 Git 工作区的根目录；不支持工作树链接、子模块根或裸仓库。";
const gitSelectionInvalid="只能选择仓库中明确选定的普通文本或源文件；不读取链接、嵌套仓库、隐藏路径或常见凭据文件。";

async function gitMarker(root:string):Promise<BigIntStats>{
  try{
    const marker=join(root,".git"),stat=await lstat(marker,{bigint:true});
    if(!stat.isDirectory()||stat.isSymbolicLink()||stat.ino===0n||
      !samePath(await realpath(marker),marker))throw Error();
    // Check only filesystem types. Do not open HEAD, parse config, or invoke Git.
    const head=await lstat(join(marker,"HEAD"),{bigint:true});
    const objects=await lstat(join(marker,"objects"),{bigint:true});
    if(!head.isFile()||head.isSymbolicLink()||!objects.isDirectory()||objects.isSymbolicLink())throw Error();
    const after=await lstat(marker,{bigint:true});
    if(!sameObject(stat,after))throw Error();
    return stat;
  }catch{throw Error(gitInvalid);}
}

async function gitPath(root:string,parts:string[]):Promise<string>{
  if(parts.length<1||parts.length>12||parts.some(p=>p.length>200||p.startsWith(".")||
    /[\\/:\x00-\x1f\x7f]/.test(p)||/[. ]$/.test(p)||
    /(^|[-_.])(secret[s]?|credential[s]?|password[s]?|token[s]?)([-_.]|$)/i.test(p)||
    /^(?:id_(?:rsa|ecdsa|ed25519|dsa)|node_modules|vendor|con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p)))throw Error(gitSelectionInvalid);
  const leaf=parts.at(-1)!;
  if(!PROJECT_GIT_EXTENSIONS.includes(extname(leaf).slice(1).toLowerCase()))throw Error(gitSelectionInvalid);
  let parent=root;
  for(const part of parts.slice(0,-1)){
    parent=join(parent,part);
    const item=await lstat(parent,{bigint:true});
    if(!item.isDirectory()||item.isSymbolicLink()||!samePath(await realpath(parent),parent))throw Error(gitSelectionInvalid);
    // Do not implicitly extend this grant across a nested repository boundary.
    try{await lstat(join(parent,".git"));throw Error(gitSelectionInvalid);}
    catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw Error(gitSelectionInvalid);}
  }
  return join(parent,leaf);
}

async function selectGitFiles(
  path:string, pick:(canonicalRoot:string)=>Promise<string[]|null>,
):Promise<Pick<FolderGrant,"root"|"stat"|"files"|"gitMarker">|null>{
  if(!localAbsolute(path)||path.length>4096)throw Error(gitInvalid);
  const root=resolve(path),stat=await lstat(root,{bigint:true});
  if(samePath(root,parse(root).root)||!stat.isDirectory()||stat.isSymbolicLink()||
    !samePath(await realpath(root),root)||root.slice(parse(root).root.length).split(sep).some(x=>x.startsWith(".")))throw Error(gitInvalid);
  const marker=await gitMarker(root);
  const picked=await pick(root);
  if(!picked)return null;
  if(!picked.length||picked.length>20)throw Error("每次明确选择 1 至 20 个本机文件。");
  const grant={root,stat,gitMarker:marker};
  await assertRoot(grant);
  const result:ScopedFile[]=[];
  for(const file of picked){
    if(!localAbsolute(file)||file.length>4096)throw Error(gitSelectionInvalid);
    const absolute=resolve(file),parts=relative(root,absolute).split(sep);
    const full=await gitPath(root,parts);
    if(!samePath(full,absolute)||!samePath(await realpath(full),full))throw Error(gitSelectionInvalid);
    const info=await lstat(full,{bigint:true});
    if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1n||info.ino===0n||
      info.size>BigInt(maxFileBytes)||result.some(x=>sameObject(x.entry,info)))throw Error(gitSelectionInvalid);
    result.push({id:randomUUID(),name:parts.join("/"),bytes:Number(info.size),entry:info,parts});
  }
  await assertRoot(grant);
  return {...grant,files:result};
}

async function assertRoot(grant:Pick<FolderGrant,"root"|"stat"|"gitMarker">){
  try{
    const current=await lstat(grant.root,{bigint:true});
    if(!current.isDirectory()||current.isSymbolicLink()||!sameObject(grant.stat,current)||
      !samePath(await realpath(grant.root),grant.root)||
      (grant.gitMarker&&!sameObject(grant.gitMarker,await gitMarker(grant.root))))throw Error(folderChanged);
  }catch{throw Error(folderChanged);}
}

async function selectedRoot(path:string,requireCanonical=false):Promise<Root>{
  if(!localAbsolute(path)||path.length>4096)throw Error("请选择普通本机文件夹。");
  const absolute=resolve(path),root=await realpath(absolute);
  if(!localAbsolute(root)||samePath(root,parse(root).root))throw Error("请选择具体文件夹，不要选择驱动器或系统根目录。");
  const [picked,stat]=await Promise.all([lstat(absolute,{bigint:true}),lstat(root,{bigint:true})]);
  if(!picked.isDirectory()||picked.isSymbolicLink()||!stat.isDirectory()||stat.isSymbolicLink()||!sameObject(picked,stat))
    throw Error("请选择普通本机文件夹，不能选择链接。");
  if(requireCanonical&&!samePath(absolute,root))throw Error(directoryInvalid);
  return {root,stat};
}

async function directoryIdentity(root:Root,parts:string[],expected?:Directory):Promise<{path:string;identity:Directory}>{
  let path=root.root;
  const chain:BigIntStats[]=[];
  for(const [i,part] of parts.entries()){
    path=join(path,part);
    const stat=await lstat(path,{bigint:true});
    if(!stat.isDirectory()||stat.isSymbolicLink()||stat.ino===0n||stat.dev!==root.stat.dev||
      !samePath(await realpath(path),path)||(expected&&!sameObject(expected.chain[i],stat)))
      throw Error(directoryInvalid);
    chain.push(stat);
  }
  return {path,identity:{parts,chain}};
}

async function listDirectFiles(path:string,files:ScopedFile[],visit:()=>void,requireCurrent:()=>void,directory?:Directory){
  requireCurrent();
  const dir=await opendir(path);
  try{
    for(let entry=await dir.read();entry!==null;entry=await dir.read()){
      requireCurrent();
      visit();
      if(!entry.isFile()||entry.isSymbolicLink()||!supported(entry.name)||(directory&&!ordinaryPart(entry.name)))continue;
      const full=join(path,entry.name);
      try{
        const info=await lstat(full,{bigint:true});
        if(!info.isFile()||info.isSymbolicLink()||info.ino===0n||info.nlink!==1n||info.size>BigInt(maxFileBytes)||
          !samePath(dirname(full),path)||!samePath(await realpath(full),full))continue;
        files.push({id:randomUUID(),name:directory?[...directory.parts,entry.name].join("/"):entry.name,
          bytes:Number(info.size),entry:info,...(directory?{directory,leaf:entry.name}:{})});
      }catch{/* Entries moved or unreadable during listing are not available for use. */}
      if(files.length>maxFiles)throw Error("文件夹中可预览的文件过多，请选择更小的文件夹。");
    }
  }finally{await dir.close();}
}

async function scanSelectedRoot(
  path:string,requireCurrent:()=>void,pickDirectories?:ScopedPicker["pickDirectories"],
):Promise<(Root&Pick<FolderGrant,"files"|"directories">)|null>{
  const root=await selectedRoot(path,!!pickDirectories);
  requireCurrent();
  const files:ScopedFile[]=[];
  let visits=0;
  const visit=()=>{if(++visits>maxEntries)throw Error("文件夹项目过多，请选择更小的范围。");};
  let directories:Directory[]|undefined;
  if(pickDirectories){
    const selected=await pickDirectories(root.root);
    requireCurrent();
    if(selected===null)return null;
    if(selected.length<1||selected.length>8)throw Error("请选择 1 至 8 个要授权的子目录。");
    directories=[];
    await assertRoot(root);
    for(const name of selected){
      requireCurrent();
      if(!localAbsolute(name)||name.length>4096)throw Error(directoryInvalid);
      const full=resolve(name),parts=relative(root.root,full).split(sep);
      if(parts.length>12||!parts.every(ordinaryPart)||!samePath(join(root.root,...parts),full))
        throw Error(directoryInvalid);
      const next=await directoryIdentity(root,parts).catch(()=>{throw Error(directoryInvalid);});
      if(directories.some(d=>sameObject(d.chain.at(-1)!,next.identity.chain.at(-1)!)))throw Error(directoryInvalid);
      directories.push(next.identity);
    }
    // Do not enumerate the root, ancestors' children, or any unselected subtree.
    for(const directory of directories){
      await assertRoot(root);
      const target=await directoryIdentity(root,directory.parts,directory);
      await listDirectFiles(target.path,files,visit,requireCurrent,directory);
      await directoryIdentity(root,directory.parts,directory);
    }
  }else{
    await listDirectFiles(root.root,files,visit,requireCurrent);
  }
  await assertRoot(root);
  if(directories)for(const directory of directories)await directoryIdentity(root,directory.parts,directory);
  files.sort((a,b)=>a.name.localeCompare(b.name,"zh-CN"));
  return {...root,files,...(directories?{directories}:{})};
}

async function readScopedFile(grant:FolderGrant,file:ScopedFile,requireCurrent:()=>void):Promise<string>{
  await assertRoot(grant);
  const filePath=async()=>{
    if(grant.gitMarker&&file.parts)return gitPath(grant.root,file.parts);
    const leaf=file.leaf??file.name;
    if(!supported(leaf))throw Error(unsafeFile);
    if(file.directory){
      const parent=await directoryIdentity(grant,file.directory.parts,file.directory);
      return join(parent.path,leaf);
    }
    return join(grant.root,leaf);
  };
  let handle:Awaited<ReturnType<typeof open>>|undefined;
  try{
    const full=await filePath();
    if(!samePath(await realpath(full),full)||!stableFile(file.entry,await lstat(full,{bigint:true})))throw Error(unsafeFile);
    requireCurrent();
    handle=await open(full,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
    // Verify the opened object, not just the pathname. A renamed directory
    // or replaced entry cannot substitute a different file for approved bytes.
    if(!stableFile(file.entry,await handle.stat({bigint:true})))throw Error(unsafeFile);
    const bytes=Buffer.alloc(file.bytes+1);
    let offset=0;
    while(offset<bytes.length){
      requireCurrent();
      const result=await handle.read(bytes,offset,bytes.length-offset,offset);
      if(!result.bytesRead)break;
      offset+=result.bytesRead;
    }
    if(offset!==file.bytes||!stableFile(file.entry,await handle.stat({bigint:true}))||
      !stableFile(file.entry,await lstat(full,{bigint:true}))||!samePath(await realpath(full),full)||
      !samePath(await filePath(),full))throw Error(unsafeFile);
    await assertRoot(grant);
    const text=new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(0,offset));
    if(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text))throw Error(unsafeFile);
    return text;
  }catch{requireCurrent();throw Error(unsafeFile);}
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
    return {...(grant.gitMarker?{source:"git" as const}:grant.directories?
      {source:"folder-scoped" as const,directories:grant.directories.map(d=>d.parts.join("/"))}:{}),
      label:basename(grant.root).replace(/[\x00-\x1f\x7f]/g," "),expiresAt:new Date(grant.expires).toISOString(),
      files:grant.files.map(({id,name,bytes})=>({id,name,bytes}))};
  }
  status(owner:number,raw:unknown):AIProjectFolderView|null{
    const id=this.validate(raw);this.cleanup();
    const grant=this.grants.get(id);
    return grant?.owner===owner?this.info(grant):null;
  }
  async choose(owner:number,raw:unknown,pick:()=>Promise<string|null>,
    pickScope?:((root:string)=>Promise<string[]|null>)|ScopedPicker):Promise<AIProjectFolderView|null>{
    const id=this.validate(raw);this.cleanup();
    if(this.choosing.has(id))throw Error("已打开文件夹选择器。");
    if(this.choosing.size>=maxActiveGrants||(!this.grants.has(id)&&this.grants.size>=maxActiveGrants))
      throw Error("本机文件夹授权已达上限，请先撤销不用的授权。");
    const pickState={owner};
    this.choosing.set(id,pickState);
    const requireCurrent=()=>{
      if(this.choosing.get(id)!==pickState||!this.active(id))throw Error(noGrant);
    };
    try{
      const dir=await pick();
      if(!dir)return this.status(owner,id);
      requireCurrent();
      let scanned;
      try{
        scanned=typeof pickScope==="function"?await selectGitFiles(dir,root=>{
          requireCurrent();
          return pickScope(root);
        }):await scanSelectedRoot(dir,requireCurrent,pickScope?.pickDirectories);
      }catch(error){
        if(pickScope&&(error as NodeJS.ErrnoException).code)
          throw Error(typeof pickScope==="function"?gitSelectionInvalid:directoryInvalid);
        throw error;
      }
      if(!scanned)return this.status(owner,id);
      requireCurrent();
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
      const requireCurrent=()=>{
        if(!this.active(id)||this.grants.get(id)!==grant||grant.expires<=this.now())throw Error(noGrant);
      };
      const text=await readScopedFile(grant,file,requireCurrent);
      requireCurrent();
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
