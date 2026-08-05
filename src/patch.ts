// Patching — what makes "a render returns a whole template every time" cost
// almost nothing. A result is matched to what is already there by its call
// site, so the same template reuses its nodes and only the holes whose values
// moved are written; a different one rebuilds. A hole keeps its own place among
// its siblings by looking along them at write time, which is what lets two
// adjacent holes share a parent with no marker between them.

import { reflectingAttribute, resolve } from "./html.ts";
import {
  attributeText,
  Children,
  childrenClose,
  childrenOpen,
  type Hole,
  Html,
} from "./lib.ts";
import { isIsland } from "./registry.ts";
import { markChildren } from "./server.ts";
import { serializeValue } from "./types.ts";

/** What a rendered template left behind, so the next render of it can be a patch. */
export type Instance = {
  key: TemplateStringsArray;
  nodes: Node[];
  parts: Part[];
  values: unknown[];
};

/** The element a template was rendered for: it owns the delegated listeners the markup asks for. */
export type Host = { bindEvents(names: string[]): void };

// deno-lint-ignore no-control-regex -- the marker is deliberately a character no template can contain
const MARKER = /\u0002(\d+)\u0002/g;
const SELF_CLOSING = /<([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)\/>/g;

// ---------------------------------------------------------------- parts

type ChildPart = {
  kind: "child";
  parent: Node;
  staticNext: Node | null;
  group: ChildPart[];
  nodes: Node[];
  instance: Instance | null;
  items: Item[] | null;
  text: Text | null;
};

type ValuePart = {
  kind: "value";
  element: Element;
  authored: string;
  /** The attribute node itself, so a name the DOM would refuse to re-set — `.value` — can still be written. `null` until a hole that writes through one is adopted onto a node the server had no attribute on. */
  node: Attr | null;
  hole: Hole;
  statics: string[];
  holes: number[];
  seeded: boolean;
};

type Part = ChildPart | ValuePart;

type Item = {
  print: string | undefined;
  key: TemplateStringsArray | null;
  instance: Instance | null;
  nodes: Node[];
};

// ---------------------------------------------------------------- building

const buildMarkup = (result: Html): string => {
  let markup = result.statics[0];
  result.holes.forEach((hole, index) => {
    // A still-pending hole is an attribute hole whichever way the registry
    // answers, so it takes a marker like any other and is resolved when its
    // value is written.
    markup +=
      (hole.kind === "child"
        ? `<!--w:${index}-->`
        : hole.kind === "none"
          ? attributeText(result.values[index])
          : `\u0002${index}\u0002`) + result.statics[index + 1];
  });
  // The HTML parser ignores a trailing slash, so a registered tag written that
  // way would swallow its own siblings.
  return markChildren(
    markup.replace(SELF_CLOSING, (all, tag: string, attributes: string) =>
      isIsland(tag) ? `<${tag}${attributes}></${tag}>` : all,
    ),
  );
};

const ON = /\son-([\w-]+)\s*=/g;

const eventNames = (statics: readonly string[]): string[] => {
  const names: string[] = [];
  for (const text of statics) {
    ON.lastIndex = 0;
    for (let found = ON.exec(text); found; found = ON.exec(text)) {
      names.push(found[1]);
    }
  }
  return names;
};

// Parsed once per call site, then imported per instance. The marker markup a
// template builds is the same every time — a hole's marker is its index, not
// its value — so the HTML parse is call-site work, not per-render work.
const parsed = new WeakMap<TemplateStringsArray, HTMLTemplateElement>();

const templateFor = (result: Html): HTMLTemplateElement => {
  const found = parsed.get(result.key);
  if (found) return found;
  const template = document.createElement("template");
  template.innerHTML = buildMarkup(result);
  // A hole sitting inside a tag but outside any attribute value splices its
  // value straight into the markup, so that template's text is not the same
  // twice and there is nothing worth keeping.
  if (!result.holes.some((hole) => hole.kind === "none")) {
    parsed.set(result.key, template);
  }
  return template;
};

const create = (result: Html, host: Host): Instance => {
  // `importNode` rather than `cloneNode`: the cached template belongs to
  // whichever document first parsed it, which in a test run is not necessarily
  // this one.
  const fragment = document.importNode(templateFor(result).content, true);
  const parts = collect(fragment, result);
  host.bindEvents(eventNames(result.statics));
  const instance: Instance = {
    key: result.key,
    nodes: [],
    parts,
    values: [],
  };
  commitAll(instance, result, host);
  instance.nodes = [...fragment.childNodes];
  return instance;
};

// The holes an attribute's value was written with, and the static text between
// them — the same read whether the value is on a node this render built or on
// one the server sent.
const markersIn = (
  value: string,
): { statics: string[]; holes: number[] } | null => {
  if (!value.includes("\u0002")) return null;
  const statics: string[] = [];
  const holes: number[] = [];
  let last = 0;
  MARKER.lastIndex = 0;
  for (let found = MARKER.exec(value); found; found = MARKER.exec(value)) {
    statics.push(value.slice(last, found.index));
    holes.push(Number(found[1]));
    last = found.index + found[0].length;
  }
  statics.push(value.slice(last));
  return { statics, holes };
};

// Walks the fresh fragment once, turning every marker the parser preserved into
// a part bound to the node it sits in. A comment marker becomes a child part; an
// attribute value containing one becomes a value part, which may carry several
// holes when the value was written with static text between them.
//
// Done here, on the clone, rather than remembered from the template: the parts
// hold node references, and those are per-instance even though the shape they
// were derived from is not.
const collect = (fragment: DocumentFragment, result: Html): Part[] => {
  const parts: Part[] = new Array(result.holes.length);
  const markers: { index: number; node: Comment }[] = [];
  const walker = document.createTreeWalker(fragment, 0x1 | 0x80);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === 8) {
      const found = /^w:(\d+)$/.exec((node as Comment).data);
      if (found) {
        markers.push({ index: Number(found[1]), node: node as Comment });
      }
      continue;
    }
    const element = node as Element;
    for (const attribute of [...element.attributes]) {
      const written = markersIn(attribute.value);
      if (!written) continue;
      const part: ValuePart = {
        kind: "value",
        element,
        authored: attribute.name,
        node: attribute,
        hole: result.holes[written.holes[0]],
        statics: written.statics,
        holes: written.holes,
        seeded: false,
      };
      for (const index of written.holes) parts[index] = part;
    }
  }
  // Computed before the markers are removed, so a hole knows the static node it
  // sits in front of even once its own marker is gone.
  const nexts = markers.map(({ node }) => {
    let next = node.nextSibling;
    while (next && isMarker(next)) next = next.nextSibling;
    return next;
  });
  markers.forEach(({ index, node }, at) => {
    const part: ChildPart = {
      kind: "child",
      parent: node.parentNode!,
      staticNext: nexts[at],
      group: [],
      nodes: [],
      instance: null,
      items: null,
      text: null,
    };
    parts[index] = part;
    node.remove();
  });
  group(parts);
  return parts;
};

