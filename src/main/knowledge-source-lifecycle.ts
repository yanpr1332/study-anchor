import {readOcrPdf} from "./pdf-ocr";
import {readOcrImage} from "./local-ocr";
import {isOwnedNoteSource} from "../shared/quick-capture-model";
import {createHash} from "node:crypto";
import {basename} from "node:path";
import {realpath} from "node:fs/promises";
import {readSelectedKnowledgeFile} from "./knowledge-import";
import type {KnowledgeStore} from "./knowledge-store";
import {requireKnowledgeId,type KnowledgeBatchImportResult,
  type KnowledgeSourceAuditEntry,type KnowledgeSourceRefreshRequest,
  type KnowledgeSourceRelinkResult,type KnowledgeSourceRefreshResult} from "../shared/knowledge-model";

export const MAX_KNOWLEDGE_BATCH_FILES=20;
type Source=Awaited<ReturnType<typeof readSelectedKnowledgeFile>>;
export type KnowledgeFileReader=(path:string)=>Promise<Source>;
type InspectableSource=Source|Awaited<ReturnType<typeof readOcrImage>>|Awaited<ReturnType<typeof readOcrPdf>>;

function isOcrSource(format:string):boolean{
  return format==="ocr-image"||format==="ocr-pdf";
}

function inspectSource(path:string,format:string,reader:KnowledgeFileReader):Promise<InspectableSource>{
  if(format==="ocr-image")return readOcrImage(path);
  if(format==="ocr-pdf")return readOcrPdf(path);
  return reader(path);
}

/** Never pass Renderer-supplied paths here: input paths come solely from a
 * native Electron open-file dialog or from previously imported store records. */
function requireNativeSelection(raw:unknown):string[]{
  if(!Array.isArray(raw)||raw.length<1||raw.length>MAX_KNOWLEDGE_BATCH_FILES||
    raw.some(v=>typeof v!=="string"||!v||v.length>4096))
    throw Error("Select 1–20 knowledge files using the native picker");
  return raw as string[];
}
function requireSourceIds(raw:unknown):string[]{
  if(!Array.isArray(raw)||raw.length<1||raw.length>MAX_KNOWLEDGE_BATCH_FILES)
    throw Error("Choose 1–20 imported documents to check");
  const ids=raw.map(requireKnowledgeId);
  if(new Set(ids).size!==ids.length)
    throw Error("Duplicate document identifiers are not allowed");
  return ids;
}
function safeReason(error:unknown):string{
  const code=error&&typeof error==="object"&&"code" in error?
    (error as {code?:unknown}).code:null;
  if(code==="ENOENT"||code==="ENOTDIR")return "源文件不存在或已移动";
  if(code==="EPERM"||code==="EACCES")return "无法读取源文件（权限不足）";
  return "源文件不可安全读取或格式/大小不符合要求";
}
function sourceDigest(source:InspectableSource):string{
  if(source.format==="docx")return source.originalFileHash;
  return indexedDigest(source);
}
function indexedDigest(source:{fileHash:string}|{text:string}):string{
  return "fileHash" in source?source.fileHash:
    createHash("sha256").update(source.text.replace(/\r\n/g,"\n")).digest("hex");
}
function importSource(store:KnowledgeStore,source:Source){
  return "pages" in source?store.importPaged(source):store.importText(source);
}
function validateExistingSource(
  source:{sourcePath:string;format:string},expected:{sourcePath:string;format:string}
):void{
  // Prevent a previously trusted path being redirected to another file by
  // symlink changes, including changed parent directory resolution.
  if(source.sourcePath!==expected.sourcePath||source.format!==expected.format)
    throw Error("Previously imported source path or format changed");
}

/** Fault isolation per picked file. One unreadable source must not discard
 * successfully imported siblings. Limits are checked BEFORE any IO. */
export async function importPickedKnowledgeFiles(
  store:KnowledgeStore,raw:unknown,reader:KnowledgeFileReader=readSelectedKnowledgeFile,
):Promise<KnowledgeBatchImportResult>{
  const paths=requireNativeSelection(raw),seen=new Set<string>();
  const items:KnowledgeBatchImportResult["items"]=[];
  for(const path of paths){
    const title=basename(path).slice(0,255);
    try{
      const source=await reader(path);
      if(seen.has(source.sourcePath)){
        items.push({title:source.title,status:"duplicate"});
        continue;
      }
      seen.add(source.sourcePath);
      const result=importSource(store,source);
      const status=result.changed?
        (result.document.revision===1?"added":"updated"):"unchanged";
      items.push({title:result.document.title,status,
        documentId:result.document.id});
    }catch(error){
      items.push({title,status:"failed",reason:safeReason(error)});
    }
  }
  return {selected:paths.length,items};
}

