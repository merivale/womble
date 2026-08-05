// The whole of this demo's test scaffolding. Everything it uses comes from
// `@merivale/womble/testing`, the test-only half of the public contract —
// nothing here reaches into the library.
//
// `load()` is the part worth copying. It runs the real lifecycle rather than a
// shortcut:
//
//  1. **Define, with no DOM in scope.** That is exactly what a server does: the
//     definition goes into the registry and no custom element is registered.
//  2. **Stringify the call site.** The markup a test hydrates is therefore
//     genuine server output, not something the test hand-wrote — so every DOM
//     test is also a small server/client parity check.
//  3. **Load that markup into a fresh page, then define again.** Now there is a
//     DOM, so this pass registers real custom elements, which upgrades and
//     hydrates the markup already there. That is the order a real page loads
//     in: server HTML first, the client bundle second.
//
// And a rule worth copying with it: **a test that says nothing about reports is
// asserting there were none.** Womble degrades rather than throwing, so a
// component that never hydrated fails silently, and a test without this passes.

import { afterEach, beforeEach } from "@std/testing/bdd";
import { FakeTime } from "@std/testing/time";
import {
  type HtmlResult,
  type LogEntry,
  type StoreSeed,
  withStores,
} from "womble";
import {
  assertNoLogs,
  captureLogs,
  flush,
  mount,
  teardownDom,
} from "womble/testing";
import { defineComponents } from "../components/mod.ts";

export type TestPage = {
  /** Server-renders `markup`, loads it into a fresh page, and hydrates it. Returns that page's document. */
  load: (markup: HtmlResult) => Promise<Document>;
  /** Server-renders `markup` and returns the string, without ever opening a page. */
  serve: (markup: HtmlResult) => Promise<string>;
  /** Loads markup a test authored by hand — stale server output, an attribute nothing would write. */
  loadMarkup: (markup: string) => Promise<Document>;
  /**
   * `load`, inside a `withStores` scope — what a route does for a store whose
   * value belongs to one request. Interpolate `storeSeeds()` into the markup
   * and the page carries that value to the browser, which is also what gives
   * each test a store it hasn't inherited from the last one.
   */
  loadSeeded: (
    seeds: readonly StoreSeed[],
    markup: () => HtmlResult,
  ) => Promise<Document>;
  /** Declares a report this test expects. Anything else reported still fails. */
  expectReport: (kind: LogEntry["kind"]) => void;
  /** Everything reported so far, live. */
  readonly reports: LogEntry[];
};

export const testPage = (): TestPage => {
  let reports: LogEntry[] = [];
  let restore = () => {};
  let expected: string[] = [];

  beforeEach(() => {
    expected = [];
    ({ entries: reports, restore } = captureLogs());
  });

  afterEach(() => {
    const collected = [...reports];
    restore();
    teardownDom();
    assertNoLogs(unexpected(collected, expected));
  });

  const serve = async (markup: HtmlResult): Promise<string> => {
    await defineComponents();
    return String(markup);
  };

  const loadMarkup = async (markup: string): Promise<Document> => {
    const { document } = await mount(markup);
    await defineComponents();
    await flush();
    return document;
  };

  return {
    load: async (markup) => loadMarkup(await serve(markup)),
    serve,
    loadMarkup,
    loadSeeded: async (seeds, markup) => {
      await defineComponents();
      // The scope is a stack unwound in a `finally`, so the stringify has to
      // happen inside the callback rather than after it.
      return loadMarkup(withStores(seeds, () => String(markup())));
    },
    expectReport: (kind) => expected.push(kind),
    get reports() {
      return reports;
    },
  };
};

const unexpected = (
  collected: readonly LogEntry[],
  expected: readonly string[],
): LogEntry[] => {
  const left = [...collected];
  for (const kind of expected) {
    const index = left.findIndex((entry) => entry.kind === kind);
    if (index === -1) {
      throw new Error(
        `expected a "${kind}" report, got ${
          collected.length === 0
            ? "none"
            : collected.map((entry) => entry.kind).join(", ")
        }`,
      );
    }
    left.splice(index, 1);
  }
  return left;
};

/**
 * Fake timers, for the components that wait: an async action's simulated
 * latency, an effect's interval.
 *
 * `advance` is `tickAsync` plus a microtask drain, and the drain is the part
 * that matters. Advancing the clock resolves the timer's own promise, but an
 * async action commits from a `.then` further down that chain — so without it
 * the DOM is asserted on one hop too early. Pair every call with `restore()`
 * in a `finally`.
 */
export const fakeTime = (
  start?: Date,
): {
  advance: (ms: number) => Promise<void>;
  restore: () => void;
} => {
  const time = start === undefined ? new FakeTime() : new FakeTime(start);
  return {
    advance: async (ms: number) => {
      await time.tickAsync(ms);
      await time.runMicrotasks();
    },
    restore: () => time.restore(),
  };
};

/** Dispatches a bubbling event of `type` on `element` — how a test drives anything a click can't. */
export const fire = (element: Element, type: string): void => {
  element.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
};

/** The text content of the first match, trimmed of the whitespace a template's indentation leaves behind. */
export const text = (root: ParentNode, selector: string): string =>
  (root.querySelector(selector)?.textContent ?? "").trim();

/** Every match's trimmed text content. */
export const texts = (root: ParentNode, selector: string): string[] =>
  [...root.querySelectorAll(selector)].map((element) =>
    (element.textContent ?? "").trim(),
  );