const isMarker = (node: Node): boolean =>
  node.nodeType === 8 && /^w:\d+$/.test((node as Comment).data);

// Holes with nothing static between them share one run of siblings, so each has
// to look along the others to find where its own content belongs.
const group = (parts: Part[]): void => {
  const seen: { parent: Node; next: Node | null; run: ChildPart[] }[] = [];
  for (const part of parts) {
    if (!part || part.kind !== "child") continue;
    const found = seen.find(
      (entry) => entry.parent === part.parent && entry.next === part.staticNext,
    );
    if (found) {
      found.run.push(part);
      part.group = found.run;
    } else {
      const run = [part];
      part.group = run;
      seen.push({ parent: part.parent, next: part.staticNext, run });
    }
  }
};

const anchorFor = (part: ChildPart): Node | null => {
  const at = part.group.indexOf(part);
  for (let index = at + 1; index < part.group.length; index += 1) {
    const nodes = part.group[index].nodes;
    if (nodes.length > 0) return nodes[0];
  }
  return part.staticNext;
};

// ---------------------------------------------------------------- committing

const commitAll = (instance: Instance, result: Html, host: Host): void => {
  const written = new Set<Part>();
  instance.parts.forEach((part, index) => {
    if (!part || written.has(part)) return;
    written.add(part);
    if (part.kind === "child") {
      commitChild(part, result.values[index], host);
    } else {
      commitValue(part, result.values);
    }
  });
  instance.values = [...result.values];
};

