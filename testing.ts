/**
 * The testing entry point: a page to hydrate into, and the two waits a test
 * needs.
 *
 * The page is jsdom, which is not a browser. It has no layout and no
 * measurement, no canvas, no real CSS and no focus beyond the basics, and a DOM
 * move does not reproduce a real browser's disconnect/reconnect timing — so a
 * test about reparenting calls the callbacks directly. A divergence outside
 * that list is more likely jsdom's than a real bug.
 */

import { JSDOM } from "jsdom";
import { type LogEntry, setLogger } from "./src/log.ts";
import { resetStore as reset } from "./src/store.ts";

export type { LogEntry };

// deno-lint-ignore no-explicit-any
type Any = any;

// Everything a component, a template or a test can reach for. Copied onto the
// global rather than passed around, because that is where a browser has them.
const NAMES = [
  "Comment",
  "CustomEvent",
  "Document",
  "DocumentFragment",
  "Element",
  "Event",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLOptionElement",
  "HTMLSelectElement",
  "HTMLTemplateElement",
  "MutationObserver",
  "Node",
  "NodeFilter",
  "Text",
  "customElements",
  "document",
  "getComputedStyle",
  "navigator",
];

// A browser's globals are put on this process's, which has no type saying so.
const globals = (): Record<string, unknown> =>
  globalThis as unknown as Record<string, unknown>;

let dom: JSDOM | null = null;

/** Where the page is loaded from, for the parts of a document that are answers about its address. */
export type PageOptions = {
  /**
   * The document's own URL. Defaults to a local address rather than jsdom's
   * `about:blank`, which is not a page anything under test is written for: an
   * opaque origin has no session history to write, so `history.pushState("/x")`
   * throws a `SecurityError`, and a relative URL has nothing to resolve
   * against. A test that reads `?query=` or navigates passes its own.
   */
  url?: string;
};

export const setupDom = (
  markup = "",
  { url = "http://localhost/" }: PageOptions = {},
): Document => {
  teardownDom();
  dom = new JSDOM(`<!doctype html><html><body>${markup}</body></html>`, {
    url,
  });
  const window = dom.window as unknown as Record<string, unknown>;
  for (const name of NAMES) {
    if (name in window) globals()[name] = window[name];
  }
  globals().window = window;
  return dom.window.document;
};

export const teardownDom = (): void => {
  if (!dom) return;
  for (const name of [...NAMES, "window"]) delete globals()[name];
  dom.window.close();
  dom = null;
};

/** A fresh page holding this markup, ready for the definitions a client bundle would run. */
export const mount = async (
  markup: string,
  options?: PageOptions,
): Promise<{ document: Document; teardown: () => void }> => {
  const document = setupDom(markup, options);
  await flush();
  return { document, teardown: teardownDom };
};

/**
 * Drains the microtask queue, which is where `define()` parks its
 * `customElements.define` call — and with it the upgrade, hydration and first
 * render of every already-parsed matching element.
 *
 * A microtask, not a timer: a test that installs fake timers still has to be
 * able to get its definitions registered, and a `setTimeout` here would simply
 * never fire until that test advanced the clock it was trying to control.
 */
export const flush = (): Promise<void> =>
  new Promise((resolve) => queueMicrotask(resolve));

/** A full macrotask tick, for waiting past an async action's own `.then()` handlers. */
export const tick = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

/** `querySelector`, typed loosely so a test can reach a component's runtime-defined state properties and actions. */
export const q = (selector: string, root: ParentNode = document): Any =>
  root.querySelector(selector) as Any;

/** `querySelectorAll` as an array, typed loosely for the same reason as `q`. */
export const qa = (selector: string, root: ParentNode = document): Any[] =>
  [...root.querySelectorAll(selector)] as Any[];

export const captureLogs = (): {
  entries: LogEntry[];
  restore: () => void;
} => {
  const entries: LogEntry[] = [];
  const restore = setLogger((entry) => entries.push(entry));
  return { entries, restore };
};

export const assertNoLogs = (entries: readonly LogEntry[]): void => {
  if (entries.length === 0) return;
  throw new Error(
    `expected no reports, got:\n${entries
      .map((entry) => `  - [${entry.kind}] ${entry.message}`)
      .join("\n")}`,
  );
};

export const resetStore = (store: { readonly id: string }): void =>
  reset(store);
