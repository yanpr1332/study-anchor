import {createHash} from "node:crypto";
import {basename} from "node:path";
import {SaxesParser} from "saxes";
import {OFFICE_TEXT_MAX,readPickedOfficeArchive,withOfficeParts} from "./office-package";

const wordNamespaces=new Set([
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
]);

function extractDocxText(xml:string):string{
  const parser=new SaxesParser({xmlns:true});
  const result:string[]=[];
  let size=0,depth=0,body=0,text=0,skip=0;
  const append=(value:string)=>{
    size+=Buffer.byteLength(value);
    if(size>OFFICE_TEXT_MAX)throw Error("Word正文超过 2 MiB。");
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
  const {sourcePath,archive}=await readPickedOfficeArchive(path,".docx");
  try{
    return {sourcePath,title:basename(sourcePath).slice(0,255),format:"docx" as const,originalFileHash:createHash("sha256").update(archive).digest("hex"),
      text:await withOfficeParts(archive,name=>name==="word/document.xml",
        async read=>extractDocxText(await read("word/document.xml")))};
  }catch{
    throw Error("无法提取 Word 正文。请确认文件未加密，正文可选中，且未超出导入上限。");
  }
}
