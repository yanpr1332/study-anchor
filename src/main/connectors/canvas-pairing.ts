import { createHash, randomBytes } from "node:crypto";
import { validateCanvasInstance } from "./canvas-api";
import { ManagedCanvasGateway, SJTU_CANVAS } from "./canvas-gateway";
import {
  CANVAS_PAIR_CODE, CANVAS_PAIR_PROOF, CANVAS_PAIR_ROOT, CANVAS_PAIR_TICKET, CANVAS_PAIR_TTL_MS,
} from "../../shared/canvas-pairing-model";

type Transport = (url: string, init: RequestInit) => Promise<Response>;

/** A desktop proof exists in Main only, never in a URL, browser, renderer or on disk. */
export class CanvasDesktopPairing {
  private attempt: {ticket:string; proof:string; until:number} | null = null;
  private revision = 0;
  constructor(private readonly origin: string, private readonly fetcher: Transport = (url,init)=>fetch(url,init),
    private readonly now = Date.now) {
    if (validateCanvasInstance(origin) !== origin || origin === SJTU_CANVAS) throw Error("Invalid Canvas pairing origin");
  }
  approvalPage(): string { return this.origin + CANVAS_PAIR_ROOT + "approve"; }
  cancel(): void { this.revision++; this.attempt=null; }
  private async request(route: "start"|"claim", body: Record<string,string>): Promise<Response> {
    try {
      return await this.fetcher(this.origin + CANVAS_PAIR_ROOT + route,{
        method:"POST", headers:{"content-type":"application/json",accept:"application/json"},
        body:JSON.stringify(body),redirect:"error",cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(15_000),
      });
    } catch { throw Error("无法连接 Canvas 配对服务，请稍后重试。"); }
  }
  private async payload(response: Response): Promise<Record<string,unknown>> {
    const reader=response.body?.getReader();
    if (!reader || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type")??"")) {
      await response.body?.cancel().catch(()=>{});
      throw Error("Canvas 配对服务返回无效数据。");
    }
    const decoder=new TextDecoder("utf-8",{fatal:true});
    let text="",bytes=0;
    try {
      while(true) {
        const next=await reader.read();
        if(next.done)break;
        bytes+=next.value.byteLength;
        if(bytes>2048)throw Error();
        text+=decoder.decode(next.value,{stream:true});
      }
      const value:unknown=JSON.parse(text+decoder.decode());
      if (!value || typeof value!=="object" || Array.isArray(value)) throw Error();
      return value as Record<string,unknown>;
    } catch {throw Error("Canvas 配对服务返回无效数据。");}
    finally { void reader.cancel().catch(()=>{}); }
  }
  async begin(): Promise<{code:string;expiresAt:string}> {
    this.cancel();
    const revision=this.revision;
    const proof=randomBytes(32).toString("base64url");
    const challenge=createHash("sha256").update(proof).digest("base64url");
    const response=await this.request("start",{challenge});
    if (response.status!==201) {
      void response.body?.cancel().catch(()=>{});
      throw Error("无法发起 Canvas 配对，请稍后重试。");
    }
    const data=await this.payload(response);
    const expires=typeof data.expiresAt==="string"?Date.parse(data.expiresAt):NaN;
    const now=this.now();
    if (revision!==this.revision || Object.keys(data).sort().join(",")!=="code,expiresAt,ticket" ||
        typeof data.code!=="string" || !CANVAS_PAIR_CODE.test(data.code) ||
        typeof data.ticket!=="string" || !CANVAS_PAIR_TICKET.test(data.ticket) ||
        !Number.isFinite(expires) || expires<=now || expires>now+CANVAS_PAIR_TTL_MS+30_000)
      throw Error("Canvas 配对已失效，请重新开始。");
    this.attempt={ticket:data.ticket,proof,until:Math.min(expires,now+CANVAS_PAIR_TTL_MS)};
    return {code:data.code,expiresAt:new Date(this.attempt.until).toISOString()};
  }
  async claim(): Promise<ManagedCanvasGateway|null> {
    const current=this.attempt;
    if (!current || current.until<=this.now()) {
      this.cancel();
      throw Error("没有有效的 Canvas 桌面配对，请重新从浏览器发起。");
    }
    const response=await this.request("claim",{ticket:current.ticket,proof:current.proof});
    if(response.status!==200){
      void response.body?.cancel().catch(()=>{});
      if(response.status===202)return null;
      if(response.status===429)throw Error("验证太频繁，稍后再试。");
      if(this.attempt===current&&[400,401,403,404].includes(response.status))this.cancel();
      throw Error("未领取 Canvas 桌面授权，请检查浏览器配对后重试。");
    }
    const data=await this.payload(response);
    if(this.attempt!==current||current.until<=this.now())throw Error("Canvas 配对已取消或过期。");
    this.cancel(); // A successful response can never be reused.
    const expires=typeof data.expiresAt==="string"?Date.parse(data.expiresAt):NaN;
    if(Object.keys(data).sort().join(",")!=="bearer,expiresAt" || typeof data.bearer!=="string" ||
        !CANVAS_PAIR_PROOF.test(data.bearer) || !Number.isFinite(expires) ||
        expires<=this.now() || expires>this.now()+31*60_000)
      throw Error("Canvas 配对服务返回无效数据。");
    return new ManagedCanvasGateway(this.origin,data.bearer,this.fetcher);
  }
}
