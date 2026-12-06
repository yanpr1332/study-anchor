import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {basename,extname,join} from "node:path";
import {localAbsolute,mediaSha256,readBounded,runLocalMediaEngine} from "./local-media-io";

const maxEncodedBytes=96*1024*1024;
const maxExecutableBytes=192*1024*1024;
const pcmBytesPerSecond=16_000*2;
const maxPcmBytes=600*pcmBytesPerSecond;

export interface FfmpegConfig {executable:string;sha256:string}
type CompressedKind="mp3"|"m4a"|"mp4";

export function ffmpegConfig(env:NodeJS.ProcessEnv):FfmpegConfig|null{
  const executable=env.STUDY_ANCHOR_FFMPEG_EXE??"";
  const sha256=env.STUDY_ANCHOR_FFMPEG_EXE_SHA256?.toLowerCase()??"";
  const requiredName=process.platform==="win32"?"ffmpeg.exe":"ffmpeg";
  if(!localAbsolute(executable)||basename(executable).toLowerCase()!==requiredName||!/^[a-f0-9]{64}$/.test(sha256))
    return null;
  return {executable,sha256};
}

export function compressedRecordingKind(path:string):CompressedKind|null{
  switch(extname(path).toLowerCase()){
    case ".mp3":return "mp3";
    case ".m4a":return "m4a";
    case ".mp4":return "mp4";
    default:return null;
  }
}

/** No options can be supplied by the recording or the renderer. Container
 * probing cannot select a playlist or network demuxer. MOV references and
 * absolute paths explicitly stay disabled. The decoded length is checked
 * afterward; the extra second is a resource cap, not a silent truncation. */
export function ffmpegSpeechArgs(kind:CompressedKind):string[]{
  return ["-hide_banner","-nostdin","-n","-xerror","-abort_on","empty_output",
    "-max_alloc",String(64*1024*1024),"-filter_threads","1",
    "-protocol_whitelist","file","-f",kind==="mp3"?"mp3":"mov",
    ...(kind!=="mp3"?["-enable_drefs","0","-use_absolute_path","0"]:[]),
    ...(kind==="mp4"?["-copyts","-start_at_zero"]:[]),
    "-threads","2","-err_detect","explode","-i","recording."+kind,
    "-map","0:a:0","-vn","-sn","-dn",
    // Preserve an MP4 audio offset so cue times still use the media origin.
    // Unlike raw extraction, this retains any silence before audio starts.
    ...(kind==="mp4"?["-af","aresample=16000:async=1:first_pts=0"]:[]),
    "-ac","1","-ar","16000","-c:a","pcm_s16le",
    "-t","601","-fs",String(601*pcmBytesPerSecond),"-f","s16le","speech.pcm"];
}

export function wrapDecodedSpeech(pcm:Buffer):{wav:Buffer;durationMs:number}{
  if(pcm.length>maxPcmBytes)throw Error("解码后的录音超过 10 分钟，未进行转写。请先剪成较短片段。");
  if(pcm.length<2||pcm.length%2)throw Error("没有得到完整的 PCM 音频，未进行转写。");
  const wav=Buffer.alloc(44+pcm.length);
  wav.write("RIFF",0);wav.writeUInt32LE(wav.length-8,4);wav.write("WAVEfmt ",8);
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(16_000,24);wav.writeUInt32LE(pcmBytesPerSecond,28);
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);
  wav.write("data",36);wav.writeUInt32LE(pcm.length,40);pcm.copy(wav,44);
  return {wav,durationMs:pcm.length*1000/pcmBytesPerSecond};
}

export async function decodeLocalRecording(path:string,config:FfmpegConfig,signal:AbortSignal){
  signal.throwIfAborted();
  const kind=compressedRecordingKind(path);
  if(!localAbsolute(path)||!kind)throw Error("只接受本机 MP3、M4A 录音或含音轨的 MP4。");
  if(mediaSha256(await readBounded(config.executable,maxExecutableBytes))!==config.sha256)
    throw Error("本机 FFmpeg 的 SHA-256 与配置不一致，未运行。");
  signal.throwIfAborted();
  const dir=await mkdtemp(join(tmpdir(),"study-anchor-decode-"));
  try{
    const recording=await readBounded(path,maxEncodedBytes);
    signal.throwIfAborted();
    await writeFile(join(dir,"recording."+kind),recording,{flag:"wx",mode:0o600});
    await runLocalMediaEngine(config.executable,ffmpegSpeechArgs(kind),dir,signal,2*60_000,{
      timeout:"本机音频解码超时，未保存。请试一段更短的录音。",
      failed:"无法解码音频。请确认文件有可用音轨、没有损坏，并核对本机 FFmpeg 配置。",
    });
    signal.throwIfAborted();
    // The small margin accommodates an encoder block at the resource cap.
    // wrapDecodedSpeech still strictly rejects any PCM beyond ten minutes.
    return wrapDecodedSpeech(await readBounded(join(dir,"speech.pcm"),maxPcmBytes+128*1024));
  }finally{
    await rm(dir,{recursive:true,force:true,maxRetries:3});
  }
}
