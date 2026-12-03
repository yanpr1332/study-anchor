export const DESKTOP_TRAY_SHORTCUT="CommandOrControl+Alt+Shift+K";
export const DESKTOP_TRAY_PREF="study-anchor.desktop-tray/1";
export const DESKTOP_TRAY_COMMANDS=["panel","capture","search","notifications","overview"] as const;
export type DesktopTrayCommand=typeof DESKTOP_TRAY_COMMANDS[number];
export type TrayAvailability="off"|"active"|"unavailable"|"unsupported";
export interface DesktopTrayStatus {
  enabled:boolean;
  tray:TrayAvailability;
  shortcut:TrayAvailability;
}
export function isDesktopTrayCommand(value:unknown):value is DesktopTrayCommand{
  return DESKTOP_TRAY_COMMANDS.some(command=>command===value);
}
