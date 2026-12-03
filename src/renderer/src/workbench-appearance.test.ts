/// <reference types="node" />
import {afterEach,describe,expect,it,vi} from "vitest";
import {
  MAX_IMAGE_BYTES,DEFAULT_APPEARANCE,backgroundPaint,isBackgroundImage,loadAppearance,readBackgroundImage,
} from "./workbench-appearance";
import {readFileSync} from "node:fs";
const css=readFileSync(new URL("./workbench-appearance.css",import.meta.url),"utf8");

const png="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jr1sAAAAASUVORK5CYII=";
afterEach(()=>vi.unstubAllGlobals());

describe("local workbench appearance",()=>{
  it("defaults gracefully and discards malformed preferences without changing unrelated theme state",()=>{
    expect(loadAppearance("no JSON")).toEqual(DEFAULT_APPEARANCE);
    expect(loadAppearance(JSON.stringify({palette:"url(x)",kind:"image",image:"file:///x",from:"#123ABC",
      to:"blue; color: red",opacity:105,blur:-2}))).toEqual({...DEFAULT_APPEARANCE,from:"#123abc",opacity:100});
  });
  it("restores bounded preferences and emits only the selected background",()=>{
    const prefs={...DEFAULT_APPEARANCE,palette:"ocean",kind:"image",image:png,opacity:33,blur:11} as const;
    expect(loadAppearance(JSON.stringify(prefs))).toEqual(prefs);
    expect(backgroundPaint(prefs)).toContain(png);
    expect(backgroundPaint({...prefs,kind:"gradient"})).toBe("linear-gradient(135deg, #a9c6bc, #b9cae4)");
    expect(backgroundPaint({...prefs,kind:"solid"})).toBe(DEFAULT_APPEARANCE.from);
    expect(backgroundPaint({...prefs,kind:"none"})).toBeUndefined();
  });
  it("rejects remote, vector, oversized, and disguised data",()=>{
    for(const value of [
      "http://host/image.png","blob:xyz","data:image/svg+xml;base64,Cg==",
      "data:image/png;base64,AAAA","data:image/webp;base64,UklGRgAAAABNQUxJ",
      png+'"',"data:image/png;base64,iVBORw0KGgo"+"A".repeat(MAX_IMAGE_BYTES*2),
    ])expect(isBackgroundImage(value)).toBe(false);
    expect(isBackgroundImage(png)).toBe(true);
    expect(isBackgroundImage("data:image/webp;base64,UklGRgAAAABXRUJQ")).toBe(true);
  });
  it("checks type and size before reading and rejects invalid or oversized decoded images",async()=>{
    let width=16,shouldDecode=true;
    vi.stubGlobal("FileReader",class{
      result=png;
      onload?:()=>void;
      readAsDataURL(){this.onload?.();}
    });
    vi.stubGlobal("Image",class{
      naturalWidth=width;
      naturalHeight=16;
      async decode(){if(!shouldDecode)throw new Error("bad data");}
    });
    const candidate=new File([new Uint8Array(12)],"background.png",{type:"image/png"});
    await expect(readBackgroundImage(candidate)).resolves.toBe(png);
    width=4097;
    await expect(readBackgroundImage(candidate)).rejects.toThrow("4096");
    shouldDecode=false;
    await expect(readBackgroundImage(candidate)).rejects.toThrow("无法解码");
    await expect(readBackgroundImage(new File(["<svg/>"],"x.svg",{type:"image/svg+xml"}))).rejects.toThrow("2 MiB");
    await expect(readBackgroundImage(new File([new Uint8Array(MAX_IMAGE_BYTES+1)],"x.png",{type:"image/png"})))
      .rejects.toThrow("2 MiB");
  });
  it("keeps palette accents readable on the surface, tint, and primary buttons in both modes",()=>{
    const luminance=(hex:string)=>[.2126,.7152,.0722].reduce((sum,weight,i)=>{
      const channel=Number.parseInt(hex.slice(i*2+1,i*2+3),16)/255;
      return sum+weight*(channel<=.04045?channel/12.92:((channel+.055)/1.055)**2.4);
    },0);
    const contrast=(a:string,b:string)=>{
      const [dark,light]=[luminance(a),luminance(b)].sort((x,y)=>x-y);
      return (light+.05)/(dark+.05);
    };
    const tokens=[...css.matchAll(/(:root(?:\[data-theme="dark"\])?\[data-palette="[^"]+"\])\{--accent:(#[a-f0-9]{6});--tint:(#[a-f0-9]{6})/g)];
    expect(tokens).toHaveLength(8);
    for(const [,selector,accent,tint] of tokens){
      const dark=selector.includes("data-theme");
      expect(contrast(accent,dark?"#202723":"#fcfcfa")).toBeGreaterThanOrEqual(4.5);
      expect(contrast(accent,tint)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(accent,dark?"#17231b":"#ffffff")).toBeGreaterThanOrEqual(4.5);
    }
  });
});
