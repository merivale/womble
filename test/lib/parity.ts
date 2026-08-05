// A rule stated once and asserted on every substrate it applies to.
//
// Womble's central promise is that the server and the browser can't disagree,
// which makes "the server does X" and "the browser does X" two halves of one
// claim rather than two tests. A `parity` case writes the claim once and checks
// it against all three places a component meets an attribute somebody wrote:
// the server, a hand-authored page hydrating in the browser, and a client-side
// parent whose own render writes the tag.
//
// Note which markup the `page` substrate hydrates: the tag **as authored**, not
// the server's output. Server markup carries the *resolved* value of every
// declared prop, so hydrating it can't reach an unusable value and reports
// nothing — a fact worth its own test (step 10's parity chapter), but the
// opposite of what a resolution rule is about.
//
// Attributes are raw text here, not typed values, because that is what the
// cases this exists for are about — what a component does with the attribute
// somebody actually wrote, valid or not. For typed props, `ctx.ssr`/`ctx.mount`
// serialize through the library's own wire format instead.

import { it } from "@std/testing/bdd";
import { assertEquals } from "@std/assert";
import { type Definition, html, type HtmlResult, type Schema } from "womble";
import { flush, q } from "womble/testing";
import { assertReports, type ExpectedReport } from "./asserts.ts";
import type { Context } from "./harness.ts";

export type Substrate = "server" | "page" | "parent";

const ALL: readonly Substrate[] = ["server", "page", "parent"];

export type ParityCase<S extends Schema> = {
  /** Called once per substrate, so no state leaks between them. */
  component: () => Definition<S>;
  /** Attribute text exactly as a call site would write it — quoting is the runner's business. `null` writes a valueless attribute. */
  attributes?: Record<string, string | null>;
  /** Call-site children, as markup. */
  children?: string;
  /** The markup the component is expected to render, and the reports it's expected to make — the same on every substrate. */
  expect: { markup: string; reports?: readonly ExpectedReport[] };
  /** Narrow this when a rule genuinely doesn't apply to all three. An omission has to be deliberate. */
  substrates?: readonly Substrate[];
};

export const parity = <S extends Schema>(
  ctx: Context,
  name: string,
  testCase: ParityCase<S>,
): void => {
  it(name, async () => {
    for (const substrate of testCase.substrates ?? ALL) {
      await run(ctx, substrate, testCase);
    }
  });
};

const run = async <S extends Schema>(
  ctx: Context,
  substrate: Substrate,
  { component, attributes = {}, children, expect }: ParityCase<S>,
): Promise<void> => {
  const child = ctx.component(component());
  const tag = tagMarkup(child.tag, attributes, children);
  const where = `[${substrate}]`;
  const reports = expect.reports ?? [];

  if (substrate === "server") {
    assertEquals(inner(ctx.raw(tag), child.tag), expect.markup, where);
  } else if (substrate === "page") {
    await ctx.mountMarkup(tag);
    assertEquals(q(child.tag).innerHTML, expect.markup, where);
  } else {
    const parent = ctx.component({
      attributes: {},
      render: () => html([tag] as unknown as TemplateStringsArray),
    });
    await ctx.mount(parent);
    assertEquals(q(child.tag).innerHTML, expect.markup, where);
  }

  assertReports(ctx.logs, reports);
  ctx.logs.length = 0;
  await flush();
};

const tagMarkup = (
  tag: string,
  attributes: Record<string, string | null>,
  children?: string,
): string => {
  const written = Object.entries(attributes)
    .map(([name, value]) =>
      value === null ? ` ${name}` : ` ${name}=${quoted(value)}`,
    )
    .join("");
  return children === undefined
    ? `<${tag}${written}></${tag}>`
    : `<${tag}${written}>${children}</${tag}>`;
};

// Whichever quote character keeps the value literal, so a JSON attribute is
// written in a case the way it is at a call site rather than pre-escaped.
const quoted = (value: string): string =>
  value.includes('"') ? `'${value}'` : `"${value}"`;

// The component's own rendered markup, out of the tag the server wrapped it in.
const inner = (markup: string, tag: string): string =>
  markup.slice(markup.indexOf(">") + 1, markup.lastIndexOf(`</${tag}>`));

// The same idea one level up, for the wire format.
//
// A `parity` case is about an attribute somebody *wrote*; a `wire` case is
// about one Womble *serialized* — a hole that is a whole attribute value,
// resolved against the receiving island's declared type. Only a template can
// write one, which leaves two substrates rather than three: the server
// expanding the call site, and a client-side parent whose own render writes the
// same tag in the browser. What has to agree is what arrives — the attributes
// on the tag, and what the island rendered out of them.
//
// The island is named rather than generated here, because a tag name can't come
// out of a hole: the call site has to spell it, exactly as a consumer's would.

export type WireSubstrate = "server" | "parent";

const BOTH: readonly WireSubstrate[] = ["server", "parent"];

export type WireCase<S extends Schema> = {
  /** The island the call site writes to: the name whose `w-<name>` tag the call site spells out, and what that island is. */
  island?: { name: string; definition: () => Definition<S> };
  /** The call site, written once and rendered on both substrates. */
  call: () => HtmlResult;
  expect: {
    /** The tag's own attributes once the call site has written it, as `name=value`, sorted. */
    attributes?: readonly string[];
    /** What the island rendered out of what arrived. */
    markup?: string;
    /** What the far side parses back out, by property — which for a round trip is the whole claim. */
    properties?: Record<string, unknown>;
    /** The server's own markup for the call site, escaping and all — the half of the claim only the server can keep. */
    served?: string;
    /** The tag to inspect, when it isn't the island's own. */
    on?: string;
    reports?: readonly ExpectedReport[];
  };
  /** Narrow this when a rule genuinely doesn't apply to both. An omission has to be deliberate. */
  substrates?: readonly WireSubstrate[];
};

export const wire = <S extends Schema>(
  ctx: Context,
  name: string,
  testCase: WireCase<S>,
): void => {
  it(name, async () => {
    for (const substrate of testCase.substrates ?? BOTH) {
      await runWire(ctx, substrate, testCase);
    }
  });
};

const runWire = async <S extends Schema>(
  ctx: Context,
  substrate: WireSubstrate,
  { island, call, expect }: WireCase<S>,
): Promise<void> => {
  const tag = island
    ? ctx.component(island.name, island.definition()).tag
    : undefined;
  const host = ctx.component({ render: call });
  const where = `[${substrate}]`;

  if (substrate === "server") {
    const served = ctx.expand(call);
    if (expect.served !== undefined) assertEquals(served, expect.served, where);
    await ctx.mountMarkup(served);
  } else {
    await ctx.mountMarkup(`<${host.tag}></${host.tag}>`);
  }

  const selector = expect.on ?? tag;
  if (selector) {
    const element = q(selector);
    if (expect.attributes) {
      assertEquals(ctx.attributes(element), [...expect.attributes], where);
    }
    if (expect.markup !== undefined) {
      assertEquals(ctx.markup(element), expect.markup, where);
    }
    for (const [key, value] of Object.entries(expect.properties ?? {})) {
      assertEquals(element[key], value, `${where} .${key}`);
    }
  }

  assertReports(ctx.logs, expect.reports ?? []);
  ctx.logs.length = 0;
  await flush();
};
