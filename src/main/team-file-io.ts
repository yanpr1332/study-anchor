import {createHash} from "node:crypto";
import {TEAM_FILE_MAX_BYTES} from "../shared/team-files";

export function teamFileDigest(content:Uint8Array):string{
  return createHash("sha256").update(content).digest("hex");
}
/** Decode only a bounded payload of the expected length and digest; never return it to renderer. */
export function decodeTeamFile(value:unknown,bytes:number,digest:string):Buffer{
  if(!Number.isSafeInteger(bytes)||bytes<1||bytes>TEAM_FILE_MAX_BYTES||
    typeof value!=="string"||value.length!==Math.ceil(bytes/3)*4)
    throw Error("文件大小核对未通过。");
  const data=Buffer.from(value,"base64");
  if(data.length!==bytes||data.toString("base64")!==value||teamFileDigest(data)!==digest)
    throw Error("文件完整性核对未通过。");
  return data;
}
