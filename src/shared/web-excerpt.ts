export const WEB_EXCERPT_BOUNDS={title:160,url:2048,text:80_000} as const;
export interface WebExcerptInput { title:string;url:string;text:string; }
const prefix="study-anchor-web:";
const badText=/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\uD800-\uDFFF]/u;

/** Source metadata only. Cutting, reading, searching and auditing never fetch this URL. */
export function sanitizeExcerptUrl(value:unknown):string{
  if(typeof value!=="string"||value.length>WEB_EXCERPT_BOUNDS.url)
    throw Error("来源地址无效或过长。");
  const raw=value.trim();
  if(!/^https?:\/\//iu.test(raw)||/[\s\\\x00-\x1f\x7f]/u.test(raw))
    throw Error("请输入完整的 HTTP 或 HTTPS 网页地址。");
  let url:URL;
  try{url=new URL(raw);}catch{throw Error("来源地址无效。");}
  if(!url.hostname||url.username||url.password||!["https:","http:"].includes(url.protocol))
    throw Error("来源地址不能包含账号或密码。");
  url.search="";url.hash="";
  if(url.href.length>WEB_EXCERPT_BOUNDS.url)throw Error("来源地址无效或过长。");
  return url.href;
}

export function parseWebExcerpt(raw:unknown):WebExcerptInput{
  if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("无效的网页摘录。");
  const input=raw as Record<string,unknown>;
  if(Object.keys(input).sort().join(",")!=="text,title,url"||
    typeof input.title!=="string"||typeof input.text!=="string"||
    input.title.length>WEB_EXCERPT_BOUNDS.title||input.text.length>WEB_EXCERPT_BOUNDS.text)
    throw Error("网页摘录字段无效或正文超过长度限制。");
  const title=input.title.trim(),text=input.text.replace(/\r\n?/gu,"\n").trim();
  if(!title||!text||/[\r\n\t]/u.test(title)||badText.test(input.title)||badText.test(input.text))
    throw Error("请填写单行标题及非空的纯文本正文。");
  return {title,text,url:sanitizeExcerptUrl(input.url)};
}

export function webExcerptSourcePath(url:string,digest:string):string{
  if(!/^[a-f0-9]{64}$/u.test(digest)||sanitizeExcerptUrl(url)!==url)throw Error("Invalid web excerpt source");
  return prefix+digest+"|"+url;
}

/** Lookup reads just the stored citation and never uses it as a file or fetch target. */
export function webExcerptUrl(source:string):string|null{
  if(!source.startsWith(prefix))return null;
  const pieces=source.slice(prefix.length).match(/^[a-f0-9]{64}\|(.+)$/u);
  if(!pieces)return null;
  try{return sanitizeExcerptUrl(pieces[1])===pieces[1]?pieces[1]:null;}
  catch{return null;}
}
