import {randomUUID} from "node:crypto";
import {constants,type Stats} from "node:fs";
import {lstat,open,opendir,realpath} from "node:fs/promises";
import {basename,extname,isAbsolute,join,relative,sep} from "node:path";
import {MAX_KNOWLEDGE_FILE_BYTES} from "./knowledge-import";
import type {KnowledgeStore} from "./knowledge-store";
import type {KnowledgeBatchImportResult,KnowledgeFolderPreview} from "../shared/knowledge-model";

const MAX_ENTRIES=2000,MAX_CANDIDATES=250,MAX_DEPTH=6,MAX_SELECTED=20,TTL=5*60_000;
type Entry={path:string;label:string;stat:Stats};
type Preview={id:string;root:string;rootStat:Stats;entries:Entry[];expires:number};
const sameFile=(a:Stats,b:Stats)=>a.dev===b.dev&&a.ino===b.ino;
const unchanged=(a:Stats,b:Stats)=>sameFile(a,b)&&a.size===b.size&&
  a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
function within(root:string,path:string):boolean{
  const rel=relative(root,path);
  return !!rel&&!isAbsolute(rel)&&rel!==".."&&!rel.startsWith(".."+sep);
}

async function scan(root:string){
  let scanned=0,truncated=false,unreadable=0;
  const entries:Entry[]=[];
  const walk=async(dir:string,depth:number):Promise<void>=>{
    if((await realpath(dir))!==dir)throw Error("Folder changed");
    const handle=await opendir(dir);
    for await(const entry of handle){
      if(++scanned>MAX_ENTRIES||entries.length>=MAX_CANDIDATES){truncated=true;break;}
      if(entry.name.startsWith(".")||entry.isSymbolicLink())continue;
      const path=join(dir,entry.name);
      if(!within(root,path)||path.length>4096)continue;
      if(entry.isDirectory()){
        if(depth>=MAX_DEPTH){truncated=true;continue;}
        try{await walk(path,depth+1);}catch{unreadable++;}
        if(scanned>=MAX_ENTRIES||entries.length>=MAX_CANDIDATES){truncated=true;break;}
        continue;
      }
      if(!entry.isFile()||![".md",".markdown"].includes(extname(entry.name).toLowerCase()))continue;
      try{
        const stat=await lstat(path);
        if(stat.isFile()&&stat.nlink===1&&(await realpath(path))===path&&
          stat.size>0&&stat.size<=MAX_KNOWLEDGE_FILE_BYTES)
          entries.push({path,label:relative(root,path).split(sep).join("/"),stat});
      }catch{unreadable++;}
    }
  };
  await walk(root,0);
  entries.sort((a,b)=>a.label.localeCompare(b.label));
  return {entries,truncated,unreadable};
}

async function readPreviewed(entry:Entry){
  const before=await lstat(entry.path);
  if(!before.isFile()||before.nlink!==1||!unchanged(entry.stat,before)||(await realpath(entry.path))!==entry.path)
    throw Error("File changed");
  const flags=constants.O_RDONLY|(process.platform==="win32"?0:constants.O_NOFOLLOW|constants.O_NONBLOCK);
  const file=await open(entry.path,flags);
  try{
    const stat=await file.stat();
    if(!stat.isFile()||stat.nlink!==1||!unchanged(before,stat))throw Error("File changed");
    const data=Buffer.alloc(stat.size+1);
    let used=0;
    while(used<data.length){
      const {bytesRead}=await file.read(data,used,data.length-used,used);
      if(!bytesRead)break;
      used+=bytesRead;
    }
    if(used!==stat.size||!unchanged(stat,await file.stat())||
      !unchanged(stat,await lstat(entry.path))||(await realpath(entry.path))!==entry.path)
      throw Error("File changed");
    const text=new TextDecoder("utf-8",{fatal:true}).decode(data.subarray(0,used));
    if(!text.trim()||text.includes("\0"))throw Error("Invalid Markdown text");
    return {sourcePath:entry.path,title:basename(entry.path).slice(0,255),text,format:"markdown" as const};
  }finally{await file.close();}
}

/** One preview per renderer window. Preview reads file metadata only; paths are
 * kept in Main and cannot be supplied back by the renderer. */
export class MarkdownFolderImport {
  private prepared:Preview|null=null;
  private generation=0;

  constructor(private clock=()=>Date.now()){}
  cancel():void{this.generation++;this.prepared=null;}

  async preview(pick:()=>Promise<string|null>):Promise<KnowledgeFolderPreview|null>{
    this.cancel();
    const generation=this.generation;
    const selected=await pick();
    if(!selected||generation!==this.generation)return null;
    try{
      if(!isAbsolute(selected)||selected.length>4096||!(await lstat(selected)).isDirectory())
        throw Error("Invalid picked folder");
      const root=await realpath(selected);
      const rootStat=await lstat(root);
      if(!rootStat.isDirectory())throw Error("Invalid folder");
      const {entries,truncated,unreadable}=await scan(root);
      if(generation!==this.generation)return null;
      const id=randomUUID();
      this.prepared={id,root,rootStat,entries,expires:this.clock()+TTL};
      return {id,entries:entries.map((entry,index)=>({index,label:entry.label,byteLength:entry.stat.size})),
        truncated,unreadable,maxSelected:MAX_SELECTED};
    }catch{throw Error("无法安全读取该笔记文件夹。请选择本机普通文件夹。");}
  }

  async confirm(raw:unknown,store:KnowledgeStore,isCurrent:()=>boolean):Promise<KnowledgeBatchImportResult>{
    if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("无效的笔记导入请求。");
    const {id,indices,...extra}=raw as Record<string,unknown>,p=this.prepared;
    if(Object.keys(extra).length||!p||id!==p.id||p.expires<=this.clock()||!isCurrent())
      throw Error("导入预览已失效，请重新选择文件夹。");
    if(!Array.isArray(indices)||!indices.length||indices.length>MAX_SELECTED||
      new Set(indices).size!==indices.length||
      indices.some(i=>!Number.isSafeInteger(i)||i<0||i>=p.entries.length))
      throw Error("仅可导入预览中勾选的笔记。");
    this.prepared=null;
    const generation=this.generation;
    const items:KnowledgeBatchImportResult["items"]=[];
    for(const index of indices){
      const entry=p.entries[index];
      try{
        if(generation!==this.generation||!isCurrent())throw Error("Window changed");
        if(!sameFile(p.rootStat,await lstat(p.root))||(await realpath(p.root))!==p.root||
          !within(p.root,entry.path))throw Error("Folder changed");
        const source=await readPreviewed(entry);
        if(generation!==this.generation||!isCurrent())throw Error("Window changed");
        const outcome=store.importText(source);
        items.push({title:entry.label,documentId:outcome.document.id,
          status:outcome.changed?(outcome.document.revision===1?"added":"updated"):"unchanged"});
      }catch{items.push({title:entry.label,status:"failed",reason:"文件已变化、不可读或不是有效的 UTF-8 Markdown。"});}
    }
    return {selected:indices.length,items};
  }
}