// Only the holes whose values moved are written, compared with `Object.is` and
// nothing deeper — a value is only stringified where it is written, so the
// comparison that skips a hole must not stringify anything to make its decision.
const update = (instance: Instance, result: Html, host: Host): void => {
  const written = new Set<Part>();
  instance.parts.forEach((part, index) => {
    if (!part || written.has(part)) return;
    if (part.kind === "child") {
      written.add(part);
      if (!Object.is(instance.values[index], result.values[index])) {
        commitChild(part, result.values[index], host);
      }
      return;
    }
    written.add(part);
    const moved = part.holes.some(
      (hole) => !Object.is(instance.values[hole], result.values[hole]),
    );
    // A prop on a nested island is the parent asserting a value on every
    // render, so it is written whether or not the parent's own value moved.
    if (moved || resolve(part.hole).field !== undefined) {
      commitValue(part, result.values);
    }
  });
  instance.values = [...result.values];
};

// A property binding (`.value="${x}"`) writes the element's live DOM property
// on every render and its attribute never — the split HTML itself draws between
// an `<input>`'s `value` attribute, which is its *default*, and its `.value`
// property, which is its current state.
//
// The first write is special, and "first" is precisely "this element was just
// created". It has to remove the `.value="<marker>"` attribute the parser left
// behind, and seed the reflecting attribute so the hydrated DOM matches the
// markup it replaced and a form reset has something to restore.
const commitValue = (part: ValuePart, values: readonly unknown[]): void => {
  const { element } = part;
  const hole = resolve(part.hole);
  const value = values[part.holes[0]];
  if (hole.kind === "property") {
    if (!part.seeded) {
      part.seeded = true;
      element.removeAttribute(part.authored);
      const boolean = reflectingAttribute(hole.tag!, hole.property!);
      if (boolean === true && value) element.setAttribute(hole.property!, "");
      else if (boolean === false) {
        element.setAttribute(hole.property!, attributeText(value));
      }
    }
    (element as unknown as Record<string, unknown>)[hole.property!] = value;
    return;
  }
  const name = hole.name!;
  if (hole.kind === "boolean" || hole.field !== undefined) {
    // A camelCase prop travels as its lowercased attribute, which is not the
    // name the call site wrote it under.
    if (part.authored !== name) {
      element.removeAttribute(part.authored);
      part.authored = name;
    }
    if (hole.kind === "boolean") {
      if (value) element.setAttribute(name, "");
      else element.removeAttribute(name);
      return;
    }
    element.setAttribute(name, serializeValue(hole.field, value));
    return;
  }
  let text = part.statics[0];
  part.holes.forEach((index, at) => {
    text += attributeText(values[index]) + part.statics[at + 1];
  });
  // An adopted part has whatever attribute node the server sent, which for
  // markup that simply left this attribute out is none.
  if (!part.node) {
    element.setAttribute(part.authored, "");
    part.node = element.getAttributeNode(part.authored)!;
  }
  part.node.value = text;
};

