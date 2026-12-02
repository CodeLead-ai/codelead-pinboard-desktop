import fs from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boardContext, createCard, createCards, initBoard, updateCard, waitsForDecision, type BoardContext } from "@codelead/pinboard/core";
import { pageLocation, type BoardPayload, type CardSummary, type NotificationsPayload } from "@codelead/pinboard/server";
import { startBoardSession, type BoardSession } from "../src/boardSession.js";
import { BoardWatch, readCounts, type WatchResult } from "../src/boardWatch.js";
import { trayCounts } from "../src/counts.js";

/** The installed package's built page, where the package itself says it is. */
const PAGE = pageLocation().dist;
const PEOPLE = [
  { id: "robin", kind: "person" as const, name: "Robin" },
  { id: "claude", kind: "agent" as const, name: "Claude Code" }
];

async function until<T>(read: () => T | Promise<T>, done: (value: T) => boolean, what: string, timeoutMs = 8000): Promise<T> {
  const end = Date.now() + timeoutMs;
  let last: T = await read();
  while (!done(last)) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}; last: ${JSON.stringify(last)}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
    last = await read();
  }
  return last;
}

function tile(id: number, type: string, column: string, more: Partial<CardSummary> = {}): CardSummary {
  return { id, type, title: `#${id}`, column, tags: [], author: "robin", created: "", updated: "", rank: 0, description: "", comments: 0, waitsOnYou: false, proposal: false, relations: 0, attachments: 0, file: "", hash: "", ...more };
}

describe("the two counts, by the page's own rules", () => {
  const board = {
    columns: [{ id: "inbox" }, { id: "pinned" }, { id: "done" }],
    cards: [
      tile(1, "decision", "pinned"),
      tile(2, "decision", "inbox", { decided: true }),
      tile(3, "decision", "done"),
      tile(4, "decision", "inbox", { archived: "2026-11-20T10:00:00Z" }),
      tile(5, "task", "inbox"),
      tile(6, "question", "inbox"),
      tile(7, "task", "inbox", { archived: "2026-11-20T10:00:00Z" })
    ]
  } as unknown as BoardPayload;
  const notes = { addressedByCard: { "5": 2, "6": 1, "7": 1, "99": 1 } } as unknown as NotificationsPayload;

  it("counts the cards whose tile shows @you (on the board, not archived), and the decisions that wait (not decided, not done, not archived)", () => {
    expect(trayCounts(board, notes)).toEqual({ addressed: 2, decisions: 1 });
  });

  it("counts the decisions by the package's own rule (waitsForDecision of @codelead/pinboard/core), the app keeping no copy of it", () => {
    const waiting = board.cards.filter((card) => waitsForDecision(card, board)).map((card) => card.id);
    expect(waiting).toEqual([1]);
    expect(trayCounts(board, notes).decisions).toBe(waiting.length);
    expect(fs.readFileSync(new URL("../src/counts.ts", import.meta.url), "utf8")).toMatch(/import \{ waitsForDecision \} from "@codelead\/pinboard\/core"/);
    expect(fs.existsSync(new URL("../src/pageRules.ts", import.meta.url))).toBe(false);
  });
});

