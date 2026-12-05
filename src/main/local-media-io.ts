import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {constants} from "node:fs";
import {lstat,open} from "node:fs/promises";
import {isAbsolute,join} from "node:path";

export const localAbsolute=(path:string)=>isAbsolute(path)&&
  (process.platform!=="win32"||/^[a-z]:[\\/]/iu.test(path));

export async function readBounded(path:string,limit:number):Promise<Buffer>{
  const before=await lstat(path);
  if(!before.isFile()||before.size<1||before.size>limit)throw Error("文件不是普通文件或大小超限。");
  const handle=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  try{
    const stat=await handle.stat();
    if(!stat.isFile()||stat.size!==before.size||stat.ino!==before.ino||stat.dev!==before.dev)
      throw Error("文件已变化，请重新选择。");
    const buffer=Buffer.alloc(stat.size+1);
    let count=0;
    while(count<buffer.length){
      const {bytesRead}=await handle.read(buffer,count,buffer.length-count,count);
      if(!bytesRead)break;
      count+=bytesRead;
    }
    if(count!==stat.size)throw Error("文件已变化，请重新选择。");
    return buffer.subarray(0,count);
  }finally{await handle.close();}
}

export function mediaSha256(buffer:Buffer):string{return createHash("sha256").update(buffer).digest("hex");}


export function runLocalMediaEngine(executable:string,args:string[],cwd:string,signal:AbortSignal,
  timeoutMs:number,errors:{timeout:string;failed:string}):Promise<void>{
  signal.throwIfAborted();
  const root=process.env.SystemRoot??process.env.WINDIR;
  const env=process.platform==="win32"&&root?{SystemRoot:root,PATH:join(root,"System32"),TMP:cwd,TEMP:cwd,OMP_THREAD_LIMIT:"4"}:
    {PATH:"/usr/bin:/bin",HOME:cwd,TMPDIR:cwd,LANG:"C",OMP_THREAD_LIMIT:"4"};
  return new Promise((resolve,reject)=>{
    const child=spawn(executable,args,{cwd,env,shell:false,stdio:"ignore",windowsHide:true,signal,killSignal:"SIGKILL"});
    let failed=false,timedOut=false;
    const timer=setTimeout(()=>{timedOut=true;child.kill("SIGKILL");},timeoutMs);
    child.on("error",()=>{failed=true;});
    child.once("close",code=>{
      clearTimeout(timer);
      if(signal.aborted)reject(Error("本机处理已取消。"));
      else if(timedOut)reject(Error(errors.timeout));
      else if(failed||code!==0)reject(Error(errors.failed));
      else resolve();
    });
  });
}