const commitChild = (part: ChildPart, value: unknown, host: Host): void => {
  if (value instanceof Html) {
    if (part.instance && part.instance.key === value.key) {
      update(part.instance, value, host);
      return;
    }
    clear(part);
    const instance = create(value, host);
    part.instance = instance;
    part.nodes = instance.nodes;
    insert(part.parent, instance.nodes, anchorFor(part));
    repoint(instance, part.parent);
    return;
  }
  if (Array.isArray(value) && value.some((item) => item instanceof Html)) {
    list(part, value, host);
    return;
  }
  if (value instanceof Children) {
    const nodes = value.nodes ?? [];
    // Adoption binds the hole to the very nodes the server left sitting in it,
    // so the first commit has nothing to move: taking them out and putting them
    // back would disconnect and reconnect every island among them.
    if (part.nodes !== nodes) {
      clear(part);
      part.nodes = nodes;
      insert(part.parent, part.nodes, anchorFor(part));
    }
    return;
  }
  const text = attributeText(value);
  if (part.text) {
    part.text.data = text;
    return;
  }
  clear(part);
  const node = document.createTextNode(text);
  part.text = node;
  part.nodes = [node];
  insert(part.parent, [node], anchorFor(part));
};

const clear = (part: ChildPart): void => {
  for (const node of part.nodes) (node as ChildNode).remove();
  part.nodes = [];
  part.instance = null;
  part.items = null;
  part.text = null;
};

// A nested instance's own top-level holes belong to whatever parent its nodes
// were inserted into, not to the fragment they were built in.
const repoint = (instance: Instance, parent: Node): void => {
  for (const part of instance.parts) {
    if (part && part.kind === "child" && part.parent.nodeType === 11) {
      part.parent = parent;
    }
  }
};

const insert = (parent: Node, nodes: Node[], anchor: Node | null): void => {
  for (const node of nodes) {
    // `moveBefore` keeps a custom element connected across a move, which an
    // ordinary insert cannot — but only for a node genuinely moving within one
    // parent, and it throws rather than degrading for anything else.
    const move =
      node.parentNode === parent &&
      (parent as unknown as { moveBefore?: unknown }).moveBefore;
    if (typeof move === "function") {
      try {
        move.call(parent, node, anchor);
        continue;
      } catch {
        // falls through to the ordinary insert
      }
    }
    parent.insertBefore(node, anchor);
  }
};

// ---------------------------------------------------------------- lists

const list = (part: ChildPart, value: unknown[], host: Host): void => {
  const old = part.items ?? [];
  const taken = new Set<Item>();
  const items: Item[] = value.map((entry) => {
    const print = fingerprint(entry);
    const key = entry instanceof Html ? entry.key : null;
    const match =
      print === undefined
        ? undefined
        : old.find(
            (item) =>
              !taken.has(item) && item.print === print && item.key === key,
          );
    if (match) taken.add(match);
    return match ?? { print, key, instance: null, nodes: [] };
  });
  // Anything a fingerprint could not claim falls back to its own call-site
  // position: an item whose values simply moved is still that item.
  items.forEach((item, index) => {
    if (item.instance || item.nodes.length > 0) return;
    const candidate = old[index];
    if (candidate && !taken.has(candidate) && candidate.key === item.key) {
      taken.add(candidate);
      items[index] = candidate;
    }
  });
  for (const item of old) {
    if (taken.has(item)) continue;
    for (const node of item.nodes) (node as ChildNode).remove();
  }
  items.forEach((item, index) => {
    const entry = value[index];
    item.print = fingerprint(entry);
    if (entry instanceof Html) {
      // A matched item always matched on its call site, so a template it holds
      // is always this one; anything else is an item that had none.
      if (item.instance) {
        update(item.instance, entry, host);
      } else {
        const instance = create(entry, host);
        item.instance = instance;
        item.nodes = instance.nodes;
        item.key = entry.key;
        repoint(instance, part.parent);
      }
      return;
    }
    const text = attributeText(entry);
    if (item.nodes.length > 0) {
      (item.nodes[0] as Text).data = text;
      return;
    }
    item.nodes = [document.createTextNode(text)];
  });
  place(part, items);
  part.items = items;
  part.instance = null;
  part.text = null;
  part.nodes = items.flatMap((item) => item.nodes);
};

