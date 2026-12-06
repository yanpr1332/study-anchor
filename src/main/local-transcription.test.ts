import {createHash} from "node:crypto";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {describe,expect,it} from "vitest";
import {asrLanguage,stageSpeechWav,subtitleDraft,transcribeLocalRecording,whisperConfig} from "./local-transcription";

function wav(pcmSize=64_000,sampleRate=16_000,channels=1){
  const out=Buffer.alloc(44+pcmSize);
  out.write("RIFF",0);out.writeUInt32LE(out.length-8,4);out.write("WAVEfmt ",8);
  out.writeUInt32LE(16,16);out.writeUInt16LE(1,20);out.writeUInt16LE(channels,22);
  out.writeUInt32LE(sampleRate,24);out.writeUInt32LE(sampleRate*channels*2,28);out.writeUInt16LE(channels*2,32);out.writeUInt16LE(16,34);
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

  it("strips metadata and maintains exact PCM bytes/duration",async()=>{
    const original=wav();
    original[49]=54;
    const detached=Buffer.alloc(14);
    detached.write("JUNK");detached.writeUInt32LE(5,4);detached.write("secret".slice(0,5),8);
    const withJunk=Buffer.concat([original.subarray(0,36),detached,original.subarray(36)]);
    withJunk.writeUInt32LE(withJunk.length-8,4);
    expect(await stageSpeechWav(withJunk)).toEqual({wav:original,durationMs:2000});
  });

  it("downmixes stereo and averages source samples before reducing 48 kHz to 16 kHz",async()=>{
    const input=wav(24,48_000,2);
    [1200,-1200,1800,600,-600,-600,300,300,300,300,300,300].forEach((n,i)=>input.writeInt16LE(n,44+i*2));
    const expected=wav(4);
    expected.writeInt16LE(200,44);expected.writeInt16LE(300,46);
    expect(await stageSpeechWav(input)).toEqual({wav:expected,durationMs:0.125});
  });

  it("retains the 44.1 kHz time base and averages fractional sample intervals",async()=>{
    const input=wav(2*4411,44_100);
    for(let i=0;i<4411;i++)input.writeInt16LE(900,44+2*i);
    input.writeInt16LE(0,44);input.writeInt16LE(0,46);
    const staged=await stageSpeechWav(input);
    expect(staged.durationMs).toBe(4411*1000/44_100);
    expect(staged.wav.readUInt32LE(40)).toBe(2*1601);
    expect(staged.wav.readInt16LE(44)).toBe(247);
    expect(staged.wav.readInt16LE(46)).toBe(900);
    expect(staged.wav.readInt16LE(staged.wav.length-2)).toBe(900);
  });

  it("accepts extensible 16-bit PCM but rejects floating-point and invalid channel layout",async()=>{
    const original=wav(4,16_000,2);
    original.writeInt16LE(-800,44);original.writeInt16LE(400,46);
    const ext=Buffer.alloc(24);
    ext.writeUInt16LE(22,0);ext.writeUInt16LE(16,2);ext.writeUInt32LE(3,4);
    Buffer.from("0100000000001000800000aa00389b71","hex").copy(ext,8);
    const withExt=Buffer.concat([original.subarray(0,36),ext,original.subarray(36)]);
    withExt.writeUInt16LE(0xfffe,20);withExt.writeUInt32LE(40,16);withExt.writeUInt32LE(withExt.length-8,4);
    expect((await stageSpeechWav(withExt)).wav.readInt16LE(44)).toBe(-200);
    const floating=Buffer.from(withExt);floating[44]=3;
    await expect(stageSpeechWav(floating)).rejects.toThrow("16 位 PCM WAV");
    withExt.writeUInt32LE(4,40);
    await expect(stageSpeechWav(withExt)).rejects.toThrow("16 位 PCM WAV");
  });

  it("stops conversion while yielding without handing the audio to an engine",async()=>{
    const ctrl=new AbortController();
    const pending=stageSpeechWav(wav(48_000*4*3,48_000,2),ctrl.signal);
    ctrl.abort();
    await expect(pending).rejects.toMatchObject({name:"AbortError"});
  });

  it("rejects unsupported codecs and rates, truncation, duplicate chunks, bad headers and excess duration or metadata",async()=>{
    const wrongBlock=wav(),compressed=wav(),rate=wav(64_000,96_000),oversizedChunk=wav(),wrongBytes=wav();
    wrongBlock.writeUInt16LE(2,22);compressed.writeUInt16LE(3,20);
    wrongBytes.writeUInt32LE(22000,28);oversizedChunk.writeUInt32LE(0xffff_ffff,40);
    const double=Buffer.concat([wav(),wav(2).subarray(36)]);double.writeUInt32LE(double.length-8,4);
    const jump=Buffer.alloc(1024*1024+10);jump.write("JUNK");jump.writeUInt32LE(jump.length-8,4);
    const tooMuchJunk=Buffer.concat([wav(),jump]);tooMuchJunk.writeUInt32LE(tooMuchJunk.length-8,4);
    for(const bad of [wrongBlock,compressed,rate,wav().subarray(0,50),oversizedChunk,double,
      wav(19_200_002),wav(3),wrongBytes,tooMuchJunk])
      await expect(stageSpeechWav(bad)).rejects.toThrow("16 位 PCM WAV");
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
      await expect(transcribeLocalRecording(path,config,"en",signal)).rejects.toThrow("whisper-cli 的 SHA-256");
      config.executableSha256=createHash("sha256").update(fake).digest("hex");
      await expect(transcribeLocalRecording(path,config,"en",signal)).rejects.toThrow("本机模型与预期");
      const stopped=new AbortController();stopped.abort();
      await expect(transcribeLocalRecording(join(dir,"never-open.wav"),config,"en",stopped.signal)).rejects.toMatchObject({name:"AbortError"});
      expect(await readFile(path)).toEqual(wav());
    }finally{await rm(dir,{recursive:true,force:true});}
  });
});
