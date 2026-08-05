// The template language: what a value in a hole becomes, and what happens to
// the whitespace a template is written with.
//
// A result carries both halves of itself — the static text and the values, for
// the browser to patch with, and the finished markup, for the server to send —
// so the two substrates are reading one object rather than agreeing by
// convention.

import { countChildrenHole, ownerTag } from "./context.ts";
import {
  attributeText,
  Children,
  CHILDREN_TOKEN,
  escapeAttribute,
  escapeText,
  type Hole,
  Html,
} from "./lib.ts";
import { type LogKind, report } from "./log.ts";
import { entryFor } from "./registry.ts";
import { isBooleanField, serializeValue } from "./types.ts";
import { expand } from "./server.ts";

const childText = (value: unknown): string =>
  value === null || value === undefined
    ? ""
    : value instanceof Html
      ? value.raw
      : value instanceof Children
        ? CHILDREN_TOKEN
        : Array.isArray(value)
          ? value
              .map(childText)
              .join(value.some((item) => item instanceof Html) ? "" : ", ")
          : escapeText(String(value));

// HTML's own boolean attributes: the ones whose presence is their value, so a
// hole that is one's whole value makes the attribute appear or disappear.
const BOOLEAN_ATTRIBUTES = new Set(
  (
    "allowfullscreen async autofocus autoplay checked controls default defer " +
    "disabled formnovalidate hidden inert ismap itemscope loop multiple " +
    "muted nomodule novalidate open playsinline readonly required reversed " +
    "selected"
  ).split(" "),
);

// The live properties HTML gives a same-named reflecting attribute, which is
// the only part of a `.prop` binding the server can express.
const REFLECTING: Record<string, Record<string, boolean>> = {
  input: { value: false, checked: true },
  option: { selected: true },
};

