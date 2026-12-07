export const CANVAS_PAIR_ROOT = "/integrations/canvas/device/";
export const CANVAS_PAIR_TTL_MS = 5 * 60_000;
export const CANVAS_PAIR_PROOF = /^[A-Za-z0-9_-]{43}$/;
export const CANVAS_PAIR_TICKET = /^[0-9a-f]{32}$/;
export const CANVAS_PAIR_CODE = /^[0-9A-F]{6}-[0-9A-F]{6}$/;

export interface CanvasManagedOpenResult {
  opened: true;
  pairing?: { code: string; expiresAt: string };
}
