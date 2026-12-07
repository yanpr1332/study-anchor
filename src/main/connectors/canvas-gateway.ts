import { validateCanvasInstance } from "./canvas-api";
import type { CanvasReadSource } from "./canvas-sync";
import { parseCanvasCourseId, type CanvasAssignment, type CanvasCourse } from "../../shared/canvas-model";
import type { CanvasCalendarEvent } from "../../shared/canvas-calendar-model";
import { validCivilDay } from "../../shared/planning-model";

const ROOT = "/integrations/canvas/";
export const SJTU_CANVAS = "https://oc.sjtu.edu.cn";
type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

function invalid(): never { throw new Error("Canvas 授权服务返回了无效数据。"); }
function obj(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
}
function label(value: unknown, max = 500): string {
  if (typeof value !== "string" || value.length > max) return invalid();
  return value;
}
function timestamp(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || value.length > 64 || !Number.isFinite(Date.parse(value))) return invalid();
  return value;
}
function rows<T extends { id: number }>(value: unknown, map: (raw: Record<string, unknown>) => T): T[] {
  if (!Array.isArray(value) || value.length > 1000) return invalid();
  const result = value.map(v => map(obj(v)));
  if (new Set(result.map(row => row.id)).size !== result.length) return invalid();
  return result;
}

/**
 * Only for a managed launch with a dedicated Canvas gateway credential and
 * deployment-pinned origin. Never a Canvas or Supabase token. No IPC inputs.
 */
export class ManagedCanvasGateway {
  constructor(
    private readonly host: string,
    private readonly bearer: string,
    private readonly transport: Fetcher = (url, init) => fetch(url, init),
  ) {
    if (validateCanvasInstance(host) !== host || host === SJTU_CANVAS ||
        !/^[A-Za-z0-9_~+./=\x2D]{16,4096}$/.test(bearer)) {
      throw new Error("Canvas 授权服务未正确配置。");
    }
  }

  browserEntry(): string { return this.host + ROOT + "connect"; }

  private async request(path: "status" | "courses" | "assignments" | "events" | "disconnect",
    params?: Record<string, string>): Promise<unknown> {
    const url = new URL(ROOT + path, this.host);
    if (params) url.search = new URLSearchParams(params).toString();
    let response: Response;
    try {
      response = await this.transport(url.href, {
        method: path === "disconnect" ? "POST" : "GET",
        headers: { authorization: "Bearer " + this.bearer, accept: "application/json" },
        redirect: "error", credentials: "omit", cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new Error("Canvas network unavailable");
    }
    if (response.status === 401 || response.status === 409) throw new Error("Canvas token is invalid or expired");
    if (response.status === 403) throw new Error("Canvas access denied");
    if (response.status === 429) throw new Error("Canvas rate limit reached");
    if (!response.ok) throw new Error("Canvas gateway HTTP " + response.status);
    if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) return invalid();
    const reader = response.body?.getReader();
    if (!reader) return invalid();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let body = "", size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 2_000_000) return invalid();
        body += decoder.decode(value, { stream: true });
      }
      return JSON.parse(body + decoder.decode()) as unknown;
    } catch {
      return invalid();
    } finally {
      void reader.cancel().catch(() => {});
    }
  }

  async connectedAccount(): Promise<number | null> {
    const payload = obj(await this.request("status"));
    if (payload.connected === false && payload.canvasUserId === null) return null;
    if (payload.connected !== true) return invalid();
    return parseCanvasCourseId(payload.canvasUserId);
  }

  async disconnect(userId: number): Promise<void> {
    if (obj(await this.request("disconnect", { canvasUserId: String(parseCanvasCourseId(userId)) })).disconnected !== true) {
      return invalid();
    }
  }

  reader(userId: number): CanvasReadSource {
    const canvasUserId = String(parseCanvasCourseId(userId));
    return {
      origin: SJTU_CANVAS,
      getCurrentUserId: async () => userId,
      listCourses: async (): Promise<CanvasCourse[]> => rows(await this.request("courses", { canvasUserId }), row => ({
        id: parseCanvasCourseId(row.id), name: label(row.name), courseCode: label(row.courseCode),
      })),
      listAssignments: async (input): Promise<CanvasAssignment[]> => {
        const courseId = parseCanvasCourseId(input);
        return rows(await this.request("assignments", { canvasUserId, courseId: String(courseId) }), row => {
          if (row.courseId !== courseId) return invalid();
          let htmlUrl: string | null = null;
          if (row.htmlUrl !== null) {
            try {
              const url = new URL(label(row.htmlUrl, 2048));
              if (url.origin !== SJTU_CANVAS || url.username || url.password) return invalid();
              htmlUrl = url.href;
            } catch { return invalid(); }
          }
          const pointsPossible = row.pointsPossible;
          if (pointsPossible !== null && (typeof pointsPossible !== "number" || !Number.isFinite(pointsPossible))) return invalid();
          return { id: parseCanvasCourseId(row.id), courseId, name: label(row.name),
            dueAt: timestamp(row.dueAt), htmlUrl, pointsPossible };
        });
      },
      listCalendarEvents: async (input, start, end): Promise<CanvasCalendarEvent[]> => {
        const courseId = parseCanvasCourseId(input);
        if (!validCivilDay(start) || !validCivilDay(end) || start > end ||
            Date.parse(end) - Date.parse(start) > 200 * 86_400_000) return invalid();
        return rows(await this.request("events", { canvasUserId, courseId: String(courseId), start, end }), row => {
          if (row.courseId !== courseId) return invalid();
          const day = row.allDayDate;
          if (day !== null && (typeof day !== "string" || !validCivilDay(day))) return invalid();
          return { id: parseCanvasCourseId(row.id), courseId, title: label(row.title, 120),
            startAt: timestamp(row.startAt), endAt: timestamp(row.endAt), allDayDate: day };
        });
      },
    };
  }
}
