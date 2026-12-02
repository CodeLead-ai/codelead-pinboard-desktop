import http from "node:http";
import type { BoardPayload, NotificationsPayload, RefusalPayload } from "@codelead/pinboard/server";
import { trayCounts, type TrayCounts } from "./counts.js";

/**
 * The tray's counts, kept current the way the page keeps itself current: the app listens to the
 * server's own event stream (`GET /api/stream`, Server-Sent Events) like any open page, and when the
 * stream says the board, a card or the person's notifications changed, it reads the same two answers
 * the page reads (`GET /api/board`, `GET /api/notifications`) and counts them (counts.ts). No polling:
 * the server's folder watcher notices what an agent or an editor writes, and the stream says so.
 */
export type WatchResult = { counts: TrayCounts } | { problem: string };

export interface WatchOptions {
  /** How long to wait after a message before reading (messages come in bursts). Default 120 ms. */
  debounceMs?: number;
  /** How long to wait before connecting again when the stream ends while the board is open. Default 1 s. */
  reconnectMs?: number;
  log?: (line: string) => void;
}

/** The stream's messages after which the counts may differ. */
const CHANGES = new Set(["ready", "notifications", "card", "board"]);

async function readJson<T>(url: URL): Promise<{ ok: true; value: T } | { ok: false; problem: string }> {
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  const value = (await response.json()) as unknown;
  if (response.ok) return { ok: true, value: value as T };
  const refusal = value as Partial<RefusalPayload> & { error?: string };
  return { ok: false, problem: refusal.message ?? refusal.error ?? `The board's server answered ${response.status}.` };
}

/** Reads the two answers once and counts them. */
export async function readCounts(base: string): Promise<WatchResult> {
  const [board, notes] = await Promise.all([readJson<BoardPayload>(new URL("api/board", base)), readJson<NotificationsPayload>(new URL("api/notifications", base))]);
  if (!board.ok) return { problem: board.problem };
  if (!notes.ok) return { problem: notes.problem };
  return { counts: trayCounts(board.value, notes.value) };
}

export class BoardWatch {
  private request: http.ClientRequest | undefined;
  private debounce: NodeJS.Timeout | undefined;
  private reconnect: NodeJS.Timeout | undefined;
  private closed = false;
  private reading = false;
  private readAgain = false;
  private readonly debounceMs: number;
  private readonly reconnectMs: number;
  private readonly log: (line: string) => void;

  public constructor(
    private readonly base: string,
    private readonly listener: (result: WatchResult) => void,
    options: WatchOptions = {}
  ) {
    this.debounceMs = options.debounceMs ?? 120;
    this.reconnectMs = options.reconnectMs ?? 1000;
    this.log = options.log ?? (() => undefined);
  }

  public start(): void {
    this.connect();
  }

  public close(): void {
    this.closed = true;
    for (const timer of [this.debounce, this.reconnect]) if (timer) clearTimeout(timer);
    this.request?.destroy();
    this.request = undefined;
  }

  /** Reads the counts now (after any read in progress) and tells the listener. */
  public async refresh(): Promise<void> {
    if (this.closed) return;
    if (this.reading) {
      this.readAgain = true;
      return;
    }
    this.reading = true;
    try {
      do {
        this.readAgain = false;
        let result: WatchResult;
        try {
          result = await readCounts(this.base);
        } catch (error) {
          result = { problem: `The board's server does not answer (${error instanceof Error ? error.message : String(error)}).` };
        }
        if (!this.closed) this.listener(result);
      } while (this.readAgain && !this.closed);
    } finally {
      this.reading = false;
    }
  }

  private schedule(): void {
    if (this.closed) return;
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => void this.refresh(), this.debounceMs);
  }

  private retry(): void {
    if (this.closed || this.reconnect) return;
    this.request = undefined;
    this.reconnect = setTimeout(() => {
      this.reconnect = undefined;
      this.connect();
    }, this.reconnectMs);
  }

  private connect(): void {
    if (this.closed) return;
    const request = http.get(new URL("api/stream", this.base), { headers: { Accept: "text/event-stream" } }, (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        this.log(`Pinboard: the board's event stream answered ${response.statusCode ?? "nothing"}; trying again.`);
        this.retry();
        return;
      }
      response.setEncoding("utf8");
      let buffer = "";
      response.on("data", (chunk: string) => {
        buffer += chunk;
        for (let end = buffer.indexOf("\n\n"); end !== -1; end = buffer.indexOf("\n\n")) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const kind = /^event: *(.+)$/m.exec(block)?.[1]?.trim();
          if (kind !== undefined && CHANGES.has(kind)) this.schedule();
        }
      });
      response.on("end", () => this.retry());
      response.on("error", () => this.retry());
    });
    request.on("error", () => this.retry());
    this.request = request;
  }
}