const OPEN_TAG = /<([a-zA-Z][\w-]*)[^>]*$/;
const ATTRIBUTE_AT_END = /[\s]([^\s=/>"']+)\s*=\s*(["'])([^"']*)$/;
// The same, for a value the author never opened a quote on. It can only ever be
// a whole value: an unquoted attribute ends at the first space, so there is no
// static text that could sit beside the hole inside it.
const UNQUOTED_AT_END = /[\s]([^\s=/>"']+)\s*=\s*$/;

/**
 * What a call site's static text amounts to, worked out once.
 *
 * `strings` is the same array reference every time a given call site is
 * evaluated — a JS engine guarantee — and none of this depends on the values,
 * so a template rendered a thousand times is collapsed and scanned once. What
 * a hole *means* is not in here: that is the registry's answer, and `resolve`
 * asks it when the value is written.
 */
type Scanned = {
  statics: readonly string[];
  holes: readonly Hole[];
  /** Held rather than reported, so each render reports them again under its own owner. */
  diagnostics: readonly { kind: LogKind; message: string }[];
};

const scanned = new WeakMap<TemplateStringsArray, Scanned>();

const analyse = (strings: TemplateStringsArray): Scanned => {
  const found = scanned.get(strings);
  if (found) return found;
  const statics = collapse(strings.join(HOLE)).split(HOLE);
  const diagnostics: { kind: LogKind; message: string }[] = [];
  const result: Scanned = {
    statics,
    holes: scan(statics, diagnostics),
    diagnostics,
  };
  scanned.set(strings, result);
  return result;
};

export const html = (
  strings: TemplateStringsArray,
  ...values: unknown[]
): Html => {
  const { statics, holes, diagnostics } = analyse(strings);
  // Re-reported per render rather than once per call site: a report names the
  // component that is rendering, and the same template can be rendered by more
  // than one of them.
  for (const { kind, message } of diagnostics) {
    report(kind, ownerTag(), message);
  }
  for (const value of values) {
    if (value instanceof Children) countChildrenHole();
  }
  return new Html(
    strings,
    statics,
    values,
    holes,
    () => write(statics, holes, values),
    expand,
  );
};

/**
 * Where each hole sits, decided from the static text alone: a value is escaped
 * before it lands, so none of them can change the answer, and deciding it here
 * means a template that is only ever patched never stringifies a value at all.
 */
const scan = (
  statics: readonly string[],
  diagnostics: { kind: LogKind; message: string }[],
): Hole[] => {
  const holes: Hole[] = [];
  let text = statics[0];
  let reportedAt = -1;
  for (let index = 1; index < statics.length; index += 1) {
    const after = statics[index];
    const open = OPEN_TAG.exec(text);
    const tag = open ? open[1].toLowerCase() : null;
    const attribute = tag === null ? null : ATTRIBUTE_AT_END.exec(text);
    const unquoted =
      attribute || tag === null ? null : UNQUOTED_AT_END.exec(text);
    if (unquoted) {
      // Left as written, the value would be spliced in raw: the first space in
      // it would end the attribute and the rest would be parsed as more
      // attributes of the same tag. So it is emitted quoted — which is what the
      // author meant — and reported, because the next value may not be one the
      // quotes can rescue.
      const [, written] = unquoted;
      diagnostics.push({
        kind: "invalid-template",
        message: `attribute "${written}" is written with an unquoted hole — write it as ${written}="\${...}", since an unquoted value ends at the first space in it`,
      });
      holes.push({
        kind: "pending",
        name: written,
        tag,
        whole: true,
        unquoted: true,
      });
    } else if (!attribute) {
      holes.push({
        kind: tag === null ? "child" : "none",
        name: null,
        tag,
        whole: false,
      });
    } else {
      const [, written, quote, sofar] = attribute;
      const whole = sofar === "" && after.startsWith(quote);
      // Deliberately not resolved here. Which type a prop serializes by is the
      // receiving island's business, and a call site can be evaluated before
      // that island has been defined — a route that builds its page markup
      // where the module loads is exactly that. The answer is only owed when
      // the value is written, so it is looked up then.
      holes.push(
        whole
          ? { kind: "pending", name: written, tag, whole }
          : { kind: "attribute", name: written, tag, whole },
      );
      if (!whole && written.startsWith(".") && attribute.index !== reportedAt) {
        reportedAt = attribute.index;
        diagnostics.push({
          kind: "invalid-template",
          message: `property binding "${written}" is written with a partial value — write the whole value as one hole, since a property is not necessarily a string`,
        });
      }
    }
    text += after;
  }
  return holes;
};

/**
 * A hole's final kind, looked up now rather than when the template was built.
 *
 * Everything except the registry lookup is already decided, so this is cheap
 * and idempotent; anything that is not still pending passes straight through.
 */
export const resolve = (hole: Hole): Hole =>
  hole.kind === "pending"
    ? { ...place(hole.tag!, hole.name!), unquoted: hole.unquoted }
    : hole;

/** What kind of write a whole-value hole in an attribute is, once the tag it is on is known. A partial value is decided at scan time and is never pending. */
const place = (tag: string, written: string): Hole => {
  const bound = written.startsWith(".");
  const property = bound ? written.slice(1) : written;
  const entry = entryFor(tag);
  const key = entry?.keyFor.get(property.toLowerCase());
  if (entry && key !== undefined) {
    const field = entry.schema[key];
    return {
      kind: isBooleanField(field) ? "boolean" : "attribute",
      name: entry.attributeFor.get(key)!,
      tag,
      whole: true,
      field,
    };
  }
  if (bound) {
    return { kind: "property", name: written, tag, whole: true, property };
  }
  return {
    kind: BOOLEAN_ATTRIBUTES.has(written.toLowerCase())
      ? "boolean"
      : "attribute",
    name: written,
    tag,
    whole: true,
  };
};

/** The finished markup: the same holes, now carrying their values. */
const write = (
  statics: readonly string[],
  holes: readonly Hole[],
  values: readonly unknown[],
): string => {
  let markup = statics[0];
  holes.forEach((raw, index) => {
    const hole = resolve(raw);
    const after = statics[index + 1];
    if (hole.kind === "child" || hole.kind === "none") {
      markup += childText(values[index]) + after;
      return;
    }
    if (!hole.whole) {
      markup += escapeAttribute(attributeText(values[index])) + after;
      return;
    }
    const pattern = hole.unquoted ? UNQUOTED_AT_END : ATTRIBUTE_AT_END;
    const attribute = pattern.exec(markup)!;
    markup =
      markup.slice(0, attribute.index) +
      emit(hole, values[index]) +
      (hole.unquoted ? after : after.slice(1));
  });
  return markup;
};

const emit = (hole: Hole, value: unknown): string => {
  const name = hole.name!;
  if (hole.kind === "boolean") return value ? ` ${name}` : "";
  if (hole.kind === "property") {
    const reflects = reflectingAttribute(hole.tag!, hole.property!);
    if (reflects === undefined) return "";
    if (reflects) return value ? ` ${hole.property}` : "";
    return ` ${hole.property}="${escapeAttribute(attributeText(value))}"`;
  }
  const text =
    hole.field === undefined
      ? attributeText(value)
      : serializeValue(hole.field, value);
  return ` ${name}="${escapeAttribute(text)}"`;
};

/** Whether a `.prop` binding also seeds an attribute, and whether that attribute is a boolean one. */
export const reflectingAttribute = (
  tag: string,
  property: string,
): boolean | undefined => REFLECTING[tag]?.[property];

// Holes are stitched back in after the whitespace pass, so a value's own
// whitespace is never touched and no value can be mistaken for markup while
// scanning.
const HOLE = "\u0000";

const TAG = /^<\/?[a-zA-Z][\w-]*(?:"[^"]*"|'[^']*'|[^>"'])*>/;

// The elements whose surrounding newlines are word spaces rather than layout.
// Everything else — including an unknown tag, which is what an island is —
// counts as block, so a template's indentation leaves no trace in the markup.
const INLINE = new Set(
  (
    "a abbr b bdi bdo br cite code data dfn em i img kbd mark q rp rt ruby " +
    "s samp small span strong sub sup time u var wbr"
  ).split(" "),
);

type Token = { tag: boolean; text: string };

const tokenize = (template: string): Token[] => {
  const tokens: Token[] = [];
  let text = "";
  let index = 0;
  while (index < template.length) {
    const found =
      template[index] === "<" ? TAG.exec(template.slice(index)) : null;
    if (!found) {
      text += template[index++];
      continue;
    }
    if (text) tokens.push({ tag: false, text });
    text = "";
    tokens.push({ tag: true, text: found[0] });
    index += found[0].length;
  }
  if (text) tokens.push({ tag: false, text });
  return tokens;
};

// Inside a tag, whitespace only ever separates attributes: a run becomes one
// space, and the run before the closing `>` is not a separator at all. A
// quoted value is content, and is left alone.
const tidy = (tag: string): string =>
  tag
    .replace(/("[^"]*"|'[^']*')|\s+/g, (_all, quoted) => quoted ?? " ")
    .replace(/\s+>$/, ">");

const nameOf = (tag: string): string =>
  tag.replace(/^<\/?/, "").split(/[\s/>]/)[0];

const isBlock = (token: Token | undefined): boolean =>
  token === undefined || (token.tag && !INLINE.has(nameOf(token.text)));

// A newline in a run of whitespace is how a template's layout announces itself,
// and layout is not content: such a run survives only between two things that
// read as running text.
const runs = (
  text: string,
  before: Token | undefined,
  after: Token | undefined,
): string =>
  text.replace(/\s+/g, (run: string, at: number) => {
    if (!run.includes("\n")) return " ";
    const startsText = at === 0;
    const endsText = at + run.length === text.length;
    // A run that is the whole of its segment has a tag on either side of it —
    // `tokenize` never leaves two text tokens adjacent — so there is no word for
    // it to be the space between, and the display of the tags it sits amongst
    // doesn't come into it. Written out, this is the case where an author's
    // markup and a formatter's differ only in where the lines break.
    if (startsText && endsText) return "";
    return (startsText && isBlock(before)) || (endsText && isBlock(after))
      ? ""
      : " ";
  });

// The two elements whose content is significant whitespace. Their exemption is
// tracked across tokens, so it holds over a hole boundary too.
const VERBATIM = new Set(["pre", "textarea"]);

// `deno fmt` reformats every `html` tagged template onto multiple indented
// lines regardless of how the call site was typed, so without this the project's
// own `fmt` task would inject a run of layout whitespace into every multi-line
// template. Collapsing it here is what makes that formatting invisible in the
// output, as it would be through a real HTML parser — and what lets the server's
// markup and the browser's be compared as strings.
const collapse = (template: string): string => {
  const tokens = tokenize(template);
  let verbatim = 0;
  return tokens
    .map((token, index) => {
      if (token.tag) {
        if (VERBATIM.has(nameOf(token.text))) {
          verbatim += token.text.startsWith("</") ? -1 : 1;
        }
        return tidy(token.text);
      }
      return verbatim > 0
        ? token.text
        : runs(token.text, tokens[index - 1], tokens[index + 1]);
    })
    .join("")
    .trim();
};

/**
 * Markup that is already markup, spliced into a hole unescaped.
 *
 * The one way to get unescaped content into a Womble page, for the case a
 * template cannot express: a markdown renderer's output, a syntax highlighter's
 * spans, a fragment from a CMS. Everywhere else, write a template — a nested
 * `html` result composes for free and escapes its values.
 *
 * **The string is not sanitized, and it is markup on both substrates** — which
 * means more than "not escaped". Island expansion is a regex over the finished
 * markup, so a registered tag inside this string is rendered as that component,
 * with the attributes the string carries; the browser's parser upgrades the
 * same tag for the same reason. So this takes markup you *trust*, not merely
 * markup you did not write. Sanitizing untrusted input is the application's
 * job, done before the string arrives here — the platform's `Element.setHTML`
 * is one route — because a sanitizer is a promise a template library cannot
 * keep on someone else's behalf.
 *
 * Each call mints its own key, so there is no template to cache and no holes to
 * diff: the nodes are rebuilt from scratch on every render that reaches this
 * hole, where a real template would patch. That is the same cost as assigning
 * `innerHTML`, and fine for content that changes rarely or has to be reparsed
 * anyway — but it is a reason not to reach for this where a template would do.
 * Keying by the markup string would fix the identity and leak, since the case
 * that rebuilds most is the one whose markup is different every time.
 */
export const unsafeHtml = (markup: string): Html =>
  new Html(
    [markup] as unknown as TemplateStringsArray,
    [markup],
    [],
    [],
    () => markup,
    expand,
  );
