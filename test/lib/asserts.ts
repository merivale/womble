// The suite's assertion vocabulary: two assertions that name what they check,
// so a failure says what actually happened rather than "expected false to equal
// true". Markup comparison is the harness's `ctx.markup`, which hands back the
// string an ordinary `assertEquals` can diff.

import { AssertionError } from "@std/assert";
import type { LogEntry } from "womble/testing";

/**
 * One report a test expects Womble to make. `kind` is always required — it's
 * the part of a report a consumer switches on — while `component` and message
 * `includes` fragments are for the cases where they're the behaviour under
 * test.
 */
export type ExpectedReport = {
  kind: LogEntry["kind"];
  /** `null` where the report has no component to name — a store's, which carries its own id in the message instead. */
  component?: string | null;
  includes?: readonly string[];
  /** Whether this report carries a `detail` — which can't be inferred from `kind`, and decides how the default logger prints it. */
  hasDetail?: boolean;
};

/**
 * Compares what was reported against what the test said to expect, in order.
 *
 * Every failure prints the whole captured list, because "one report, and it was
 * the wrong one" and "two reports" are the two ways this fails and neither is
 * diagnosable from a count.
 */
export const assertReports = (
  entries: readonly LogEntry[],
  expected: readonly ExpectedReport[],
): void => {
  const fail = (why: string): never => {
    throw new AssertionError(`${why}\n\nreported:\n${listing(entries)}`);
  };
  if (entries.length !== expected.length) {
    fail(`expected ${expected.length} report(s), got ${entries.length}`);
  }
  expected.forEach((want, index) => {
    const got = entries[index];
    const at = `report ${index}`;
    if (got.level !== "error") fail(`${at}: expected level "error"`);
    if (got.kind !== want.kind) {
      fail(`${at}: expected kind "${want.kind}", got "${got.kind}"`);
    }
    if (want.component !== undefined && got.component !== want.component) {
      fail(
        `${at}: expected component "${want.component}", got "${got.component}"`,
      );
    }
    for (const fragment of want.includes ?? []) {
      if (!got.message.includes(fragment)) {
        fail(`${at}: expected the message to include "${fragment}"`);
      }
    }
    if (want.hasDetail !== undefined && "detail" in got !== want.hasDetail) {
      fail(
        `${at}: expected ${want.hasDetail ? "a" : "no"} detail, got ${
          "detail" in got ? JSON.stringify(String(got.detail)) : "none"
        }`,
      );
    }
  });
};

const listing = (entries: readonly LogEntry[]): string =>
  entries.length === 0
    ? "  (nothing)"
    : entries
        .map(
          (entry) =>
            `  - [${entry.kind}] <${entry.component}> ${entry.message}`,
        )
        .join("\n");

/** Node identity — "this node was reused, not rebuilt", which is most of what patching promises. */
export const assertSameNode = (
  actual: Node | null,
  expected: Node | null,
  message = "expected the same DOM node",
): void => {
  if (actual === expected) return;
  throw new AssertionError(
    `${message}\n  expected: ${describe(expected)}\n  actual:   ${describe(
      actual,
    )}`,
  );
};

const describe = (node: Node | null): string =>
  node === null
    ? "null"
    : node.nodeType === 1
      ? `<${(node as Element).localName}> ${(node as Element).outerHTML}`
      : JSON.stringify(node.textContent);
