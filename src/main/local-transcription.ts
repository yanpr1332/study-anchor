import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {constants} from "node:fs";
import {lstat,mkdtemp,open,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {basename,extname,isAbsolute,join} from "node:path";
import {parseTimedTranscript} from "../shared/timed-transcript";
import {ASR_LANGUAGES,type AsrLanguage} from "../shared/local-transcription-model";

const modelSize=32_152_673;
const modelSha256="818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7";
const maxPcmBytes=600*32_000;
const maxWavBytes=maxPcmBytes+1024*1024;
const maxSrtBytes=2*1024*1024;
const shaPattern=/^[a-f0-9]{64}$/u;

export interface WhisperConfig { executable:string;executableSha256:string;model:string; }

const localAbsolute=(path:string)=>isAbsolute(path)&&
  (process.platform!=="win32"||/^[a-z]:[\\/]/iu.test(path));

export function whisperConfig(env:NodeJS.ProcessEnv):WhisperConfig|null{
  const executable=env.STUDY_ANCHOR_WHISPER_EXE??"",model=env.STUDY_ANCHOR_WHISPER_MODEL??"";
  const executableSha256=env.STUDY_ANCHOR_WHISPER_EXE_SHA256?.toLowerCase()??"";
  if(!localAbsolute(executable)||!localAbsolute(model)||!shaPattern.test(executableSha256)||
    basename(executable).toLowerCase()!==(process.platform==="win32"?"whisper-cli.exe":"whisper-cli")||
    basename(model)!=="ggml-tiny-q5_1.bin")return null;
  return {executable,model,executableSha256};
}

export function asrLanguage(value:unknown):AsrLanguage{
  if(!ASR_LANGUAGES.includes(value as AsrLanguage))throw Error("语种仅支持自动检测、普通话和英语。");
  return value as AsrLanguage;
}

async function readBounded(path:string,limit:number):Promise<Buffer>{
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

const wavError=()=>Error("仅支持 16 kHz、单声道、16 位 PCM WAV，且单份音频不超过 10 分钟。");

/** Canonicalize RIFF input so the child sees only bounded PCM, never original paths or metadata. */
export function stageSpeechWav(buffer:Buffer):{wav:Buffer;durationMs:number}{
  if(buffer.length<44||buffer.length>maxWavBytes||buffer.toString("ascii",0,4)!=="RIFF"||
    buffer.toString("ascii",8,12)!=="WAVE"||buffer.readUInt32LE(4)!==buffer.length-8)throw wavError();
  let format=false,pcm:Buffer|undefined;
  for(let i=12;i<buffer.length;){
    if(i+8>buffer.length)throw wavError();
    const tag=buffer.toString("ascii",i,i+4),size=buffer.readUInt32LE(i+4),start=i+8;
    i=start+size+(size%2);
    if(i>buffer.length)throw wavError();
    if(tag==="fmt "){
      if(format||size!==16||buffer.readUInt16LE(start)!==1||buffer.readUInt16LE(start+2)!==1||
        buffer.readUInt32LE(start+4)!==16_000||buffer.readUInt32LE(start+8)!==32_000||
        buffer.readUInt16LE(start+12)!==2||buffer.readUInt16LE(start+14)!==16)throw wavError();
      format=true;
    }else if(tag==="data"){
      if(!format||pcm||size<2||size%2||size>maxPcmBytes)throw wavError();
      pcm=buffer.subarray(start,start+size);
    }
  }
  if(!pcm)throw wavError();
  const wav=Buffer.alloc(44+pcm.length);
  wav.write("RIFF",0);wav.writeUInt32LE(wav.length-8,4);wav.write("WAVEfmt ",8);
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(16_000,24);wav.writeUInt32LE(32_000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);
  wav.write("data",36);wav.writeUInt32LE(pcm.length,40);pcm.copy(wav,44);
  return {wav,durationMs:pcm.length/32};
}

function hash(buffer:Buffer):string{return createHash("sha256").update(buffer).digest("hex");}

export function subtitleDraft(raw:Buffer,durationMs:number):string{
  if(!raw.length||raw.length>maxSrtBytes)throw Error("转写没有有效字幕，或超过 2 MiB。");
  const text=new TextDecoder("utf-8",{fatal:true}).decode(raw);
  const cues=parseTimedTranscript(text,"srt");
  // Whisper can round the trailing partial frame. Allow only short frame padding.
  if(cues.some(cue=>cue.startMs>=durationMs||cue.endMs>durationMs+250))
    throw Error("转写时间码超出该录音的时长，未保存。");
  return text;
}

function runWhisper(executable:string,args:string[],cwd:string,signal:AbortSignal):Promise<void>{
  signal.throwIfAborted();
  const root=process.env.SystemRoot??process.env.WINDIR;
  const env=process.platform==="win32"&&root?{SystemRoot:root,PATH:join(root,"System32"),TMP:cwd,TEMP:cwd}:
    {PATH:"/usr/bin:/bin",HOME:cwd,TMPDIR:cwd,LANG:"C"};
  return new Promise((resolve,reject)=>{
    const child=spawn(executable,args,{cwd,env,shell:false,stdio:"ignore",windowsHide:true,signal,killSignal:"SIGKILL"});
    let failed=false,timedOut=false;
    const timer=setTimeout(()=>{timedOut=true;child.kill("SIGKILL");},15*60_000);
    child.on("error",()=>{failed=true;});
    child.once("close",code=>{
      clearTimeout(timer);
      if(signal.aborted)reject(Error("转写已取消。"));
      else if(timedOut)reject(Error("本机转写超时，未保存。请试一段更短的录音。"));
      else if(failed||code!==0)reject(Error("本机转写失败。请核对 whisper.cpp 版本、运行库和 CPU 兼容性。"));
      else resolve();
    });
  });
}

/** Called only after a native file picker. The input path is not sent to the renderer or child. */
export async function transcribeLocalWav(path:string,config:WhisperConfig,language:AsrLanguage,
  signal:AbortSignal):Promise<string>{
  signal.throwIfAborted();
  if(!localAbsolute(path)||extname(path).toLowerCase()!==".wav")throw wavError();
  const {wav,durationMs}=stageSpeechWav(await readBounded(path,maxWavBytes));
  if(hash(await readBounded(config.executable,64*1024*1024))!==config.executableSha256)
    throw Error("whisper-cli 的 SHA-256 与配置不一致。");
  const model=await readBounded(config.model,modelSize);
  if(model.length!==modelSize||hash(model)!==modelSha256)throw Error("本机模型与预期 SHA-256 不一致。");
  signal.throwIfAborted();
  const dir=await mkdtemp(join(tmpdir(),"study-anchor-asr-"));
  try{
    const wave=join(dir,"speech.wav"),weights=join(dir,"model.bin"),prefix=join(dir,"transcript");
    await writeFile(wave,wav,{flag:"wx",mode:0o600});
    await writeFile(weights,model,{flag:"wx",mode:0o600});
    // Use ASCII relative names inside the private cwd (including on Windows profiles with non-ASCII names).
    await runWhisper(config.executable,["--model","model.bin","--file","speech.wav","--output-srt","--output-file","transcript",
      "--no-gpu","--threads","4","--language",language,"--suppress-nst","--no-prints"],dir,signal);
    signal.throwIfAborted();
    return subtitleDraft(await readBounded(prefix+".srt",maxSrtBytes),durationMs);
  }finally{
    await rm(dir,{recursive:true,force:true,maxRetries:3});
  }
}
