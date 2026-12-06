import {constants} from "node:fs";
import {lstat,open,writeFile} from "node:fs/promises";
import {basename,extname} from "node:path";
import {
  MAX_TASK_ATTACHMENT_BYTES,TASK_ATTACHMENT_ERRORS,taskAttachmentExtension,validateTaskAttachmentName,
} from "../shared/task-attachment-model";

/** Called with the native picker result, never a renderer-supplied path. */
export async function readPickedTaskAttachment(path:string,maxBytes=MAX_TASK_ATTACHMENT_BYTES,invalidFile:string=TASK_ATTACHMENT_ERRORS.file):Promise<{name:string;content:Uint8Array}>{
  const name=basename(path);
  validateTaskAttachmentName(name);
  const first=await lstat(path);
  if(!first.isFile()||first.size<1||first.size>maxBytes)
    throw Error(invalidFile);
  const file=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  try{
    const before=await file.stat();
    if(!before.isFile()||before.ino!==first.ino||before.dev!==first.dev||
       before.size!==first.size||before.mtimeMs!==first.mtimeMs)
      throw Error(TASK_ATTACHMENT_ERRORS.changed);
    const content=Buffer.alloc(before.size+1);
    let offset=0;
    while(offset<content.length){
      const {bytesRead}=await file.read(content,offset,content.length-offset,offset);
      if(bytesRead===0)break;
      offset+=bytesRead;
    }
    const after=await file.stat();
    if(offset!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs)
      throw Error(TASK_ATTACHMENT_ERRORS.changed);
    return {name,content:content.subarray(0,offset)};
  }finally{await file.close();}
}

/** The name extension and exclusive create prevent relabeling and overwrites. */
export async function saveTaskAttachmentCopy(path:string,name:string,content:Uint8Array):Promise<void>{
  validateTaskAttachmentName(name);
  if(extname(path).slice(1).toLowerCase()!==taskAttachmentExtension(name))
    throw Error(TASK_ATTACHMENT_ERRORS.extension);
  validateTaskAttachmentName(basename(path));
  try{await writeFile(path,content,{flag:"wx",mode:0o600});}
  catch(error){
    if((error as NodeJS.ErrnoException).code==="EEXIST")throw Error(TASK_ATTACHMENT_ERRORS.exists);
    throw error;
  }
}
