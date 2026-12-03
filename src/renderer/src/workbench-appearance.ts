export const APPEARANCE_KEY="ate.workbench-appearance.v1";
export const MAX_IMAGE_BYTES=2*1024*1024;
export const MAX_IMAGE_SIDE=4096;
export const MAX_BACKGROUND_BLUR=24;

export const PALETTES=["sage","ocean","violet","terracotta"] as const;
export type Palette=typeof PALETTES[number];
export const BACKGROUND_KINDS=["none","solid","gradient","image"] as const;
export type BackgroundKind=typeof BACKGROUND_KINDS[number];
export type WorkbenchAppearance={
  palette:Palette;
  kind:BackgroundKind;
  from:string;
  to:string;
  opacity:number;
  blur:number;
  image:string|null;
};
export const DEFAULT_APPEARANCE:Readonly<WorkbenchAppearance>=Object.freeze({
  palette:"sage",kind:"none",from:"#a9c6bc",to:"#b9cae4",opacity:65,blur:0,image:null,
});

const colorPattern=/^#[0-9a-f]{6}$/i;
const imagePattern=/^data:image\/(?:png;base64,iVBORw0KGgo|jpeg;base64,\/9j\/|webp;base64,UklGR)[A-Za-z0-9+/]*={0,2}$/;
// MIME, initial raster signature, and size are restricted; SVG, URLs and
// file paths never enter CSS or storage.
export function isBackgroundImage(value:unknown):value is string{
  if(typeof value!=="string"||value.length>32+Math.ceil(MAX_IMAGE_BYTES/3)*4||
      !imagePattern.test(value))return false;
  const data=value.slice(value.indexOf(",")+1);
  if(data.length%4!==0||data.length/4*3-(data.endsWith("==")?2:data.endsWith("=")?1:0)>MAX_IMAGE_BYTES)return false;
  if(!value.startsWith("data:image/webp;"))return true;
  try{return atob(data.slice(0,16)).slice(8)==="WEBP";}
  catch{return false;}
}
const boundedInt=(value:unknown,max:number,fallback:number)=>
  typeof value==="number"&&Number.isFinite(value)?Math.max(0,Math.min(max,Math.round(value))):fallback;
const color=(value:unknown,fallback:string)=>
  typeof value==="string"&&colorPattern.test(value)?value.toLowerCase():fallback;
function inSet<T extends string>(value:unknown,options:readonly T[],fallback:T):T{
  return typeof value==="string"&&options.some(option=>option===value)?value as T:fallback;
}
export function normalizeAppearance(value:unknown):WorkbenchAppearance{
  const source=value&&typeof value==="object"?value as Record<string,unknown>:{};
  const image=isBackgroundImage(source.image)?source.image:null;
  const kind=inSet(source.kind,BACKGROUND_KINDS,DEFAULT_APPEARANCE.kind);
  return {
    palette:inSet(source.palette,PALETTES,DEFAULT_APPEARANCE.palette),
    kind:kind==="image"&&!image?"none":kind,
    from:color(source.from,DEFAULT_APPEARANCE.from),to:color(source.to,DEFAULT_APPEARANCE.to),
    opacity:boundedInt(source.opacity,100,DEFAULT_APPEARANCE.opacity),
    blur:boundedInt(source.blur,MAX_BACKGROUND_BLUR,DEFAULT_APPEARANCE.blur),image,
  };
}
export function loadAppearance(raw:string|null):WorkbenchAppearance{
  try{return normalizeAppearance(raw===null?null:JSON.parse(raw));}
  catch{return {...DEFAULT_APPEARANCE};}
}
export function backgroundPaint(prefs:WorkbenchAppearance):string|undefined{
  switch(prefs.kind){
    case "solid":return prefs.from;
    case "gradient":return `linear-gradient(135deg, ${prefs.from}, ${prefs.to})`;
    case "image":return prefs.image?`url("${prefs.image}") center / cover no-repeat`:undefined;
    default:return undefined;
  }
}
const imageTypes=["image/png","image/jpeg","image/webp"];
export async function readBackgroundImage(file:File):Promise<string>{
  if(!imageTypes.includes(file.type)||file.size===0||file.size>MAX_IMAGE_BYTES)
    throw new Error("请选择不超过 2 MiB 的 PNG、JPEG 或 WebP 图片。");
  const data=await new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>typeof reader.result==="string"?resolve(reader.result):reject(new Error("无法读取这张图片。"));
    reader.onerror=reader.onabort=()=>reject(new Error("无法读取这张图片。"));
    reader.readAsDataURL(file);
  });
  if(!isBackgroundImage(data))throw new Error("文件内容与受支持的图片格式不符。");
  const decoded=new Image();
  decoded.src=data;
  try{await decoded.decode();}
  catch{throw new Error("这张图片无法解码，请换一张。");}
  if(!decoded.naturalWidth||!decoded.naturalHeight||
      decoded.naturalWidth>MAX_IMAGE_SIDE||decoded.naturalHeight>MAX_IMAGE_SIDE)
    throw new Error("图片的宽和高均不能超过 4096 像素。");
  return data;
}