// Backwards from the anchor, so an item already in front of the one after it is
// left exactly where it is — which is what stops a nested island remounting.
const place = (part: ChildPart, items: Item[]): void => {
  let anchor = anchorFor(part);
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const nodes = items[index].nodes;
    const last = nodes[nodes.length - 1];
    if (last.parentNode !== part.parent || last.nextSibling !== anchor) {
      insert(part.parent, nodes, anchor);
    }
    anchor = nodes[0];
  }
  reassertProperties(items);
};

// Writing a live property can reach outside the element it is on: `.selected`
// on one <option> deselects its siblings, and `.checked` on a radio does the
// same. Committed into a detached fragment those writes mean nothing yet — a
// <select> picks its selected option the moment one is inserted into it, and
// the loop above inserts backwards, so the *last* item would win whatever the
// author said. Re-asserting them forwards, once everything is in place, puts
// the list's own order back in charge — exactly as duplicate `selected`
// attributes resolve in static markup.
const reassertProperties = (items: Item[]): void => {
  for (const item of items) {
    const instance = item.instance;
    if (!instance) continue;
    const written = new Set<Part>();
    for (const part of instance.parts) {
      if (!part || written.has(part) || part.kind !== "value") continue;
      written.add(part);
      if (resolve(part.hole).kind !== "property") continue;
      commitValue(part, instance.values);
    }
  }
};

// What an item is, for the purpose of recognising it again next render. Two
// items match when their call site and their values agree, which is what lets a
// list reorder without rebuilding: the nodes follow the value they were built
// for rather than the index they happened to sit at.
//
// Undefined for anything that will not stringify — a value holding a function
// or a cycle — and an item with no fingerprint falls back to matching on its
// own position, which is the best available answer when the value cannot say
// whether it moved.
const fingerprint = (value: unknown): string | undefined => {
  try {
    return JSON.stringify(value, (_key, entry) =>
      entry instanceof Html
        ? ["\u0004", keyId(entry.key), ...entry.values]
        : entry,
    );
  } catch {
    return undefined;
  }
};

const ids = new WeakMap<TemplateStringsArray, number>();
let nextId = 0;

const keyId = (key: TemplateStringsArray): number => {
  const found = ids.get(key);
  if (found !== undefined) return found;
  ids.set(key, ++nextId);
  return nextId;
};

// ---------------------------------------------------------------- adoption

// Claiming the server's nodes instead of building new ones. The template a
// render produced and the markup the server sent describe the same subtree —
// one with a marker at each hole, the other with that hole's value already in
// place — so the two can be walked side by side, binding each part to the node
// it finds rather than to one it made.
//
// What the walk verifies is the *shape*: a tag for a tag, a comment for a
// comment, static text character for character, and a static attribute for a
// static attribute. A hole's own value is checked too, since that is what tells
// the walk where the served text node ends. What a hole *writes* is never
// compared first — the commit has to write it anyway, and a comparison would
// only pay for the same string twice.
//
// Anything that does not line up abandons the walk and says so, and the caller
// falls back to building the subtree. That is the one guarantee this owes: it
// either adopts markup that agrees with the render, or it leaves the render to
// do what it did before.

/** How far a walk through the served nodes has got, and what is collecting them. */
type Scan = {
  parent: Node;
  /** The next node the walk has not claimed, or `null` once the run is spent. */
  node: Node | null;
  /** Every array collecting nodes at this level: an instance's own, and any hole's it sits inside. */
  sinks: Node[][];
  /** Holes whose content ended where the walk now is, waiting for the static node that follows them. */
  pending: ChildPart[];
};

/** The instances a walk has built, so their holes can be grouped once every part knows its place. */
// The tag is the host's own: `adoptChildrenHole` claims the pair that island's
// render wrote, wherever in the walk — including its own nested templates, and
// including content it projected into a child island — the hole turns up.
type Adoption = { host: Host; tag: string; instances: Instance[] };

