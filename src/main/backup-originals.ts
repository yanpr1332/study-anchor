import {lstat, mkdir, realpath, writeFile} from "node:fs/promises";
import {basename, extname, join, resolve} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {localAbsolute, mediaSha256, readBounded} from "./local-media-io";

export const ORIGINALS_DIRECTORY="knowledge-originals";
export const ORIGINAL_EXTENSIONS=["pdf","md","markdown","txt","html","htm","tex","latex","docx","pptx","png","jpg","jpeg","srt","vtt"] as const;
export const MAX_ORIGINALS=20;
const MAX_FILE_BYTES=32*1024*1024, MAX_TOTAL_BYTES=128*1024*1024;
export type OriginalRecord={name:string; bytes:number; sha256:string};

function allowedExtension(name:string):boolean{
  return ORIGINAL_EXTENSIONS.some(extension=>extname(name).toLowerCase()==="."+extension);
}
function validName(name:string):boolean{
  return name.length<=110 && /^\d{2}-[\p{L}\p{M}\p{N}_. -]+\.[a-z0-9]+$/u.test(name) && allowedExtension(name);
}
export function parseOriginalInventory(value:unknown):OriginalRecord[]{
  if(!Array.isArray(value)||value.length<1||value.length>MAX_ORIGINALS)
    throw Error("备份原件清单为空或超过数量上限。");
  const names=new Set<string>();
  let total=0;
  return value.map((row:unknown,index)=>{
    if(!row||typeof row!=="object"||Array.isArray(row))
      throw Error("备份原件清单格式无效。");
    const {name,bytes,sha256}=row as Partial<OriginalRecord>;
    if(typeof name!=="string"||!validName(name)||!name.startsWith(String(index+1).padStart(2,"0")+"-")||
       typeof bytes!=="number"||!Number.isSafeInteger(bytes)||bytes<1||bytes>MAX_FILE_BYTES||
       typeof sha256!=="string"||!(/^[a-f0-9]{64}$/).test(sha256)||names.has(name.toLowerCase()))
      throw Error("备份原件清单格式无效或超过大小上限。");
    names.add(name.toLowerCase());
    total+=bytes;
    if(total>MAX_TOTAL_BYTES)throw Error("备份原件总大小超过 128 MiB。");
    return {name,bytes,sha256};
  });
}
async function ordinaryFile(path:string,limit:number):Promise<Buffer>{
  const info=await lstat(path);
  if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1)
    throw Error("仅支持普通的本机文件，不会备份链接。");
  return readBounded(path,limit);
}
export async function backupSelectedOriginals(folder:string, selected:readonly string[]):Promise<OriginalRecord[]>{
  if(selected.length<1||selected.length>MAX_ORIGINALS||new Set(selected).size!==selected.length)
    throw Error("每次只能选择 1–20 份不同的知识库原件。");
  const canonical:string[]=[];
  for(const path of selected){
    if(!localAbsolute(path)||resolve(path)!==path||!allowedExtension(path))
      throw Error("只能添加知识库已导入的本机原件。");
    const item=await lstat(path);
    if(!item.isFile()||item.isSymbolicLink()||item.nlink!==1)
      throw Error("仅支持普通的本机文件，不会备份链接。");
    // Match the exact canonical path persisted by the production importer.
    // A native Windows picker can return the same file with different casing.
    const actual=await realpath(path);
    if(!localAbsolute(actual)||!allowedExtension(actual)||canonical.includes(actual))
      throw Error("请选择不同的本机知识库原件。");
    canonical.push(actual);
  }
  const db=new DatabaseSync(join(folder,"knowledge.sqlite"),{readOnly:true});
  try{
    const lookup=db.prepare("SELECT 1 FROM knowledge_documents WHERE source_path=?");
    if(canonical.some(path=>!lookup.get(path)))
      throw Error("只能添加知识库已导入的本机原件。请选择清单中原路径对应的文件。");
  }finally{db.close();}
  const target=join(folder,ORIGINALS_DIRECTORY);
  await mkdir(target,{mode:0o700});
  const records:OriginalRecord[]=[];
  let remaining=MAX_TOTAL_BYTES;
  for(const [index,path] of canonical.entries()){
    const part=extname(path), stem=basename(path,part).normalize("NFC").replace(/[^\p{L}\p{M}\p{N}_. -]/gu,"_");
    const short=Array.from(stem).slice(0,40).join("").trim()||"original";
    const name=String(index+1).padStart(2,"0")+"-"+short+part.toLowerCase();
    const bytes=await ordinaryFile(path,Math.min(MAX_FILE_BYTES,remaining));
    remaining-=bytes.length;
    await writeFile(join(target,name),bytes,{flag:"wx",mode:0o600});
    records.push({name,bytes:bytes.length,sha256:mediaSha256(bytes)});
  }
  return parseOriginalInventory(records);
}

export async function verifyOrCopyOriginals(folder:string, records:readonly OriginalRecord[], destination?:string):Promise<void>{
  if(!records.length)return;
  const root=await realpath(folder), managed=join(root,ORIGINALS_DIRECTORY);
  const stat=await lstat(managed);
  if(!stat.isDirectory()||stat.isSymbolicLink()||await realpath(managed)!==managed)
    throw Error("原件目录不是备份中的普通目录。");
  const target=destination===undefined?undefined:join(destination,ORIGINALS_DIRECTORY);
  if(target)await mkdir(target,{mode:0o700});
  for(const {name,bytes,sha256} of records){
    // Re-validate names before any filesystem operation, even for direct callers.
    if(!validName(name))throw Error("备份原件名称无效。");
    const content=await ordinaryFile(join(managed,name),bytes);
    if(content.length!==bytes||mediaSha256(content)!==sha256)
      throw Error("备份原件校验失败，未恢复任何数据。");
    if(target)await writeFile(join(target,name),content,{flag:"wx",mode:0o600});
  }
}
