import {localAbsolute,mediaSha256,readBounded,runLocalMediaEngine} from "./local-media-io";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {basename,extname,join} from "node:path";
import {setImmediate} from "node:timers/promises";
import {compressedRecordingKind,decodeLocalRecording,type FfmpegConfig} from "./local-compressed-audio";
import {parseTimedTranscript} from "../shared/timed-transcript";
import {ASR_LANGUAGES,type AsrLanguage} from "../shared/local-transcription-model";

const modelSize=32_152_673;
const modelSha256="818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7";
const maxSeconds=600;
const speechRate=16_000;
const speechRates=new Set([speechRate,22_050,24_000,32_000,44_100,48_000]);
const maxMetadataBytes=1024*1024;
const maxWavBytes=44+maxSeconds*48_000*4+maxMetadataBytes;
const maxSrtBytes=2*1024*1024;
const shaPattern=/^[a-f0-9]{64}$/u;

export interface WhisperConfig { executable:string;executableSha256:string;model:string; }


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

const pcmSubtype=Buffer.from("0100000000001000800000aa00389b71","hex");
const wavError=()=>Error("请选择不超过 10 分钟的 16 位 PCM WAV（单声道或双声道，16/22.05/24/32/44.1/48 kHz）。");

function readSpeechFormat(buffer:Buffer,start:number,size:number){
  if(size!==16&&size!==18&&size!==40)throw wavError();
  const tag=buffer.readUInt16LE(start),channels=buffer.readUInt16LE(start+2);
  const rate=buffer.readUInt32LE(start+4),block=buffer.readUInt16LE(start+12);
  if((channels!==1&&channels!==2)||!speechRates.has(rate)||block!==channels*2||
    buffer.readUInt32LE(start+8)!==rate*block||buffer.readUInt16LE(start+14)!==16)throw wavError();
  if(tag===1){
    if(size===40||(size===18&&buffer.readUInt16LE(start+16)!==0))throw wavError();
  }else if(tag===0xfffe&&size===40){
    const mask=buffer.readUInt32LE(start+20);
    if(buffer.readUInt16LE(start+16)!==22||buffer.readUInt16LE(start+18)!==16||
      (mask!==0&&mask!==(channels===1?4:3))||
      !buffer.subarray(start+24,start+40).equals(pcmSubtype))throw wavError();
  }else throw wavError();
  return {rate,channels,block};
}

/** Validate before converting; the child gets only bounded mono PCM, not the original path or chunks. */
export async function stageSpeechWav(buffer:Buffer,signal?:AbortSignal):Promise<{wav:Buffer;durationMs:number}>{
  signal?.throwIfAborted();
  if(buffer.length<44||buffer.length>maxWavBytes||buffer.toString("latin1",0,4)!=="RIFF"||
    buffer.toString("latin1",8,12)!=="WAVE"||buffer.readUInt32LE(4)!==buffer.length-8)throw wavError();
  let format:ReturnType<typeof readSpeechFormat>|undefined,pcm:Buffer|undefined,chunks=0;
  for(let i=12;i<buffer.length;){
    if(++chunks>4096||i+8>buffer.length)throw wavError();
    const tag=buffer.toString("latin1",i,i+4),size=buffer.readUInt32LE(i+4),start=i+8;
    i=start+size+(size%2);
    if(i>buffer.length)throw wavError();
    if(tag==="fmt "){
      if(format)throw wavError();
      format=readSpeechFormat(buffer,start,size);
    }else if(tag==="data"){
      if(!format||pcm||size<format.block||size%format.block||size>maxSeconds*format.rate*format.block)
        throw wavError();
      pcm=buffer.subarray(start,start+size);
    }
  }
  if(!pcm||!format||buffer.length-pcm.length-44>maxMetadataBytes)throw wavError();
  const {rate,channels,block}=format,frames=pcm.length/block;
  const outputFrames=Math.ceil(frames*speechRate/rate);
  const wav=Buffer.alloc(44+outputFrames*2);
  wav.write("RIFF",0);wav.writeUInt32LE(wav.length-8,4);wav.write("WAVEfmt ",8);
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(speechRate,24);wav.writeUInt32LE(speechRate*2,28);
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);
  wav.write("data",36);wav.writeUInt32LE(outputFrames*2,40);
  if(rate===speechRate&&channels===1)pcm.copy(wav,44);
  else{
    // Area-average the source samples over each output interval. Integer time
    // units preserve the sample-rate ratio without cumulative rounding drift.
    // This smooths short fluctuations rather than skipping individual samples.
    const endTime=frames*speechRate;
    for(let out=0;out<outputFrames;out++){
      if(out%32768===32767){
        await setImmediate(undefined,{signal});
        signal?.throwIfAborted();
      }
      const left=out*rate,right=Math.min(left+rate,endTime);
      let sum=0;
      for(let time=left;time<right;){
        const frame=Math.floor(time/speechRate);
        const limit=Math.min(right,(frame+1)*speechRate),offset=frame*block;
        const sample=pcm.readInt16LE(offset)+(channels===2?pcm.readInt16LE(offset+2):0);
        sum+=sample*(limit-time);
        time=limit;
      }
      wav.writeInt16LE(Math.round(sum/((right-left)*channels)),44+out*2);
    }
  }
  // Subtitle bounds refer to the source, not to a rounded output frame count.
  return {wav,durationMs:frames*1000/rate};
}