describe("the counts read from the board's own server, kept current by its event stream", () => {
  let base = "";
  let dir = "";
  let ctx: BoardContext;
  let session: BoardSession;
  let watch: BoardWatch;
  const seen: WatchResult[] = [];
  const latest = (): WatchResult | undefined => seen[seen.length - 1];

  beforeAll(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), "pinboard-desktop-counts-"));
    const root = path.join(base, "repo");
    fs.mkdirSync(path.join(root, ".git"), { recursive: true });
    dir = path.join(root, "docs", "codelead", "board");
    ctx = boardContext({ dir, root });
    initBoard(ctx, { name: "counts-workspace", participants: PEOPLE });
    createCards(ctx, "robin", [{ type: "decision", title: "Pick the cache strategy", column: "pinned", fields: { ask: "A cache in memory or none? I recommend memory." } }], { tagCreator: false });
    createCards(ctx, "robin", [{ type: "task", title: "Write the cache layer" }], { tagCreator: false });
    session = await startBoardSession({ dir, pageDir: PAGE, log: () => undefined });
    watch = new BoardWatch(session.url, (result) => seen.push(result), { debounceMs: 30, reconnectMs: 200 });
    watch.start();
  });
  afterAll(async () => {
    watch?.close();
    await session?.close();
    await rm(base, { recursive: true, force: true });
  });

  it("serves the board on 127.0.0.1 only", () => {
    expect(new URL(session.url).hostname).toBe("127.0.0.1");
    expect(session.origin).toBe(`http://127.0.0.1:${session.port}`);
  });

  it("starts from what the page would show: one decision waits, nothing is addressed", async () => {
    await until(latest, (result) => result !== undefined, "the first counts");
    expect(latest()).toEqual({ counts: { addressed: 0, decisions: 1 } });
  });

  it("counts a card an agent addresses to the person, once the stream says so", async () => {
    createCard(ctx, "claude", { type: "question", title: "Which TTL?", description: "@robin which TTL should the cache use?" });
    await until(latest, (result) => result !== undefined && "counts" in result && result.counts.addressed === 1, "the addressed card");
    expect(latest()).toEqual({ counts: { addressed: 1, decisions: 1 } });
  });

  it("drops the decision once the person decides it", async () => {
    updateCard(ctx, 1, { as: "robin", changes: { fields: { decided: "A cache in memory" } } });
    await until(latest, (result) => result !== undefined && "counts" in result && result.counts.decisions === 0, "the decision taken");
    expect(latest()).toEqual({ counts: { addressed: 1, decisions: 0 } });
  });

  it("drops the addressed card once the person opens it on the page", async () => {
    const opened = await fetch(new URL("api/items/3?open=1", session.url));
    expect(opened.status).toBe(200);
    await until(latest, (result) => result !== undefined && "counts" in result && result.counts.addressed === 0, "the card opened");
    expect(latest()).toEqual({ counts: { addressed: 0, decisions: 0 } });
  });

  it("says the server's own words when the board cannot be read", async () => {
    const file = path.join(dir, "board.json");
    const good = fs.readFileSync(file, "utf8");
    fs.writeFileSync(file, "{ not json\n");
    try {
      const result = await readCounts(session.url);
      expect(result).toMatchObject({ problem: expect.stringMatching(/board\.json cannot be used: board\.json does not parse as JSON/) });
    } finally {
      fs.writeFileSync(file, good);
    }
  });
});

describe("the board's server port", () => {
  let base = "";
  let dir = "";

  beforeAll(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), "pinboard-desktop-port-"));
    dir = path.join(base, "board");
    initBoard(boardContext({ dir, root: base }), { name: "port-workspace", participants: PEOPLE });
  });
  afterAll(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it("takes the port used last time when it is free, and a free one when it is taken", async () => {
    const first = await startBoardSession({ dir, pageDir: PAGE, log: () => undefined });
    const port = first.port;
    await first.close();
    const again = await startBoardSession({ dir, pageDir: PAGE, port, log: () => undefined });
    expect(again.port).toBe(port);
    await again.close();

    const holder = http.createServer();
    await new Promise<void>((resolve) => holder.listen(0, "127.0.0.1", resolve));
    const taken = (holder.address() as AddressInfo).port;
    try {
      const moved = await startBoardSession({ dir, pageDir: PAGE, port: taken, log: () => undefined });
      expect(moved.port).not.toBe(taken);
      await moved.close();
    } finally {
      await new Promise((resolve) => holder.close(resolve));
    }
  });

  it("refuses a folder the server cannot serve, in the core's words", async () => {
    await expect(startBoardSession({ dir: path.join(base, "nothing"), pageDir: PAGE })).rejects.toThrow(/No board at .+ \(no board\.json there\)/);
  });
});
