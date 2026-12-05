import {constants} from "node:fs";
import {lstat,open,realpath} from "node:fs/promises";
import {extname} from "node:path";
import {fromBuffer,type ZipFile,type Entry} from "yauzl";

const ARCHIVE_MAX=12*1024*1024,PART_MAX=4*1024*1024,ENTRIES_MAX=1500;
export const OFFICE_TEXT_MAX=2*1024*1024;

/** Main only. Exact native-picked file and bounded, read-only archive access. */
export async function readPickedOfficeArchive(path:string,extension:".docx"|".pptx"){
  if(extname(path).toLowerCase()!==extension)throw Error("请选择当前格式的 Office 文件。");
  const before=await lstat(path);
  if(!before.isFile()||before.size<1||before.size>ARCHIVE_MAX)
    throw Error("只支持不超过 12 MiB 的普通 Office 文件。");
  const canonical=await realpath(path);
  const flags=constants.O_RDONLY|(process.platform==="win32"?0:constants.O_NOFOLLOW|constants.O_NONBLOCK);
  const file=await open(canonical,flags);
  try{
    const current=await file.stat();
    const matches=(entry:typeof current)=>entry.isFile()&&entry.dev===before.dev&&entry.ino===before.ino&&
      entry.size===before.size&&entry.ctimeMs===before.ctimeMs&&entry.mtimeMs===before.mtimeMs;
    if(!matches(current))throw Error("所选 Office 文件已变化。");
    const archive=Buffer.alloc(current.size);
    let used=0;
    while(used<archive.length){
      const {bytesRead}=await file.read(archive,used,archive.length-used,used);
      if(!bytesRead)throw Error("所选 Office 文件已变化。");
      used+=bytesRead;
    }
    if(!matches(await file.stat())||!matches(await lstat(path)))throw Error("所选 Office 文件已变化。");
    return {sourcePath:canonical,archive};
  }finally{await file.close();}
}

/** Enumerate the central directory, retain only callers' fixed in-package parts,
 * and never extract to disk. Every actual XML read has a per-part and total cap. */
export function withOfficeParts<T>(archive:Buffer,accept:(name:string)=>boolean,
  extract:(readXml:(name:string)=>Promise<string>)=>Promise<T>):Promise<T>{
  return new Promise((resolve,reject)=>{
    fromBuffer(archive,{lazyEntries:true,autoClose:false,validateEntrySizes:true,strictFileNames:true},(error,zip)=>{
      if(error){reject(error);return;}
      const parts=new Map<string,Entry>();
      let finished=false,total=0;
      const fail=(reason:unknown)=>{
        if(finished)return;
        finished=true;zip.close();reject(reason);
      };
      const readXml=async(name:string)=>{
        const entry=parts.get(name);
        if(!entry||entry.uncompressedSize<1||entry.uncompressedSize>PART_MAX||
          (entry.generalPurposeBitFlag&1)!==0)
          throw Error("Office part is missing, encrypted or too large");
        total+=entry.uncompressedSize;
        if(total>16*1024*1024)throw Error("Office XML exceeds its aggregate limit");
        return new TextDecoder("utf-8",{fatal:true}).decode(await readEntry(zip,entry));
      };
      zip.on("error",fail);
      if(zip.entryCount<1||zip.entryCount>ENTRIES_MAX){fail(Error("Too many Office parts"));return;}
      zip.on("entry",(entry:Entry)=>{
        if(entry.fileName==="[Content_Types].xml"||accept(entry.fileName)){
          if(parts.has(entry.fileName)){fail(Error("Duplicate Office part"));return;}
          parts.set(entry.fileName,entry);
        }
        zip.readEntry();
      });
      zip.once("end",()=>{
        if(!parts.has("[Content_Types].xml")){fail(Error("Missing Office manifest"));return;}
        extract(readXml).then(value=>{
          if(finished)return;
          finished=true;zip.close();resolve(value);
        },fail);
      });
      zip.readEntry();
    });
  });
}

async function readEntry(zip:ZipFile,entry:Entry):Promise<Buffer>{
  const stream=await new Promise<NodeJS.ReadableStream>((resolve,reject)=>
    zip.openReadStream(entry,(error,value)=>error?reject(error):resolve(value)));
  const chunks:Buffer[]=[];
  let used=0;
  for await(const chunk of stream){
    const part=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
    used+=part.length;
    if(used>entry.uncompressedSize||used>PART_MAX)throw Error("Office part exceeds its extraction limit");
    chunks.push(part);
  }
  if(used!==entry.uncompressedSize)throw Error("Truncated Office XML");
  return Buffer.concat(chunks,used);
}