export function subtitleDraft(raw:Buffer,durationMs:number):string{
  if(!raw.length||raw.length>maxSrtBytes)throw Error("转写没有有效字幕，或超过 2 MiB。");
  const text=new TextDecoder("utf-8",{fatal:true}).decode(raw);
  const cues=parseTimedTranscript(text,"srt");
  // Whisper can round the trailing partial frame. Allow only short frame padding.
  if(cues.some(cue=>cue.startMs>=durationMs||cue.endMs>durationMs+250))
    throw Error("转写时间码超出该录音的时长，未保存。");
  return text;
}

/** Called only after a native file picker. The input path is not sent to the renderer or child. */
export async function transcribeLocalRecording(path:string,config:WhisperConfig,language:AsrLanguage,
  signal:AbortSignal,decoder:FfmpegConfig|null=null):Promise<string>{
  signal.throwIfAborted();
  const waveInput=extname(path).toLowerCase()===".wav";
  if(!localAbsolute(path)||(!waveInput&&!compressedRecordingKind(path)))
    throw Error("请选择本机 WAV、MP3、M4A 或含音轨的 MP4。");
  if(!waveInput&&!decoder)throw Error("请先配置本机 FFmpeg 再选择 MP3、M4A 或 MP4。");
  if(mediaSha256(await readBounded(config.executable,64*1024*1024))!==config.executableSha256)
    throw Error("whisper-cli 的 SHA-256 与配置不一致。");
  const model=await readBounded(config.model,modelSize);
  if(model.length!==modelSize||mediaSha256(model)!==modelSha256)throw Error("本机模型与预期 SHA-256 不一致。");
  signal.throwIfAborted();
  const {wav,durationMs}=waveInput
    ?await stageSpeechWav(await readBounded(path,maxWavBytes),signal)
    :await decodeLocalRecording(path,decoder!,signal);
  signal.throwIfAborted();
  const dir=await mkdtemp(join(tmpdir(),"study-anchor-asr-"));
  try{
    const wave=join(dir,"speech.wav"),weights=join(dir,"model.bin"),prefix=join(dir,"transcript");
    await writeFile(wave,wav,{flag:"wx",mode:0o600});
    await writeFile(weights,model,{flag:"wx",mode:0o600});
    // Use ASCII relative names inside the private cwd (including on Windows profiles with non-ASCII names).
    await runLocalMediaEngine(config.executable,["--model","model.bin","--file","speech.wav","--output-srt","--output-file","transcript",
      "--no-gpu","--threads","4","--language",language,"--suppress-nst","--no-prints"],dir,signal,15*60_000,{
        timeout:"本机转写超时，未保存。请试一段更短的录音。",
        failed:"本机转写失败。请核对 whisper.cpp 版本、运行库和 CPU 兼容性。",
      });
    signal.throwIfAborted();
    return subtitleDraft(await readBounded(prefix+".srt",maxSrtBytes),durationMs);
  }finally{
    await rm(dir,{recursive:true,force:true,maxRetries:3});
  }
}
