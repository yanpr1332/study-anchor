import {describe, expect, it, vi} from "vitest";
import {DesktopTrayController} from "./desktop-tray-controller";
import {DESKTOP_TRAY_SHORTCUT, type DesktopTrayCommand} from "../shared/desktop-tray-model";

function setup(supported = true) {
  let choose!: (command: DesktopTrayCommand) => void;
  let shortcut!: () => void;
  let now = 0;
  const destroy = vi.fn();
  const host = {
    createTray: vi.fn((callback: typeof choose, _quit: () => void) => {
      choose = callback;
      return {destroy};
    }),
    register: vi.fn((_key: string, callback: () => void) => {
      shortcut = callback;
      return true;
    }),
    unregister: vi.fn(), revealAndSignal: vi.fn(), quit: vi.fn(),
  };
  const controller = new DesktopTrayController(supported, host, () => now);
  return {controller, host, destroy, click: (cmd: DesktopTrayCommand) => choose(cmd),
    press: () => shortcut(), advance: (ms: number) => { now += ms; }};
}

describe("desktop quick entry", () => {
  it("starts off, installs once and releases only its shortcut", () => {
    const {controller, host, destroy, click} = setup();
    expect(controller.status()).toEqual({enabled: false, tray: "off", shortcut: "off"});
    expect(host.register).not.toHaveBeenCalled();
    expect(() => controller.setEnabled("yes")).toThrow();
    controller.setEnabled(true);
    controller.setEnabled(true);
    expect(host.createTray).toHaveBeenCalledTimes(1);
    expect(host.register).toHaveBeenCalledTimes(1);
    click("capture");
    controller.close();
    controller.close();
    expect(controller.take()).toBeNull();
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(host.unregister.mock.calls).toEqual([[DESKTOP_TRAY_SHORTCUT]]);
  });

  it("delivers the latest menu or shortcut action once and expires old actions", () => {
    const {controller, click, press, advance, host} = setup();
    controller.setEnabled(true);
    click("search");
    click("notifications");
    expect(controller.take()).toBe("notifications");
    expect(controller.take()).toBeNull();
    press();
    expect(controller.take()).toBe("panel");
    click("overview");
    advance(15_000);
    expect(controller.take()).toBeNull();
    expect(host.revealAndSignal).toHaveBeenCalledTimes(4);
  });

  it("retries a blocked shortcut independently of an active tray", () => {
    const {controller, host} = setup();
    host.register.mockReturnValueOnce(false);
    expect(controller.setEnabled(true)).toEqual({enabled: true, tray: "active", shortcut: "unavailable"});
    expect(controller.setEnabled(true).shortcut).toBe("active");
    expect(host.createTray).toHaveBeenCalledTimes(1);
  });

  it("preserves shortcut access if native tray initialization fails", () => {
    const {controller, host, press} = setup();
    host.createTray.mockImplementationOnce(() => { throw Error("unavailable"); });
    expect(controller.setEnabled(true)).toEqual({enabled: true, tray: "unavailable", shortcut: "active"});
    press();
    expect(controller.take()).toBe("panel");
  });

  it("never installs system resources on unsupported platforms", () => {
    const {controller, host} = setup(false);
    expect(controller.setEnabled(true)).toEqual({enabled: false, tray: "unsupported", shortcut: "unsupported"});
    expect(host.createTray).not.toHaveBeenCalled();
    expect(host.register).not.toHaveBeenCalled();
  });
});
