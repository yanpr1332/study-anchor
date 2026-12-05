import {createHash} from "node:crypto";
import {basename} from "node:path";
import {SaxesParser,type SaxesTagNS} from "saxes";
import {OFFICE_TEXT_MAX,readPickedOfficeArchive,withOfficeParts} from "./office-package";

const presentation=new Set([
  "http://schemas.openxmlformats.org/presentationml/2006/main",
  "http://purl.oclc.org/ooxml/presentationml/main",
]);
const drawing=new Set([
  "http://schemas.openxmlformats.org/drawingml/2006/main",
  "http://purl.oclc.org/ooxml/drawingml/main",
]);
const officeRels=new Set([
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  "http://purl.oclc.org/ooxml/officeDocument/relationships",
]);
const packageRels="http://schemas.openxmlformats.org/package/2006/relationships";
const mainPart="ppt/presentation.xml",relsPart="ppt/_rels/presentation.xml.rels";
const slidePart=/^ppt\/slides\/slide[1-9]\d{0,5}\.xml$/u;
const MAX_SLIDES=120;
const attr=(tag:SaxesTagNS,local:string,uri="")=>
  Object.values(tag.attributes).find(a=>a.local===local&&a.uri===uri)?.value;

function withXml(xml:string,opened:(tag:SaxesTagNS,depth:number)=>void,
  closed?:(tag:SaxesTagNS,depth:number)=>void,body?:(value:string)=>void):void{
  const parser=new SaxesParser({xmlns:true});
  let depth=0;
  parser.on("doctype",()=>{throw Error("Unsupported Office DTD");});
  parser.on("error",()=>{throw Error("Invalid Office XML");});
  parser.on("opentag",tag=>{if(++depth>128)throw Error("Office XML is too deep");opened(tag,depth);});
  parser.on("closetag",tag=>{closed?.(tag,depth);depth--;});
  if(body){parser.on("text",body);parser.on("cdata",body);}
  parser.write(xml).close();
}

function findOrderedSlides(main:string,rels:string):string[]{
  const ids:string[]=[];
  let insideList=false;
  withXml(main,(tag,depth)=>{
    if(depth===1&&(!presentation.has(tag.uri)||tag.local!=="presentation"))throw Error("Invalid presentation");
    if(depth===2)insideList=presentation.has(tag.uri)&&tag.local==="sldIdLst";
    if(depth!==3||!insideList||!presentation.has(tag.uri)||tag.local!=="sldId")return;
    const id=Object.values(tag.attributes).find(a=>a.local==="id"&&officeRels.has(a.uri))?.value;
    if(!id||ids.includes(id)||ids.length>=MAX_SLIDES)throw Error("Invalid PPTX slide list");
    ids.push(id);
  });

  const mapped=new Map<string,string>();
  const wanted=new Set(ids);
  withXml(rels,(tag,depth)=>{
    if(depth===1&&(tag.uri!==packageRels||tag.local!=="Relationships"))throw Error("Invalid presentation relationships");
    if(depth!==2||tag.uri!==packageRels||tag.local!=="Relationship")return;
    const id=attr(tag,"Id");
    if(!id||!wanted.has(id))return;
    const type=attr(tag,"Type"),mode=attr(tag,"TargetMode"),target=attr(tag,"Target")??"";
    if(mapped.has(id)||![...officeRels].some(base=>type===base+"/slide")||(mode&&mode!=="Internal"))
      throw Error("Unsupported slide relationship");
    const key=target.startsWith("/")?target.slice(1):"ppt/"+target;
    if(!slidePart.test(key))throw Error("Invalid slide part name");
    mapped.set(id,key);
  });
  if(!ids.length||mapped.size!==ids.length||new Set(mapped.values()).size!==ids.length)
    throw Error("Missing or duplicated PPTX slide parts");
  return ids.map(id=>mapped.get(id)!);
}

function extractSlide(xml:string):string{
  const result:string[]=[];
  let textDepth=0,size=0;
  const append=(value:string)=>{
    size+=Buffer.byteLength(value);
    if(size>OFFICE_TEXT_MAX)throw Error("Slide text exceeds its limit");
    result.push(value);
  };
  withXml(xml,(tag,depth)=>{
    if(depth===1&&(!presentation.has(tag.uri)||tag.local!=="sld"))throw Error("Invalid slide");
    if(!drawing.has(tag.uri))return;
    if(tag.local==="t")textDepth=depth;
    if(tag.local==="br")append("\n");
  },(tag,depth)=>{
    if(depth===textDepth)textDepth=0;
    if(drawing.has(tag.uri)&&tag.local==="p")append("\n");
  },value=>{if(textDepth)append(value);});
  const page=result.join("").trim();
  if(page.includes("\0"))throw Error("Invalid PPTX text");
  return page;
}

export async function readSelectedKnowledgePptx(path:string){
  const {sourcePath,archive}=await readPickedOfficeArchive(path,".pptx");
  try{
    const pages=await withOfficeParts(archive,name=>name===mainPart||name===relsPart||slidePart.test(name),
      async read=>{
        const order=findOrderedSlides(await read(mainPart),await read(relsPart));
        const result:string[]=[];
        let size=0;
        for(const part of order){
          const page=extractSlide(await read(part));
          size+=Buffer.byteLength(page);
          if(size>OFFICE_TEXT_MAX)throw Error("PPTX text exceeds 2 MiB");
          result.push(page); // Keep blank slides so later citations remain correct.
        }
        if(!result.some(Boolean))throw Error("PPTX contains no selectable slide text");
        return result;
      });
    return {sourcePath,title:basename(sourcePath).slice(0,255),format:"pptx" as const,
      byteLength:archive.length,fileHash:createHash("sha256").update(archive).digest("hex"),pages};
  }catch{throw Error("无法提取 PPTX 幻灯片文字。请确认文件未加密，有可选中的文字，且不超过 120 张。");}
}
