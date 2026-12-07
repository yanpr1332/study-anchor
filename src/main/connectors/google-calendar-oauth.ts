import {createHash,randomBytes,timingSafeEqual} from "node:crypto";
import {createServer} from "node:http";

export const GOOGLE_CALENDAR_SCOPE="https://www.googleapis.com/auth/calendar.events.owned.readonly";
const authorizeEndpoint="https://accounts.google.com/o/oauth2/v2/auth";
const tokenEndpoint="https://oauth2.googleapis.com/token";
export interface GoogleDesktopClient {id:string;secret?:string}
export function googleDesktopClient(env:NodeJS.ProcessEnv):GoogleDesktopClient|null{
  const id=env.STUDY_ANCHOR_GOOGLE_CLIENT_ID?.trim();
  const secret=env.STUDY_ANCHOR_GOOGLE_CLIENT_SECRET?.trim();
  if(!id||!/^[-A-Za-z0-9]{5,200}\.apps\.googleusercontent\.com$/.test(id)||
    (secret&&!/^[-_A-Za-z0-9]{8,200}$/.test(secret)))return null;
  return {id,...(secret?{secret}:{})};
}
export function googleClientKey(client:GoogleDesktopClient):string{
  return createHash("sha256").update(client.id).update("\0").update(client.secret??"").digest("hex");
}
export function isOAuthToken(value:unknown):value is string{
  return typeof value==="string"&&/^[\x21-\x7e]{1,4096}$/.test(value);
}
function verifyState(actual:string|null,expected:string):boolean{
  if(!actual||actual.length!==expected.length)return false;
  const a=Buffer.from(actual),b=Buffer.from(expected);
  return a.length===b.length&&timingSafeEqual(a,b);
}

export type DesktopAuthCode={code:string;verifier:string;redirectUri:string};
export type CalendarGrant=DesktopAuthCode|{refreshToken:string};
export type CalendarCredentials={accessToken:string;refreshToken:string};
interface LoopbackProvider {
  label:"Google"|"Outlook";
  endpoint:string;
  redirectHost:"127.0.0.1"|"localhost";
  path:"/oauth2/callback"|"/outlook/callback";
  params:Record<string,string>;
}
export function googleLoopbackCode(
  client:GoogleDesktopClient,open:(url:string)=>Promise<void>,cancel:AbortSignal,
):Promise<DesktopAuthCode>{
  return loopbackCalendarCode(client,open,cancel,{label:"Google",endpoint:authorizeEndpoint,
    redirectHost:"127.0.0.1",path:"/oauth2/callback",params:{scope:GOOGLE_CALENDAR_SCOPE,access_type:"offline",prompt:"select_account consent"}});
}
export async function loopbackCalendarCode(
  client:GoogleDesktopClient,open:(url:string)=>Promise<void>,cancel:AbortSignal,provider:LoopbackProvider,
):Promise<DesktopAuthCode>{
  cancel.throwIfAborted();
  const signal=AbortSignal.any([cancel,AbortSignal.timeout(120_000)]);
  const state=randomBytes(32).toString("base64url"),verifier=randomBytes(48).toString("base64url");
  const challenge=createHash("sha256").update(verifier).digest("base64url");
  return new Promise((resolve,reject)=>{
    let redirectUri="",settled=false;
    const server=createServer({maxHeaderSize:8192,requestTimeout:5000,headersTimeout:5000},(req,res)=>{
      res.setHeader("Cache-Control","no-store");
      res.setHeader("Content-Type","text/plain; charset=utf-8");
      res.setHeader("Connection","close");
      const raw=req.url??"";
      let incoming:URL|undefined;
      try{if(raw.startsWith(provider.path+"?")&&raw.length<=8192)incoming=new URL(raw,redirectUri);}
      catch{/* invalid requests do not consume the callback */}
      if(!redirectUri||req.method!=="GET"||!incoming||incoming.pathname!==provider.path||
        req.headers.host!==new URL(redirectUri).host||incoming.searchParams.getAll("state").length!==1||
        !verifyState(incoming.searchParams.get("state"),state)){
        res.writeHead(400).end("Invalid OAuth callback. You may return to Study Anchor.");return;
      }
      const codes=incoming.searchParams.getAll("code"),errors=incoming.searchParams.getAll("error");
      if(errors.length===1&&codes.length===0){
        res.writeHead(400).end("Calendar authorization was not granted.");
        finish(new Error("未授予 "+provider.label+" 日历读取权限。"));return;
      }
      if(codes.length!==1||errors.length||!isOAuthToken(codes[0])){
        res.writeHead(400).end("Invalid OAuth callback.");return;
      }
      res.writeHead(200).end("Authorization response received. Return to Study Anchor to check the result.");
      finish(null,codes[0]);
    });
    function finish(error:Error|null,code?:string){
      if(settled)return;
      settled=true;
      signal.removeEventListener("abort",aborted);
      server.close();
      if(error){server.closeAllConnections();reject(error);}
      else resolve({code:code!,verifier,redirectUri});
    }
    function aborted(){finish(new Error(signal.aborted&&cancel.aborted?provider.label+" 日历授权已取消。":provider.label+" 日历授权超时，请重试。"));}
    signal.addEventListener("abort",aborted,{once:true});
    server.once("error",()=>finish(new Error("无法启动本机日历授权回调。")));
    server.listen({host:"127.0.0.1",port:0,signal},()=>{
      if(settled||signal.aborted){aborted();return;}
      const addr=server.address();
      if(!addr||typeof addr==="string"){finish(new Error("无法启动本机授权回调。"));return;}
      redirectUri="http://"+provider.redirectHost+":"+addr.port+provider.path;
      const url=new URL(provider.endpoint);
      url.search=new URLSearchParams({client_id:client.id,redirect_uri:redirectUri,response_type:"code",
        state,code_challenge:challenge,code_challenge_method:"S256",...provider.params}).toString();
      void Promise.resolve().then(()=>open(url.href)).catch(()=>finish(new Error("无法打开系统浏览器。")));
    });
  });
}

