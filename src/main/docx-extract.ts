import {constants} from "node:fs";
import {lstat,open,realpath} from "node:fs/promises";
import {basename,extname} from "node:path";
import {fromBuffer,type ZipFile,type Entry} from "yauzl";
import {SaxesParser} from "saxes";

const ARCHIVE_MAX=12*1024*1024, XML_MAX=4*1024*1024, TEXT_MAX=2*1024*1024, ENTRIES_MAX=1500;
const wordNamespaces=new Set([
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
]);

function getDocumentXml(archive:Buffer):Promise<Buffer>{
  return new Promise((resolve,reject)=>{
    fromBuffer(archive,{lazyEntries:true,autoClose:false,validateEntrySizes:true,strictFileNames:true},(error,zip)=>{
      if(error){reject(error);return;}
      let contentTypes=false,doc:Entry|undefined,finished=false;
      const finish=(error?:unknown,data?:Buffer)=>{
        if(finished)return;
        finished=true;
        zip.close();
        if(error||!data)reject(error??Error("Missing DOCX document"));
        else resolve(data);
      };
      zip.on("error",finish);
      if(zip.entryCount<1||zip.entryCount>ENTRIES_MAX){finish(Error("Too many DOCX parts"));return;}
      zip.on("entry",(entry:Entry)=>{
        if(entry.fileName==="[Content_Types].xml"){
          if(contentTypes){finish(Error("Duplicate DOCX content types"));return;}
          contentTypes=true;
        }
        if(entry.fileName==="word/document.xml"){
          if(doc||entry.uncompressedSize<1||entry.uncompressedSize>XML_MAX||
            (entry.generalPurposeBitFlag&1)!==0){
            finish(Error("Unsupported DOCX document entry"));return;
          }
          doc=entry;
        }
        zip.readEntry();
      });
      zip.once("end",()=>{
        if(!contentTypes||!doc){finish(Error("Missing DOCX package or document"));return;}
        readEntry(zip,doc).then(data=>finish(undefined,data),finish);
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
    if(used>XML_MAX)throw Error("DOCX document exceeds its extraction limit");
    chunks.push(part);
  }
  if(used!==entry.uncompressedSize)throw Error("Truncated DOCX XML");
  return Buffer.concat(chunks,used);
}

async function extractDocxText(archive:Buffer):Promise<string>{
  const xml=new TextDecoder("utf-8",{fatal:true}).decode(await getDocumentXml(archive));
  const parser=new SaxesParser({xmlns:true});
  const result:string[]=[];
  let size=0,depth=0,body=0,text=0,skip=0;
  const append=(value:string)=>{
    size+=Buffer.byteLength(value);
    if(size>TEXT_MAX)throw Error("Word正文超过 2 MiB。");
    result.push(value);
  };
  parser.on("doctype",()=>{throw Error("DOCX 文档不支持 DTD。");});
  parser.on("error",()=>{throw Error("DOCX 正文 XML 不完整或格式不受支持。");});
  parser.on("opentag",tag=>{
    if(++depth>128)throw Error("DOCX 正文结构过深。");
    const word=wordNamespaces.has(tag.uri);
    if(depth===1&&(!word||tag.local!=="document"))throw Error("不是受支持的 Word 正文。");
    if(word&&depth===2&&tag.local==="body"){body=depth;return;}
    if(!body||!word||skip)return;
    if(["del","moveFrom"].includes(tag.local)){skip=depth;return;}
    if(tag.local==="t")text=depth;
    if(tag.local==="tab")append("\t");
    if(tag.local==="br"||tag.local==="cr")append("\n");
  });
  parser.on("text",value=>{if(text&&!skip&&body)append(value);});
  parser.on("cdata",value=>{if(text&&!skip&&body)append(value);});
  parser.on("closetag",tag=>{
    if(skip===depth)skip=0;
    if(text===depth)text=0;
    if(body===depth)body=0;
    if(body&&!skip&&wordNamespaces.has(tag.uri)&&tag.local==="p")append("\n");
    depth--;
  });
  parser.write(xml).close();
  const extracted=result.join("").trim();
  if(!extracted||extracted.includes("\0"))throw Error("Word 文件没有可检索的正文。");
  return extracted;
}

/** Reads only the selected archive; never launches Office or follows its relationships. */
export async function readSelectedKnowledgeDocx(path:string){
  if(extname(path).toLowerCase()!==".docx")throw Error("请选择未加密的 DOCX 文件。");
  const before=await lstat(path);
  if(!before.isFile()||before.size<1||before.size>ARCHIVE_MAX)
    throw Error("只支持不超过 12 MiB 的普通 DOCX 文件。");
  const canonical=await realpath(path);
  const flags=constants.O_RDONLY|(process.platform==="win32"?0:constants.O_NOFOLLOW|constants.O_NONBLOCK);
  const file=await open(canonical,flags);
  let archive:Buffer;
  try{
    const current=await file.stat();
    const matches=(entry:typeof current)=>entry.isFile()&&entry.dev===before.dev&&entry.ino===before.ino&&
      entry.size===before.size&&entry.ctimeMs===before.ctimeMs&&entry.mtimeMs===before.mtimeMs;
    if(!matches(current))throw Error("所选 DOCX 已变化。");
    archive=Buffer.alloc(current.size);
    let used=0;
    while(used<archive.length){
      const {bytesRead}=await file.read(archive,used,archive.length-used,used);
      if(!bytesRead)throw Error("所选 DOCX 已变化。");
      used+=bytesRead;
    }
    if(!matches(await file.stat())||!matches(await lstat(path)))throw Error("所选 DOCX 已变化。");
  }finally{await file.close();}
  try{
    return {sourcePath:canonical,title:basename(canonical).slice(0,255),
      format:"docx" as const,text:await extractDocxText(archive)};
  }catch{
    throw Error("无法提取 Word 正文。请确认文件未加密，正文可选中，且未超出导入上限。");
  }
}
