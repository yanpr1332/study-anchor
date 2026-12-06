import {createHash} from "node:crypto";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {describe,expect,it} from "vitest";
import {compressedRecordingKind,decodeLocalRecording,ffmpegConfig,ffmpegSpeechArgs,wrapDecodedSpeech} from "./local-compressed-audio";
import {stageSpeechWav} from "./local-transcription";

const exeName=process.platform==="win32"?"ffmpeg.exe":"ffmpeg";
describe("optional offline compressed transcription input",()=>{
  it("does not guess the FFmpeg binary or accept an unpinned path",()=>{
    const executable=join(tmpdir(),exeName),sha256="a".repeat(64);
    expect(ffmpegConfig({})).toBeNull();
    expect(ffmpegConfig({STUDY_ANCHOR_FFMPEG_EXE:executable})).toBeNull();
    expect(ffmpegConfig({STUDY_ANCHOR_FFMPEG_EXE:exeName,STUDY_ANCHOR_FFMPEG_EXE_SHA256:sha256})).toBeNull();
    expect(ffmpegConfig({STUDY_ANCHOR_FFMPEG_EXE:executable,STUDY_ANCHOR_FFMPEG_EXE_SHA256:sha256})).toEqual({executable,sha256});
    expect(compressedRecordingKind("class.M4A")).toBe("m4a");
    expect(compressedRecordingKind("class.MP3")).toBe("mp3");
    expect(compressedRecordingKind("class.MP4")).toBe("mp4");
    expect(compressedRecordingKind("class.mkv")).toBeNull();
    expect(compressedRecordingKind("class.m3u8")).toBeNull();
  });

  it("pins the local demuxer and limits formats, references, output and interaction",()=>{
    const a=ffmpegSpeechArgs("m4a"),b=ffmpegSpeechArgs("mp3");
    for(const args of [a,b]){
      expect(args.slice(args.indexOf("-protocol_whitelist"),args.indexOf("-protocol_whitelist")+2)).toEqual(["-protocol_whitelist","file"]);
      expect(args).toEqual(expect.arrayContaining(["-nostdin","-n","-xerror","0:a:0","-vn","-dn","-fs","601","speech.pcm"]));
      expect(args.slice(args.indexOf("-i")+1,args.indexOf("-i")+2)).toEqual([args===a?"recording.m4a":"recording.mp3"]);
    }
    expect(a.slice(a.indexOf("-enable_drefs"),a.indexOf("-enable_drefs")+4)).toEqual(["-enable_drefs","0","-use_absolute_path","0"]);
    expect(b).not.toContain("-enable_drefs");
    expect(a).not.toContain("-copyts");
    const video=ffmpegSpeechArgs("mp4");
    expect(video).toEqual(expect.arrayContaining(["-copyts","-start_at_zero","recording.mp4",
      "-enable_drefs","0","0:a:0","-vn","aresample=16000:async=1:first_pts=0"]));
  });

  it("accepts canonical decoded samples without loss and refuses empty, partial and overlong output",async()=>{
    const pcm=Buffer.alloc(32_000,1),data=wrapDecodedSpeech(pcm);
    expect(data.durationMs).toBe(1000);
    expect(data.wav.subarray(44).equals(pcm)).toBe(true);
    expect(await stageSpeechWav(data.wav)).toEqual(data);
    expect(()=>wrapDecodedSpeech(Buffer.alloc(0))).toThrow("完整");
    expect(()=>wrapDecodedSpeech(Buffer.alloc(3))).toThrow("完整");
    expect(()=>wrapDecodedSpeech(Buffer.alloc(600*32_000+2))).toThrow("超过 10 分钟");
  });

  it("rejects changed binaries and cancellation without attempting to launch a decoder",async()=>{
    const dir=await mkdtemp(join(tmpdir(),"sa-decoder-reject-"));
    try{
      const executable=join(dir,exeName),path=join(dir,"not-opened.mp3");
      await writeFile(executable,"not a trusted engine");
      await expect(decodeLocalRecording(path,{executable,sha256:"a".repeat(64)},new AbortController().signal)).rejects.toThrow("SHA-256");
      const stop=new AbortController();stop.abort();
      await expect(decodeLocalRecording(path,{executable,sha256:"a".repeat(64)},stop.signal)).rejects.toMatchObject({name:"AbortError"});
    }finally{await rm(dir,{recursive:true,force:true});}
  });

  it.skipIf(!process.env.SA_DECODER_SMOKE_EXE||!process.env.SA_DECODER_SMOKE_DIR)(
    "decodes synthetic MP3, M4A and MP4 and keeps delayed audio on the video timeline",async()=>{
      const executable=process.env.SA_DECODER_SMOKE_EXE!,dir=process.env.SA_DECODER_SMOKE_DIR!;
      const sha256=createHash("sha256").update(await readFile(executable)).digest("hex"),signal=new AbortController().signal;
      for(const name of ["speech.mp3","speech.m4a"]){
        const path=join(dir,name),before=await readFile(path);
        const data=await decodeLocalRecording(path,{executable,sha256},signal);
        expect(data.durationMs).toBeGreaterThan(900);
        expect(data.durationMs).toBeLessThan(1200);
        expect(data.wav.some((byte,index)=>index>=44&&byte!==0)).toBe(true);
        expect(await readFile(path)).toEqual(before);
      }
      await expect(decodeLocalRecording(join(dir,"incorrect.m4a"),{executable,sha256},signal)).rejects.toThrow("无法解码");
      await expect(decodeLocalRecording(join(dir,"long.mp3"),{executable,sha256},signal)).rejects.toThrow("超过 10 分钟");
      const videoPath=join(dir,"delayed.mp4"),original=await readFile(videoPath);
      const video=await decodeLocalRecording(videoPath,{executable,sha256},signal);
      expect(video.durationMs).toBeGreaterThan(1750);
      expect(video.durationMs).toBeLessThan(1850);
      // Fixture starts video at 0 and the audible first track at 800 ms.
      let firstTone=-1;
      for(let cursor=44;cursor<video.wav.length;cursor+=2){
        if(Math.abs(video.wav.readInt16LE(cursor))>=500){firstTone=(cursor-44)/32;break;}
      }
      expect(firstTone).toBeGreaterThan(750);
      expect(firstTone).toBeLessThan(850);
      expect(await readFile(videoPath)).toEqual(original);
      await expect(decodeLocalRecording(join(dir,"not-a-video.mp4"),{executable,sha256},signal)).rejects.toThrow("无法解码");
      await expect(decodeLocalRecording(join(dir,"no-audio.mp4"),{executable,sha256},signal)).rejects.toThrow("无法解码");
      await expect(decodeLocalRecording(join(dir,"long-video.mp4"),{executable,sha256},signal)).rejects.toThrow("超过 10 分钟");
    },20_000);
});
