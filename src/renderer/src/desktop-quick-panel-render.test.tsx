import {renderToStaticMarkup} from "react-dom/server";
import {afterEach, expect, it, vi} from "vitest";
import App from "./App";
import DesktopQuickPanel from "./DesktopQuickPanel";

afterEach(() => vi.unstubAllGlobals());

it("exposes the quick panel from the application sidebar", () => {
  vi.stubGlobal("window", {localStorage: {getItem: () => null}});
  expect(renderToStaticMarkup(<App/>)).toMatch(/aria-haspopup="dialog"[^>]*>桌面快捷面板</);
});

it("renders the local count, routes and platform fallback in the open dialog", () => {
  const html = renderToStaticMarkup(<DesktopQuickPanel enabled open pendingToday={3}
    onClose={() => {}} onCommand={() => {}}/>);
  expect(html).toContain("<strong>3</strong>");
  for (const label of ["快速新建", "全局搜索", "通知中心", "工作台", "仍可从侧栏打开此面板"]) {
    expect(html).toContain(label);
  }
  expect(html).not.toContain('checked=""');
});