/** The user chooses the replacement in a native dialog, never by IPC path.
 * This restores provenance only; matching content retains its original index,
 * citations, links, profile data, and revision. */
export async function relinkPickedKnowledgeSource(
  store:KnowledgeStore,input:unknown,pick:()=>Promise<string|null>,
  reader:KnowledgeFileReader=readSelectedKnowledgeFile,
):Promise<KnowledgeSourceRelinkResult>{
  if(!input||typeof input!=="object"||Array.isArray(input))throw Error("无效的资料定位请求。");
  const raw=input as Record<string,unknown>;
  if(Object.keys(raw).sort().join(",")!=="documentId,expectedRevision"||
    typeof raw.expectedRevision!=="number"||!Number.isSafeInteger(raw.expectedRevision)||raw.expectedRevision<1)
    throw Error("无效的资料定位请求。");
  const doc=store.getDocument(requireKnowledgeId(raw.documentId));
  if(doc.sourceKind==="web-excerpt")throw Error("网页摘录没有外部文件，不会访问网页。");
  if(isOwnedNoteSource(doc.sourcePath))throw Error("本机笔记没有外部源文件。");
  const originalHash=doc.format==="docx"?store.docxOriginalFileHash(doc.id):null;
  if(doc.format==="docx"&&!originalHash)
    throw Error("这份旧 Word 资料没有原件指纹，不能校验原文件。请在原位置重新导入，或在新位置另行导入。");
  if(doc.revision!==raw.expectedRevision)throw Error("资料已有新版本，请重新检查。");
  const path=await pick();
  if(!path)return "cancelled";
  const [selected]=requireNativeSelection([path]);
  let replacement:InspectableSource;
  try{
    // Compare the resolution before and after our bounded, read-only scan.
    const expectedPath=isOcrSource(doc.format)?await realpath(selected):null;
    replacement=await inspectSource(selected,doc.format,reader);
    if(expectedPath!==null&&replacement.sourcePath!==expectedPath)
      throw Error("Selected source path changed during inspection");
  }catch(error){throw Error(safeReason(error));}
  if(replacement.format!==doc.format||indexedDigest(replacement)!==doc.contentHash||
    (originalHash!==null&&sourceDigest(replacement)!==originalHash)){
    const reason="所选文件的格式或内容与当前快照不一致，原有资料未更改。";
    throw Error(isOcrSource(doc.format)?reason+"如需导入变化后的扫描件，请使用本机识字入口。":reason);
  }
  const current=store.getDocument(doc.id);
  if(current.sourcePath!==doc.sourcePath||current.revision!==doc.revision||current.contentHash!==doc.contentHash)
    throw Error("资料在定位期间已变化，请重新检查后再试。");
  return store.relinkVerifiedSource(doc,replacement.sourcePath,originalHash);
}

/** Only explicitly selected previously imported document IDs can be scanned.
 * This is a read-only operation: it does NOT change SQLite, cards, or vectors. */
export async function auditKnowledgeSources(
  store:KnowledgeStore,raw:unknown,reader:KnowledgeFileReader=readSelectedKnowledgeFile,
):Promise<KnowledgeSourceAuditEntry[]>{
  const ids=requireSourceIds(raw);
  const results:KnowledgeSourceAuditEntry[]=[];
  for(const id of ids){
    const doc=store.getDocument(id); // An arbitrary path cannot be provided.
    const originalHash=doc.format==="docx"?store.docxOriginalFileHash(doc.id):null;
    const entry:KnowledgeSourceAuditEntry={
      documentId:doc.id,title:doc.title,revision:doc.revision,status:"unreadable",
      ...(doc.format==="docx"&&!originalHash?{relinkUnsupported:true}:{}),
      ...(isOcrSource(doc.format)?{refreshUnsupported:true}:{}),
    };
    if(doc.sourceKind==="web-excerpt"){
      results.push({...entry,status:"web-excerpt"});
      continue;
    }
    if(isOwnedNoteSource(doc.sourcePath)){
      results.push({...entry,status:"local-note"});
      continue;
    }
    try{
      const source=await inspectSource(doc.sourcePath,doc.format,reader);
      validateExistingSource(source,doc);
      const latest=store.getDocument(id);
      if(latest.sourcePath!==doc.sourcePath||latest.revision!==doc.revision||latest.contentHash!==doc.contentHash||
        (doc.format==="docx"&&store.docxOriginalFileHash(doc.id)!==originalHash)){
        entry.status="stale";
      }else{
        const hash=sourceDigest(source);
        entry.status=(originalHash===null?indexedDigest(source)===doc.contentHash
          :hash===originalHash&&indexedDigest(source)===doc.contentHash)?"unchanged":"changed";
        if(entry.status==="changed"&&!entry.refreshUnsupported)entry.observedHash=hash;
      }
    }catch(error){
      const code=error&&typeof error==="object"&&"code" in error?
        (error as {code?:unknown}).code:null;
      entry.status=code==="ENOENT"||code==="ENOTDIR"?"missing":"unreadable";
    }
    results.push(entry);
  }
  return results;
}