export type GoogleTransport=typeof fetch;
export async function boundedGoogleJson(response:Response,limit:number):Promise<unknown>{
  if(!response.body)throw new Error("Google 返回空响应。");
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];
  let size=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.length;
      if(size>limit)throw new Error("Google 响应超过安全限制。");
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  }catch{
    await reader.cancel().catch(()=>undefined);
    throw new Error("无法读取 Google 响应。");
  }finally{reader.releaseLock();}
}

export class GoogleAuthorizationExpired extends Error {
  constructor(label:"Google"|"Outlook"="Google"){super(label+" 日历授权已失效，请重新连接。");}
}
export async function exchangeGoogleToken(
  client:GoogleDesktopClient,grant:CalendarGrant,
  signal:AbortSignal,transport:GoogleTransport,
):Promise<CalendarCredentials>{
  const fresh="code" in grant;
  const body=new URLSearchParams({client_id:client.id,...(client.secret?{client_secret:client.secret}:{}),
    ...(fresh?{grant_type:"authorization_code",code:grant.code,code_verifier:grant.verifier,redirect_uri:grant.redirectUri}
      :{grant_type:"refresh_token",refresh_token:grant.refreshToken})});
  let res:Response;
  try{
    res=await transport(tokenEndpoint,{method:"POST",body,redirect:"error",
      headers:{"Content-Type":"application/x-www-form-urlencoded","Accept":"application/json"},
      signal:AbortSignal.any([signal,AbortSignal.timeout(15_000)])});
  }catch{throw new Error("无法连接 Google 授权服务，请检查网络后重试。");}
  const value=await boundedGoogleJson(res,32*1024) as Record<string,unknown>|null;
  if(!res.ok){
    if(!fresh&&value?.error==="invalid_grant")throw new GoogleAuthorizationExpired();
    throw new Error("Google 未接受授权请求，请检查桌面 OAuth 客户端配置或重新授权。");
  }
  if(!value||!isOAuthToken(value.access_token)||typeof value.token_type!=="string"||
    value.token_type.toLowerCase()!=="bearer"||
    ((fresh||value.scope!==undefined)&&value.scope!==GOOGLE_CALENDAR_SCOPE))
    throw new Error("Google 日历没有返回所需的只读权限。");
  const refresh=value.refresh_token??(!fresh?grant.refreshToken:null);
  if(!isOAuthToken(refresh))throw new Error("未获得 Google 日历的持续读取授权，请重新连接。");
  return {accessToken:value.access_token,refreshToken:refresh};
}