const scanOf = (parent: Node, node: Node | null): Scan => ({
  parent,
  node,
  sinks: [],
  pending: [],
});

// A hole knows the static node it sits in front of only once the walk reaches
// one, which is what puts two adjacent holes in front of the same node — the
// same answer `collect` computes by skipping over its neighbouring markers.
const settle = (scan: Scan, next: Node | null): void => {
  for (const part of scan.pending) part.staticNext = next;
  scan.pending.length = 0;
};

const take = (scan: Scan, node: Node): void => {
  for (const sink of scan.sinks) sink.push(node);
  scan.node = node.nextSibling;
};

// The parser gives a run of text one node however many holes were written into
// it, so a hole's text is claimed by splitting that node where its value ends —
// which leaves the same nodes a fresh render would have built.
const takeText = (scan: Scan, text: string): Text | null => {
  const node = scan.node;
  if (!node || node.nodeType !== 3) return null;
  const found = node as Text;
  if (!found.data.startsWith(text)) return null;
  if (found.data.length > text.length) found.splitText(text.length);
  take(scan, found);
  return found;
};

// A hole that rendered to nothing has no node in the markup, so it is given an
// empty one: without it the hole would have no place among its siblings to
// write into when its value stops being empty.
const takeHoleText = (scan: Scan, text: string): Text | null => {
  if (text !== "") return takeText(scan, text);
  const empty = document.createTextNode("");
  scan.parent.insertBefore(empty, scan.node);
  for (const sink of scan.sinks) sink.push(empty);
  return empty;
};

const isComment = (node: Node | null, data: string): boolean =>
  node !== null && node.nodeType === 8 && (node as Comment).data === data;

const adoptChildren = (
  template: Node,
  scan: Scan,
  parts: Part[],
  result: Html,
  adoption: Adoption,
): boolean => {
  for (let node = template.firstChild; node; node = node.nextSibling) {
    if (!adoptNode(node, scan, parts, result, adoption)) return false;
  }
  return true;
};

const adoptNode = (
  template: Node,
  scan: Scan,
  parts: Part[],
  result: Html,
  adoption: Adoption,
): boolean => {
  if (template.nodeType === 8) {
    const marker = /^w:(\d+)$/.exec((template as Comment).data);
    if (marker) {
      return adoptHole(Number(marker[1]), scan, parts, result, adoption);
    }
  }
  settle(scan, scan.node);
  if (template.nodeType === 3) {
    return takeText(scan, (template as Text).data) !== null;
  }
  const node = scan.node;
  if (template.nodeType === 8) {
    if (!isComment(node, (template as Comment).data)) return false;
    take(scan, node!);
    return true;
  }
  if (
    !node ||
    node.nodeType !== 1 ||
    (node as Element).localName !== (template as Element).localName
  )
    return false;
  const element = node as Element;
  take(scan, element);
  const island = isIsland(element.localName);
  if (!adoptAttributes(template as Element, element, island, parts, result)) {
    return false;
  }
  // An island's subtree is its own render, which this template says nothing
  // about — so the walk goes no further into it than the children it projected.
  if (island) {
    return adoptProjected(
      template as Element,
      element,
      parts,
      result,
      adoption,
    );
  }
  const inner = scanOf(element, element.firstChild);
  if (!adoptChildren(template as Element, inner, parts, result, adoption)) {
    return false;
  }
  settle(inner, null);
  return inner.node === null;
};

