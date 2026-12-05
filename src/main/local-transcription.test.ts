import {createHash} from "node:crypto";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {describe,expect,it} from "vitest";
import {asrLanguage,stageSpeechWav,subtitleDraft,transcribeLocalWav,whisperConfig} from "./local-transcription";

function wav(pcmSize=64_000){
  const out=Buffer.alloc(44+pcmSize);
  out.write("RIFF",0);out.writeUInt32LE(out.length-8,4);out.write("WAVEfmt ",8);
  out.writeUInt32LE(16,16);out.writeUInt16LE(1,20);out.writeUInt16LE(1,22);
  out.writeUInt32LE(16_000,24);out.writeUInt32LE(32_000,28);out.writeUInt16LE(2,32);out.writeUInt16LE(16,34);
  out.write("data",36);out.writeUInt32LE(pcmSize,40);
  return out;
}

describe("opt-in offline CPU transcription",()=>{
  it("accepts only explicit absolute whisper-cli/model and known language values",()=>{
    const good={STUDY_ANCHOR_WHISPER_EXE:join(tmpdir(),process.platform==="win32"?"whisper-cli.exe":"whisper-cli"),
      STUDY_ANCHOR_WHISPER_EXE_SHA256:"a".repeat(64),STUDY_ANCHOR_WHISPER_MODEL:join(tmpdir(),"ggml-tiny-q5_1.bin")};
    expect(whisperConfig(good)?.executable).toBe(good.STUDY_ANCHOR_WHISPER_EXE);
    expect(whisperConfig({...good,STUDY_ANCHOR_WHISPER_EXE:"whisper-cli"})).toBeNull();
    expect(whisperConfig({...good,STUDY_ANCHOR_WHISPER_MODEL:join(tmpdir(),"other.bin")})).toBeNull();
    expect(whisperConfig({...good,STUDY_ANCHOR_WHISPER_EXE_SHA256:"wrong"})).toBeNull();
    expect(whisperConfig({})).toBeNull();
    expect(asrLanguage("zh")).toBe("zh");
    expect(()=>asrLanguage({language:"zh",path:"C:\\secret.wav"})).toThrow("语种");
    expect(()=>asrLanguage("--model")).toThrow("语种");
  });

  it("strips metadata and maintains exact PCM bytes/duration",()=>{
    const original=wav();
    original[49]=54;
    const detached=Buffer.alloc(14);
    detached.write("JUNK");detached.writeUInt32LE(5,4);detached.write("secret".slice(0,5),8);
    const withJunk=Buffer.concat([original.subarray(0,36),detached,original.subarray(36)]);
    withJunk.writeUInt32LE(withJunk.length-8,4);
    expect(stageSpeechWav(withJunk)).toEqual({wav:original,durationMs:2000});
  });

  it("rejects wrong codecs, rates, truncated input, duplicated chunks and long duration",()=>{
    const stereo=wav(),compressed=wav(),rate=wav(),truncated=wav(),oversizedChunk=wav();
    stereo.writeUInt16LE(2,22);compressed.writeUInt16LE(3,20);rate.writeUInt32LE(48_000,24);
    oversizedChunk.writeUInt32LE(0xffff_ffff,40);
    const double=Buffer.concat([wav(),wav(2).subarray(36)]);double.writeUInt32LE(double.length-8,4);
    for(const bad of [stereo,compressed,rate,truncated.subarray(0,50),oversizedChunk,double,wav(19_200_002),wav(3)])
      expect(()=>stageSpeechWav(bad)).toThrow("仅支持 16 kHz");
  });

  it("refuses empty, corrupt and impossible timeline output",()=>{
    const good="1\n00:00:00,050 --> 00:00:01,981\n本机转写\n\n";
    expect(subtitleDraft(Buffer.from(good),2000)).toBe(good);
    expect(()=>subtitleDraft(Buffer.from(good),1000)).toThrow("超出该录音");
    expect(()=>subtitleDraft(Buffer.alloc(0),2000)).toThrow("没有有效");
    expect(()=>subtitleDraft(Buffer.from([0xff]),2000)).toThrow();
    expect(()=>subtitleDraft(Buffer.from("no timestamps"),2000)).toThrow();
  });

  it("reads no recording when cancelled and never runs a mismatched engine or model",async()=>{
    const dir=await mkdtemp(join(tmpdir(),"sa-transcribe-test-"));
    try{
      const path=join(dir,"input.wav"),model=join(dir,"ggml-tiny-q5_1.bin"),
        executable=join(dir,process.platform==="win32"?"whisper-cli.exe":"whisper-cli");
      const fake="never execute this fixture";
      await writeFile(path,wav());await writeFile(executable,fake);await writeFile(model,"wrong model");
      const config={model,executable,executableSha256:"f".repeat(64)},signal=new AbortController().signal;
      await expect(transcribeLocalWav(path,config,"en",signal)).rejects.toThrow("whisper-cli 的 SHA-256");
      config.executableSha256=createHash("sha256").update(fake).digest("hex");
      await expect(transcribeLocalWav(path,config,"en",signal)).rejects.toThrow("本机模型与预期");
      const stopped=new AbortController();stopped.abort();
      await expect(transcribeLocalWav(join(dir,"never-open.wav"),config,"en",stopped.signal)).rejects.toMatchObject({name:"AbortError"});
      expect(await readFile(path)).toEqual(wav());
    }finally{await rm(dir,{recursive:true,force:true});}
  });
});
