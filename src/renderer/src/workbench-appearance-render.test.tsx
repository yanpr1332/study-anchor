import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,expect,it,vi} from "vitest";
import App from "./App";
import WorkbenchAppearance,{WorkbenchBackdrop} from "./WorkbenchAppearance";
import {APPEARANCE_KEY,DEFAULT_APPEARANCE} from "./workbench-appearance";

afterEach(()=>vi.unstubAllGlobals());

it("keeps the sidebar's existing theme setting and shows the saved backdrop on the workbench",()=>{
  vi.stubGlobal("window",{localStorage:{getItem:(key:string)=>key===APPEARANCE_KEY?
    JSON.stringify({...DEFAULT_APPEARANCE,kind:"solid",from:"#accbee"}):key==="ate.theme"?"dark":null}});
  const html=renderToStaticMarkup(<App/>);
  expect(html).toContain(">工作台外观</button>");
  expect(html).toContain('<option value="dark" selected="">');
  expect(html).toContain('data-wb-background="solid"');
  expect(html).toContain('style="background:#accbee;opacity:0.65;filter:blur(0px)"');
});

it("shows local-only controls, both gradient colors, and a save warning",()=>{
  const html=renderToStaticMarkup(<WorkbenchAppearance appearance={{...DEFAULT_APPEARANCE,kind:"gradient"}}
    onClose={()=>{}} onChange={()=>{}} storageWarning="仅本次生效"/>);
  for(const label of ["不会上传","渐变起点","渐变终点","背景不透明度","背景模糊","仅本次生效"])
    expect(html).toContain(label);
  expect(html).toContain('accept="image/png,image/jpeg,image/webp"');
});

it("does not render an invisible backdrop or expose it to assistive technology",()=>{
  const appearance={...DEFAULT_APPEARANCE,kind:"gradient" as const};
  expect(renderToStaticMarkup(<WorkbenchBackdrop appearance={{...appearance,opacity:0}}/>)).toBe("");
  expect(renderToStaticMarkup(<WorkbenchBackdrop appearance={appearance}/>)).toContain('aria-hidden="true"');
});
