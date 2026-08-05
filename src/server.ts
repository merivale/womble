// Island expansion — the server half of hydration. A registered tag in finished
// markup is a component that has not run yet; expanding it renders that
// component in place and rewrites the tag with the resolved value of every prop
// it declared, so what the browser receives is a complete statement of what it
// is about to become.

import { ancestorFrame, inRender } from "./context.ts";
import {
  Children,
  CHILDREN_TOKEN,
  childrenClose,
  childrenOpen,
  escapeAttribute,
  type Html,
} from "./lib.ts";
import { report } from "./log.ts";
import { type Entry, entryFor } from "./registry.ts";
import {
  defaultValueFor,
  expectedFor,
  isBooleanField,
  parseValue,
  pruneValue,
  serializeValue,
  validateAttributes,
} from "./types.ts";

const TAG = /<([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;

/**
 * Rewrites every registered tag in finished markup with that component
 * rendered in place.
 *
 * A regex over the string rather than a parse, which is the one place this
 * library reads its own output rather than building it. That is affordable
 * because the markup was produced here: every value has already been escaped,
 * so nothing in a hole can look like a tag by the time expansion sees it. It is
 * also why `storeSeeds` escapes `<` — a seeded string is the one payload that
 * reaches the page without passing through attribute escaping.
 *
 * Nested islands fall out of it: rendering a component produces markup that may
 * name more of them, so `render` expands what it produced before returning it.
 * The recursion is per island rendered, not a second pass over the whole
 * string.
 */
export const expand = (markup: string): string => overIslands(markup, render);

/** One left-to-right pass, each registered island rewritten by `replace`. */
const overIslands = (
  markup: string,
  replace: (found: Found) => string,
): string => {
  let out = "";
  let index = 0;
  for (;;) {
    const found = nextIsland(markup, index);
    if (!found) return out + markup.slice(index);
    out += markup.slice(index, found.start) + replace(found);
    index = found.end;
  }
};

type Found = {
  start: number;
  end: number;
  entry: Entry;
  attributes: string;
  content: string;
};

const nextIsland = (markup: string, from: number): Found | null => {
  TAG.lastIndex = from;
  for (let match = TAG.exec(markup); match; match = TAG.exec(markup)) {
    const entry = entryFor(match[1]);
    if (!entry) continue;
    const attributes = match[2].replace(/\/$/, "");
    const openEnd = match.index + match[0].length;
    if (match[2].endsWith("/")) {
      return {
        start: match.index,
        end: openEnd,
        entry,
        attributes,
        content: "",
      };
    }
    const close = closingOf(markup, entry.tag, openEnd);
    // Left exactly as written, and said so: correcting it would be a second
    // guess at what the browser's own parser is about to do, and two guesses
    // disagreeing is the one thing the library exists to prevent.
    if (close < 0) {
      report(
        "invalid-template",
        entry.tag,
        `<${entry.tag}>: island tag is never closed — it is left exactly as written, since correcting it would be a second guess at where the browser's own parser will end it`,
      );
      continue;
    }
    return {
      start: match.index,
      end: close + entry.tag.length + 3,
      entry,
      attributes,
      content: markup.slice(openEnd, close),
    };
  }
  return null;
};

// The matching close, counting this tag's own nesting so an island inside an
// island of the same kind ends up inside it rather than beside it.
const closingOf = (markup: string, tag: string, from: number): number => {
  const scan = new RegExp(`<(/?)${tag}(?=[\\s/>])`, "gi");
  scan.lastIndex = from;
  let depth = 0;
  for (let match = scan.exec(markup); match; match = scan.exec(markup)) {
    if (match[1] === "") depth += 1;
    else if (depth === 0) return match.index;
    else depth -= 1;
  }
  return -1;
};

/**
 * The marker pair a component reads its children back out of, written around
 * whatever a call site put between an island's tags — so a tag built in a
 * browser projects its children by exactly the mechanism the server uses.
 */
export const markChildren = (markup: string): string =>
  overIslands(markup, (found) => {
    const inner = markChildren(found.content);
    return (
      `<${found.entry.tag}${found.attributes}>` +
      (inner === ""
        ? ""
        : `<!--${childrenOpen(found.entry.tag)}-->${inner}<!--${childrenClose(
            found.entry.tag,
          )}-->`) +
      `</${found.entry.tag}>`
    );
  });

const ATTRIBUTE = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?/g;

/** The attributes a call site wrote, keyed by the lowercased name HTML would give them. */
const parseAttributes = (source: string): Map<string, string> => {
  const written = new Map<string, string>();
  ATTRIBUTE.lastIndex = 0;
  for (
    let match = ATTRIBUTE.exec(source);
    match;
    match = ATTRIBUTE.exec(source)
  ) {
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    written.set(match[1].toLowerCase(), decode(value));
  }
  return written;
};

// The markup is finished text by the time it is expanded, so a value written
// into it has to be read back through the escaping that put it there.
const decode = (text: string): string =>
  text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");

const render = ({ entry, attributes, content }: Found): string => {
  const written = parseAttributes(attributes);
  const state = resolveAttributes(entry, (key) => written.get(key));
  const children = content === "" ? null : new Children(content, null);
  const { value, childrenHoles } = inRender(
    entry.tag,
    { tag: entry.tag, attributes: state },
    () => {
      const found = resolved(entry);
      const result = entry.render(state, {
        children,
        ancestors: {
          get: (tag: string) => found.get(tag),
        },
        pending: new Set<string>(),
        errors: new Map<string, unknown>(),
      }) as Html;
      return expand(fill(result.raw, content, entry.tag, children !== null));
    },
  );
  if (childrenHoles > 1) reportChildren(entry.tag);
  return `<${entry.tag}${writeAttributes(
    entry,
    state,
    written,
  )}>${value}</${entry.tag}>`;
};

export const reportChildren = (tag: string): void =>
  report(
    "invalid-template",
    tag,
    `<${tag}>: args.children is interpolated more than once — the children are live nodes and can only be in one place, so only the last hole is filled`,
  );

// Every hole but the last renders nothing, exactly as the browser leaves them.
const fill = (
  markup: string,
  content: string,
  tag: string,
  hasChildren: boolean,
): string => {
  const last = markup.lastIndexOf(CHILDREN_TOKEN);
  if (last < 0) return markup;
  const before = markup.slice(0, last).split(CHILDREN_TOKEN).join("");
  const wrapped = hasChildren
    ? `<!--${childrenOpen(tag)}-->${content}<!--${childrenClose(tag)}-->`
    : "";
  return before + wrapped + markup.slice(last + CHILDREN_TOKEN.length);
};

// Resolved once per render, like the browser's own walk up the tree — so a
// component that declares an ancestor it cannot find says so whether or not its
// render happens to ask for it.
const resolved = (entry: Entry): Map<string, Record<string, unknown>> => {
  const found = new Map<string, Record<string, unknown>>();
  for (const tag of entry.ancestors) {
    const frame = ancestorFrame(tag);
    if (frame) found.set(tag, { ...frame.attributes });
    else reportMissingAncestor(entry.tag, tag);
  }
  return found;
};

export const reportMissingAncestor = (owner: string, tag: string): void =>
  report(
    "missing-ancestor",
    owner,
    `<${owner}>: no ancestor <${tag}> found in the tree — ancestors.get("${tag}") is undefined`,
  );

/** One `invalid-attribute` report naming every fault, or nothing when there are none. */
export const reportFaults = (
  tag: string,
  what: string,
  faults: string[],
): void => {
  if (faults.length === 0) return;
  report(
    "invalid-attribute",
    tag,
    `<${tag}>: ${what}\n${faults.map((line) => `- ${line}`).join("\n")}`,
  );
};

/** The resolved value of every declared prop, reporting the ones that fell back together — the same read whether the attributes come from parsed markup or a live element. */
export const resolveAttributes = (
  entry: Entry,
  read: (attribute: string) => string | null | undefined,
): Record<string, unknown> => {
  const state: Record<string, unknown> = {};
  const faults: string[] = [];
  for (const key of entry.keys) {
    const field = entry.schema[key];
    const raw = read(entry.attributeFor.get(key)!);
    state[key] = resolveOne(key, field, raw, faults);
  }
  reportFaults(
    entry.tag,
    "invalid attributes (the attributes listed fell back to their defaults)",
    faults,
  );
  return state;
};

export const resolveOne = (
  key: string,
  field: unknown,
  raw: string | null | undefined,
  faults: string[],
): unknown => {
  const parsed = parseValue(field, raw);
  if (parsed === undefined) {
    if (raw !== undefined) {
      faults.push(
        `${key}: expected ${expectedFor(field)}, received ${shown(
          raw,
        )} (could not be parsed)`,
      );
    }
    return defaultValueFor(field);
  }
  const { valid, errors } = validateAttributes(
    { [key]: field },
    {
      [key]: parsed,
    },
  );
  if (valid) return pruneValue(field, parsed);
  for (const error of errors) {
    faults.push(
      `${error.key}: expected ${error.expected}, received ${shown(
        error.key === key ? raw : error.received,
      )}${error.reason === "missing" ? " (missing)" : ""}`,
    );
  }
  return defaultValueFor(field);
};

const shown = (value: unknown): string =>
  value === undefined ? "undefined" : JSON.stringify(value);

/** The island's own props first, in schema order, then whatever else the call site wrote. */
const writeAttributes = (
  entry: Entry,
  state: Record<string, unknown>,
  written: Map<string, string>,
): string => {
  let out = "";
  for (const key of entry.keys) {
    const field = entry.schema[key];
    const name = entry.attributeFor.get(key)!;
    if (isBooleanField(field)) {
      if (state[key]) out += ` ${name}`;
      continue;
    }
    out += ` ${name}="${escapeAttribute(serializeValue(field, state[key]))}"`;
  }
  for (const [name, value] of written) {
    // A dotted name on an island's tag can only have been a prop binding, and
    // expansion has already had whatever it could make of it.
    if (entry.keyFor.has(name) || name.startsWith(".")) continue;
    out += ` ${name}="${escapeAttribute(value)}"`;
  }
  return out;
};
