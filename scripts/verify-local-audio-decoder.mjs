// Explicit developer smoke test. No network or actual recordings; requires
// a trusted ffmpeg path supplied by the operator, with AAC and libmp3lame.
import {execFileSync} from "node:child_process";
import {lstatSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename,dirname,isAbsolute,join} from "node:path";
import {fileURLToPath} from "node:url";

const binary=process.argv[2]??"";
if(!isAbsolute(binary)||basename(binary).toLowerCase()!==(process.platform==="win32"?"ffmpeg.exe":"ffmpeg")||
   !lstatSync(binary).isFile())
  throw Error("Provide an absolute path to a trusted, regular FFmpeg executable.");
const root=realpathSync(tmpdir()),dir=mkdtempSync(join(root,"study-anchor-synthetic-media-"));
try{
  const render=(name,...args)=>execFileSync(binary,["-hide_banner","-loglevel","error","-nostdin","-n",
    ...args,join(dir,name)],{windowsHide:true,timeout:30_000});
  render("speech.mp3","-f","lavfi","-i","sine=frequency=1000:sample_rate=44100:duration=1","-c:a","libmp3lame");
  render("speech.m4a","-f","lavfi","-i","sine=frequency=800:sample_rate=48000:duration=1","-c:a","aac");
  render("long.mp3","-f","lavfi","-i","anullsrc=r=16000:cl=mono","-t","603","-c:a","libmp3lame","-b:a","16k");
  render("delayed.mp4","-f","lavfi","-i","color=c=black:s=64x64:r=10:d=2",
    "-itsoffset","0.8","-f","lavfi","-i","sine=frequency=1000:sample_rate=48000:duration=1",
    "-map","0:v:0","-map","1:a:0","-c:v","mpeg4","-c:a","aac");
  render("no-audio.mp4","-f","lavfi","-i","color=c=black:s=64x64:r=1:d=1","-c:v","mpeg4");
  render("long-video.mp4","-f","lavfi","-i","color=c=black:s=64x64:r=1:d=1",
    "-f","lavfi","-i","anullsrc=r=16000:cl=mono","-t","603","-c:v","mpeg4","-c:a","aac");
  writeFileSync(join(dir,"incorrect.m4a"),"malformed synthetic fixture",{flag:"wx"});
  writeFileSync(join(dir,"not-a-video.mp4"),"malformed synthetic fixture",{flag:"wx"});
  const repo=fileURLToPath(new URL("../",import.meta.url));
  execFileSync(process.execPath,[join(repo,"node_modules/vitest/vitest.mjs"),"run",
    "src/main/local-compressed-audio.test.ts","src/main/local-transcription.test.ts"],{
    cwd:repo,stdio:"inherit",windowsHide:true,timeout:60_000,
    env:{...process.env,SA_DECODER_SMOKE_EXE:binary,SA_DECODER_SMOKE_DIR:dir},
  });
}finally{
  const checked=realpathSync(dir);
  if(dirname(checked)!==root||!basename(checked).startsWith("study-anchor-synthetic-media-"))
    throw Error("Unexpected temporary directory; no automatic cleanup.");
  rmSync(checked,{recursive:true,force:true});
}