// A served node carries the *value* a binding produced rather than the binding
// itself — `.value="${x}"` arrives as the reflecting attribute, a false boolean
// as no attribute at all — so a part binds whatever attribute node is there,
// and the commit that follows writes, seeds or removes exactly as it would on a
// node this render built.
const adoptAttributes = (
  template: Element,
  element: Element,
  island: boolean,
  parts: Part[],
  result: Html,
): boolean => {
  for (const attribute of [...template.attributes]) {
    const written = markersIn(attribute.value);
    if (!written) {
      // An island's tag is rewritten on the way out — every declared prop
      // carrying its *resolved* value — so the text a call site wrote for one
      // is not the text that comes back, and the served attribute is no
      // evidence either way. It is written on instead, exactly as a tag this
      // render built would have carried it, so the island resolves what its
      // call site actually said and reports it for itself.
      if (island) {
        element.setAttribute(attribute.name, attribute.value);
        continue;
      }
      // Everywhere else a static attribute is part of the shape, and the one
      // place the walk compares rather than writes: markup that disagrees about
      // one is not markup this render produced.
      if (element.getAttribute(attribute.name) !== attribute.value) {
        return false;
      }
      continue;
    }
    const part: ValuePart = {
      kind: "value",
      element,
      authored: attribute.name,
      node: element.getAttributeNode(attribute.name),
      hole: result.holes[written.holes[0]],
      statics: written.statics,
      holes: written.holes,
      seeded: false,
    };
    for (const index of written.holes) parts[index] = part;
  }
  return true;
};

// What a nested island received as its children. The parent's template puts them
// inside the tag; the server put them wherever that island's own render
// interpolated them, between the marker pair — so the walk resumes there.
const adoptProjected = (
  template: Element,
  element: Element,
  parts: Part[],
  result: Html,
  adoption: Adoption,
): boolean => {
  const block = template.firstChild;
  if (!block) return true;
  const tag = element.localName;
  const found = childrenMarker(element, childrenOpen(tag));
  if (!found) return false;
  const inner = scanOf(found.parentNode!, found.nextSibling);
  // The template wraps projected content in the same marker pair, so what is
  // walked is what lies between them on both sides.
  for (
    let node = block.nextSibling;
    node && node !== template.lastChild;
    node = node.nextSibling
  ) {
    if (!adoptNode(node, inner, parts, result, adoption)) return false;
  }
  settle(inner, inner.node);
  return isComment(inner.node, childrenClose(tag));
};

const childrenMarker = (element: Element, data: string): Comment | null => {
  const walker = document.createTreeWalker(element, 0x80);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if ((node as Comment).data === data) return node as Comment;
  }
  return null;
};

const adoptHole = (
  index: number,
  scan: Scan,
  parts: Part[],
  result: Html,
  adoption: Adoption,
): boolean => {
  const part: ChildPart = {
    kind: "child",
    parent: scan.parent,
    staticNext: null,
    group: [],
    nodes: [],
    instance: null,
    items: null,
    text: null,
  };
  parts[index] = part;
  // Held back while the hole claims its own content: what a hole *contains* is
  // not what it sits in front of, and settling it against the first node of its
  // own value would leave it inserting there for ever after. Whatever the
  // content left pending — a nested template's own trailing hole — waits with
  // it for the same static node.
  const held = scan.pending;
  scan.pending = [];
  const claimed = claimHole(part, result.values[index], scan, adoption);
  scan.pending = [...held, part, ...scan.pending];
  return claimed;
};

const claimHole = (
  part: ChildPart,
  value: unknown,
  scan: Scan,
  adoption: Adoption,
): boolean => {
  if (value instanceof Html) {
    const nodes: Node[] = [];
    const instance = adoptInstance(value, scan, nodes, adoption);
    if (!instance) return false;
    part.instance = instance;
    part.nodes = nodes;
    return true;
  }
  // The same test `commitChild` makes, so a value is claimed as whatever it
  // would have been built as.
  if (Array.isArray(value) && value.some((item) => item instanceof Html)) {
    const items: Item[] = [];
    for (const entry of value) {
      const nodes: Node[] = [];
      if (entry instanceof Html) {
        const instance = adoptInstance(entry, scan, nodes, adoption);
        if (!instance) return false;
        items.push({
          print: fingerprint(entry),
          key: entry.key,
          instance,
          nodes,
        });
        continue;
      }
      const text = takeHoleText(scan, attributeText(entry));
      if (!text) return false;
      nodes.push(text);
      items.push({
        print: fingerprint(entry),
        key: null,
        instance: null,
        nodes,
      });
    }
    part.items = items;
    part.nodes = items.flatMap((item) => item.nodes);
    return true;
  }
  if (value instanceof Children) {
    return adoptChildrenHole(part, value, scan, adoption.tag);
  }
  const text = takeHoleText(scan, attributeText(value));
  if (!text) return false;
  part.text = text;
  part.nodes = [text];
  return true;
};

