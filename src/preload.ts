import { contextBridge, ipcRenderer } from "electron";

/**
 * The preload of the app's own page (src/shell), and of nothing else: the board's page has none.
 * It gives the page one object, `window.pinboard`, with three functions: call a method of the main
 * process by name (shellContract.ts lists them; the main process checks who calls), and hear the
 * state and the requests it sends. No Node, no ipcRenderer, nothing else reaches the page.
 *
 * Bundled as CommonJS (build/preload.cjs): a sandboxed preload cannot be a module.
 */
const CALL = "pinboard:call";
const STATE = "pinboard:state";
const REQUEST = "pinboard:request";

contextBridge.exposeInMainWorld("pinboard", {
  call: (method: string, ...args: unknown[]): Promise<unknown> => ipcRenderer.invoke(CALL, method, ...args),
  onState: (listener: (state: unknown) => void): void => {
    ipcRenderer.on(STATE, (_event, state: unknown) => listener(state));
  },
  onRequest: (listener: (request: unknown) => void): void => {
    ipcRenderer.on(REQUEST, (_event, request: unknown) => listener(request));
  }
});
