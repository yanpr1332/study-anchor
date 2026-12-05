import {extname,resolve} from "node:path";
import {writeFile} from "node:fs/promises";
import {requireKnowledgeId,type KnowledgeSnapshot} from "../shared/knowledge-model";
import {correctedTranscript,type TranscriptFormat} from "../shared/timed-transcript";
import {MAX_KNOWLEDGE_FILE_BYTES} from "./knowledge-import";

type ExportExtension="md"|"txt"|TranscriptFormat;
export type KnowledgeTextExportPick={defaultPath:string;extension:ExportExtension};
interface TextExportHost {
  get:(id:string)=>KnowledgeSnapshot;
  pick:(options:KnowledgeTextExportPick)=>Promise<string|null>;
}

function filename(title:string,extension:ExportExtension,suffix=""):string{
  const name=title.replace(/\.(?:md|markdown|txt|srt|vtt)$/iu,"")
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f]/gu,"_").trim().slice(0,70).replace(/[. ]+$/u,"");
  const reserved=/^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/iu.test(name);
  return (!name||reserved?"study-anchor-note":name)+suffix+"."+extension;
}

export async function exportKnowledgeText(input:unknown,host:TextExportHost):Promise<{saved:boolean}>{
  if(!input||typeof input!=="object"||Array.isArray(input))throw Error("无效的资料导出请求。");
  const raw=input as Record<string,unknown>;
  if(Object.keys(raw).sort().join(",")!=="expectedRevision,id"||
    typeof raw.expectedRevision!=="number"||!Number.isSafeInteger(raw.expectedRevision)||raw.expectedRevision<1)
    throw Error("无效的资料导出请求。");
  const id=requireKnowledgeId(raw.id),snapshot=host.get(id);
  if(snapshot.revision!==raw.expectedRevision)throw Error("资料版本已变化，请重新打开后导出。");
  if(snapshot.format!=="text"&&snapshot.format!=="markdown")
    throw Error("仅支持导出本机 Markdown 或纯文本资料。");
  const extension=snapshot.format==="markdown"?"md":"txt";
  if(!snapshot.text.trim()||snapshot.text.includes("\0")||Buffer.byteLength(snapshot.text)>MAX_KNOWLEDGE_FILE_BYTES)
    throw Error("资料不是可导出的 UTF-8 文本，或超过 2 MiB。");
  const output=snapshot.sourceKind==="web-excerpt"&&snapshot.sourceUrl?
    "来源："+snapshot.sourceUrl+"\n\n"+snapshot.text:snapshot.text;
  return saveCopy(snapshot,output,extension,host);
}

export async function exportCorrectedTranscript(input:unknown,host:TextExportHost):Promise<{saved:boolean}>{
  if(!input||typeof input!=="object"||Array.isArray(input))throw Error("无效的字幕校正请求。");
  const raw=input as Record<string,unknown>;
  if(Object.keys(raw).sort().join(",")!=="edits,expectedRevision,id"||
    typeof raw.expectedRevision!=="number"||!Number.isSafeInteger(raw.expectedRevision)||raw.expectedRevision<1)
    throw Error("无效的字幕校正请求。");
  const snapshot=host.get(requireKnowledgeId(raw.id));
  if(snapshot.revision!==raw.expectedRevision)throw Error("资料版本已变化，请重新打开后导出。");
  if(snapshot.format!=="srt"&&snapshot.format!=="vtt")throw Error("仅支持校正 SRT 或 WebVTT 字幕。");
  const output=correctedTranscript(snapshot.text,snapshot.format,raw.edits);
  return saveCopy(snapshot,output,snapshot.format,host,"-corrected");
}

async function saveCopy(snapshot:KnowledgeSnapshot,text:string,extension:ExportExtension,
  host:TextExportHost,suffix=""):Promise<{saved:boolean}>{
  const path=await host.pick({defaultPath:filename(snapshot.title,extension,suffix),extension});
  if(!path)return {saved:false};
  const allowed=extension==="md"?[".md",".markdown"]:["."+extension];
  if(!allowed.includes(extname(path).toLowerCase()))throw Error("导出文件扩展名与资料格式不一致。");
  const samePath=(a:string,b:string)=>{
    const left=resolve(a),right=resolve(b);
    return process.platform==="win32"?left.toLowerCase()===right.toLowerCase():left===right;
  };
  if((extension==="srt"||extension==="vtt")&&samePath(path,snapshot.sourcePath))
    throw Error("不能保存到原始字幕路径，请选择新的副本路径。");
  const latest=host.get(snapshot.id);
  if(latest.revision!==snapshot.revision||latest.contentHash!==snapshot.contentHash||latest.format!==snapshot.format)
    throw Error("资料版本已变化，请重新打开后导出。");
  try{
    await writeFile(path,text,{encoding:"utf8",flag:"wx",mode:0o600});
  }catch(error){
    if((error as NodeJS.ErrnoException).code==="EEXIST")throw Error("导出不会覆盖已有文件，请选择一个新文件名。");
    throw Error("未能保存资料，请检查目标位置是否可写。");
  }
  return {saved:true};
}
