import type { FocusGuardListMode } from "./local-model";

/** Only narrow, reviewed launchers; never browsers, chat, shell, settings or recovery. */
export const NATIVE_FOCUS_TARGETS = [
  {id:"steam",label:"Steam"},
  {id:"epic",label:"Epic Games Launcher"},
] as const;
export type NativeFocusTarget = typeof NATIVE_FOCUS_TARGETS[number]["id"];

export function selectNativeFocusTargets(listMode: FocusGuardListMode, names: readonly string[]): NativeFocusTarget[] {
  if (new Set(names).size!==names.length ||
      names.some(name=>!NATIVE_FOCUS_TARGETS.some(target=>target.id===name)))
    throw Error("原生专注预览仅支持内置的应用名单。");
  const selected = NATIVE_FOCUS_TARGETS.filter(target=>listMode==="block" ? names.includes(target.id):!names.includes(target.id));
  if (!selected.length) throw Error("请选择至少一个本次要限制的应用。");
  return selected.map(target=>target.id);
}