export function parseSourceRefreshRequests(raw:unknown):KnowledgeSourceRefreshRequest[]{
  if(!Array.isArray(raw)||raw.length<1||raw.length>MAX_KNOWLEDGE_BATCH_FILES)
    throw Error("Choose 1–20 audited source changes to refresh");
  const ids=new Set<string>();
  return raw.map(item=>{
    if(!item||typeof item!=="object"||Array.isArray(item))
      throw Error("Invalid source refresh request");
    const v=item as Record<string,unknown>;
    if(Object.keys(v).sort().join(",")!=="documentId,expectedRevision,observedHash"||
      !Number.isSafeInteger(v.expectedRevision)||(v.expectedRevision as number)<1||
      typeof v.observedHash!=="string"||!/^[a-f0-9]{64}$/.test(v.observedHash))
      throw Error("Invalid source refresh request");
    const documentId=requireKnowledgeId(v.documentId);
    if(ids.has(documentId))throw Error("Duplicate refresh documents");
    ids.add(documentId);
    return {documentId,expectedRevision:v.expectedRevision as number,
      observedHash:v.observedHash as string};
  });
}

/** Commit only when both the document revision and exactly the checked disk
 * bytes still match the audit. Reads and imports are serial & individually
 * isolated; failures preserve previously indexed snapshots. */
export async function refreshAuditedKnowledgeSources(
  store:KnowledgeStore,raw:unknown,reader:KnowledgeFileReader=readSelectedKnowledgeFile,
):Promise<KnowledgeSourceRefreshResult>{
  const requests=parseSourceRefreshRequests(raw);
  const items:KnowledgeSourceRefreshResult["items"]=[];
  for(const request of requests){
    let title="已导入资料";
    try{
      const doc=store.getDocument(request.documentId);
      title=doc.title;
      if(doc.sourceKind==="web-excerpt"){
        items.push({documentId:doc.id,title,status:"failed",reason:"网页摘录是本机快照，不访问原网页"});
        continue;
      }
      if(isOwnedNoteSource(doc.sourcePath)){
        items.push({documentId:doc.id,title,status:"failed",reason:"本机笔记没有外部源文件"});
        continue;
      }
      if(isOcrSource(doc.format)){
        items.push({documentId:doc.id,title,status:"failed",reason:"扫描件需要通过本机识字入口重新识别。"});
        continue;
      }
      if(doc.revision!==request.expectedRevision)
        throw Error("Document changed after audit");
      const originalHash=doc.format==="docx"?store.docxOriginalFileHash(doc.id):null;
      const source=await reader(doc.sourcePath);
      validateExistingSource(source,doc);
      if(sourceDigest(source)!==request.observedHash)
        throw Error("Source changed after audit");
      const current=store.getDocument(request.documentId);
      if(current.sourcePath!==doc.sourcePath||current.revision!==request.expectedRevision||
        current.contentHash!==doc.contentHash||
        (doc.format==="docx"&&store.docxOriginalFileHash(doc.id)!==originalHash))
        throw Error("Document changed during refresh");
      const result=importSource(store,source);
      items.push({documentId:doc.id,title:result.document.title,
        status:result.changed?"updated":"unchanged"});
    }catch(error){
      // Avoid echoing source path, raw file names, parser data or stack traces.
      items.push({documentId:request.documentId,title,status:"failed",
        reason:error instanceof Error && /after audit|during refresh/.test(error.message)?
          "源文件或本地资料在检查后已变化，请重新检查":safeReason(error)});
    }
  }
  return {items};
}
