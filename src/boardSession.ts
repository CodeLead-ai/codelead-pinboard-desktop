import { createBoardServer, type BoardServer } from "@codelead/pinboard/server";

/**
 * The board's server, started by the app in its own process: the package's `createBoardServer`, the
 * same code as `pinboard serve`, with its guards as they are, on 127.0.0.1 only.
 *
 * The port: the one used last time when it is free, so that what the page keeps in the browser's
 * storage of its origin (a collapsed column, the editor's preview) is there again; else a free port the
 * system picks. Never a port beyond this machine: `listen` binds 127.0.0.1.
 */
export interface BoardSession {
  readonly dir: string;
  readonly url: string;
  readonly port: number;
  readonly origin: string;
  close(): Promise<void>;
}

export interface SessionOptions {
  dir: string;
  /** The built page the server serves (the package's dist/page, copied into the app). */
  pageDir: string;
  /** The port to try first; a free one when it is taken or not given. */
  port?: number;
  log?: (line: string) => void;
  /** The home folder the board's rules and its `<home>/…` attachments read; the user's when not given (the end-to-end test gives its own). */
  home?: string;
  /**
   * The open workspace's projects on this computer, read with each request: a card's
   * `<project>:<path>` attachment is found in its project's folder wherever that folder is, and a file
   * attached from one is written in that form (the package's `projects` option).
   */
  projects?: () => ReadonlyArray<{ name: string; folder: string }>;
}

export async function startBoardSession(options: SessionOptions): Promise<BoardSession> {
  const server: BoardServer = createBoardServer({
    dir: options.dir,
    pageDir: options.pageDir,
    ...(options.log ? { log: options.log } : {}),
    ...(options.home ? { home: options.home } : {}),
    ...(options.projects ? { projects: options.projects } : {})
  });
  let address: { url: string; port: number };
  try {
    address = await server.listen(options.port ?? 0);
  } catch (error) {
    if (options.port === undefined || options.port === 0 || (error as NodeJS.ErrnoException).code !== "EADDRINUSE") {
      await server.close();
      throw error;
    }
    address = await server.listen(0);
  }
  let closed = false;
  return {
    dir: server.ctx.dir,
    url: address.url,
    port: address.port,
    origin: new URL(address.url).origin,
    close: async () => {
      if (closed) return;
      closed = true;
      await server.close();
    }
  };
}