// The island's own `args.children` hole. The nodes between the markers are the
// ones `_capture` found, claimed where they already are; the markers themselves
// go, since a subtree this render built would carry none.
const adoptChildrenHole = (
  part: ChildPart,
  value: Children,
  scan: Scan,
  tag: string,
): boolean => {
  const open = scan.node;
  if (!isComment(open, childrenOpen(tag))) return false;
  scan.node = open!.nextSibling;
  const nodes = value.nodes ?? [];
  for (const node of nodes) {
    if (scan.node !== node) return false;
    for (const sink of scan.sinks) sink.push(node);
    scan.node = node.nextSibling;
  }
  const close = scan.node;
  if (!isComment(close, childrenClose(tag))) return false;
  scan.node = close!.nextSibling;
  (open as ChildNode).remove();
  (close as ChildNode).remove();
  part.nodes = nodes;
  return true;
};

const adoptInstance = (
  result: Html,
  scan: Scan,
  nodes: Node[],
  adoption: Adoption,
): Instance | null => {
  const parts: Part[] = new Array(result.holes.length);
  scan.sinks.push(nodes);
  const walked = adoptChildren(
    templateFor(result).content,
    scan,
    parts,
    result,
    adoption,
  );
  scan.sinks.pop();
  if (!walked) return null;
  adoption.host.bindEvents(eventNames(result.statics));
  // No values yet: the commit that follows is this instance's first, and a hole
  // it skipped would be one the server's markup was left to speak for.
  const instance: Instance = { key: result.key, nodes, parts, values: [] };
  adoption.instances.push(instance);
  return instance;
};

/**
 * Renders a result into the markup the server already sent for it, claiming
 * those nodes rather than replacing them.
 *
 * Hands back the instance it bound, or `null` where the markup and the render
 * disagree — in which case nothing has been claimed that matters, and the
 * caller builds the subtree as it otherwise would.
 */
export const adopt = (
  container: Element,
  result: Html,
  host: Host,
): Instance | null => {
  const adoption: Adoption = {
    host,
    tag: container.localName,
    instances: [],
  };
  const scan = scanOf(container, container.firstChild);
  const nodes: Node[] = [];
  const instance = adoptInstance(result, scan, nodes, adoption);
  if (!instance) return null;
  settle(scan, null);
  if (scan.node !== null) return null;
  // Grouped once the walk is over: a hole's place among its siblings is only
  // settled by the static node after it, which the walk may not have reached
  // when the instance holding it was finished.
  for (const built of adoption.instances) group(built.parts);
  commitAll(instance, result, host);
  return instance;
};

// ---------------------------------------------------------------- entry point

/**
 * Mounts or updates an `html()` result into `container` in place.
 *
 * If the result carries the same `key` as last time — the same array reference,
 * guaranteed by the engine for a tagged-template call site evaluated
 * repeatedly — only the holes whose values changed are touched. A different key
 * is a different call site, so there is nothing to patch and the old nodes go.
 * That is why a branch that returns a different template rebuilds while the
 * same template with different values does not.
 */
export const patch = (
  container: Element,
  result: Html,
  host: Host,
  previous: Instance | null,
): Instance => {
  if (previous && previous.key === result.key) {
    update(previous, result, host);
    return previous;
  }
  if (previous) {
    for (const node of previous.nodes) (node as ChildNode).remove();
  }
  const instance = create(result, host);
  for (const node of instance.nodes) container.appendChild(node);
  repoint(instance, container);
  return instance;
};
