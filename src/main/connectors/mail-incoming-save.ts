import { link, mkdtemp, realpath, rmdir, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join } from "node:path";

export const MAIL_INCOMING_ENCODED_MAX = 1024 * 1024;
export const MAIL_INCOMING_EXTENSIONS: Readonly<Record<string,string>> = Object.freeze({
  "application/pdf":"pdf", "image/png":"png", "image/jpeg":"jpg",
});

export function decodeIncomingMailFile(raw:Buffer,mediaType:string):Buffer{
  if(!raw.length||raw.length>MAIL_INCOMING_ENCODED_MAX||raw.some(byte=>byte>127))
    throw Error("附件大小或编码超出支持范围。");
  const b64=raw.toString("ascii").replace(/[\r\n]/g,"");
  if(!b64.length||b64.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(b64))
    throw Error("附件不是有效的 Base64 文件。");
  const bytes=Buffer.from(b64,"base64");
  if(bytes.toString("base64")!==b64)throw Error("附件编码不完整。");
  const valid=mediaType==="application/pdf"?bytes.subarray(0,5).equals(Buffer.from("%PDF-")):
    mediaType==="image/png"?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):
    mediaType==="image/jpeg"?bytes.subarray(0,3).equals(Buffer.from([255,216,255])):false;
  if(!valid)throw Error("附件内容与申报的文件类型不符。");
  return bytes;
}

function localPath(path:string):boolean{
  return isAbsolute(path)&&!/^[/\\]{2}/.test(path);
}
export function validIncomingMailDestination(path:string,extension:string):boolean{
  const name=basename(path);
  return localPath(path)&&name.length<=200&&
    !/[\x00-\x1f\x7f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/u.test(name)&&
    !/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(name)&&
    extname(name).toLowerCase()==="."+extension;
}

/** Publish a complete new file only. Never overwrite or follow an existing leaf. */
export async function saveIncomingMailFile(path:string,extension:string,bytes:Buffer,verify:()=>void):Promise<void>{
  if(!validIncomingMailDestination(path,extension)||!bytes.length||bytes.length>MAIL_INCOMING_ENCODED_MAX)
    throw Error("请选择支持的本地新文件。");
  const directory=await realpath(dirname(path));
  if(!localPath(directory))throw Error("请使用本地保存位置。");
  verify();
  const staging=await mkdtemp(join(directory,".study-anchor-mail-"));
  const tmp=join(staging,"payload");
  try{
    await writeFile(tmp,bytes,{flag:"wx",mode:0o600});
    verify();
    await link(tmp,join(directory,basename(path)));
  }catch{
    throw Error("未保存附件：授权可能已撤回、文件已存在，或此位置不支持安全写入。");
  }finally{
    await unlink(tmp).catch(()=>{});
    await rmdir(staging).catch(()=>{});
  }
}
