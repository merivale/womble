// The scaffolding every test would otherwise write out longhand: tag names, the
// server pass, the page load, the definitions, the flush, event dispatch, and
// the log capture. A test talks to the `Context` this returns and to nothing else
// except `q`/`qa` from the public testing entry.
//
// Two things it is deliberately strict about:
//
//  - **`mount` is the real lifecycle**, not a shortcut. It renders the markup on
//    the server (where a definition is a registry entry and nothing more), ships
//    that markup to a fresh page, and only then runs the definitions the way a
//    client bundle does — so the markup a test hydrates is always genuine server
//    output, and every DOM test is a small SSR/hydration parity check.
//  - **A test that says nothing about reports is asserting there were none.**
//    Womble degrades rather than throws, so a component that never hydrated
//    fails silently; the teardown assertion is what stops that passing.

import { afterEach, beforeEach } from "@std/testing/bdd";
import {
  type ActionsOn,
  define,
  type Definition,
  html,
  type HtmlResult,
  type InferAttributes,
  type RenderArgs,
  type Schema,
  type Store,
  store,
} from "womble";
import {
  captureLogs,
  flush,
  type LogEntry,
  mount as openPage,
  q,
  resetStore,
  teardownDom,
} from "womble/testing";
import { assertReports, type ExpectedReport } from "./asserts.ts";

/** A component recorded by `ctx.component()`: its generated tag, and what its renders have seen. */
export type Component<S extends Schema = Schema> = {
  readonly tag: string;
  /** Renders since this component's markup reached the browser — the server pass is not counted. */
  renders: number;
  /** The attributes each of those renders received. */
  attributesSeen: InferAttributes<S>[];
};

// A component's attribute properties and action methods are defined at runtime,
// so there is no static type for `el.count` — the same escape hatch `testing.ts`'s
// own `q`/`create` make.
// deno-lint-ignore no-explicit-any
export type Loose = any;

/**
 * An ancestor out of an action's or an effect's `ancestors` map, typed loosely.
 *
 * The map hands back the live element, and the checker resolves its attributes
 * and actions through `HTMLElementTagNameMap` — which a generated tag is never
 * in, so it knows this one only as an `HTMLElement`. A component published the
 * documented way needs no such thing.
 */
export const live = (element: HTMLElement | undefined): Loose => element;

// Module-level, so a tag is unique across the whole run: `deno test` shares one
// process, and Womble's registry is a module-level singleton.
let generated = 0;

type Record_ = {
  handle: Component<Schema>;
  tag: string;
  definition: Definition<Schema>;
  /** How far this definition has been registered: not at all, in the registry, or as a custom element. */
  level: "none" | "registry" | "dom";
};

export const harness = (): Context => {
  let logs: LogEntry[] = [];
  let restore = () => {};
  let records: Record_[] = [];
  let expected: ExpectedReport[] = [];
  let stores: { readonly id: string }[] = [];
  let pageOpen = false;

  beforeEach(() => {
    records = [];
    expected = [];
    stores = [];
    pageOpen = false;
    ({ entries: logs, restore } = captureLogs());
  });

  afterEach(() => {
    const reported = [...logs];
    restore();
    teardownDom();
    // A store outlives the test that made it — an action left in flight, or an
    // error left in the map, would otherwise be inherited by whatever runs next
    // in the same process.
    for (const made of stores) resetStore(made);
    assertReports(reported, expected);
  });

  // Registers whatever hasn't been registered to the level the environment
  // currently allows. Before a page is open that's the registry alone — which
  // is all the server has, and all SSR needs.
  const defineAll = (): void => {
    const hasDom = typeof customElements !== "undefined";
    for (const record of records) {
      if (record.level === "dom" || (record.level === "registry" && !hasDom)) {
        continue;
      }
      define(record.tag, record.definition);
      record.level = hasDom ? "dom" : "registry";
    }
  };

  const recordOf = (handle: Component<Schema>): Record_ => {
    const record = records.find((entry) => entry.handle === handle);
    if (!record) throw new Error("no such component recorded");
    return record;
  };

  const openMarkup = async (markup: string): Promise<void> => {
    if (pageOpen) {
      document.body.innerHTML = markup;
      return;
    }
    await openPage(markup);
    pageOpen = true;
  };

  const ready = async (): Promise<void> => {
    if (!pageOpen) await openMarkup("");
    defineAll();
    await flush();
  };

  // Two call signatures rather than one taking `string | Definition`: a union
  // parameter is not an inference site, so a single signature would lose the
  // `actions` map's own shape — and with it the typing of `element.<action>()`
  // inside an effect.
  function component<
    S extends Schema,
    T extends string,
    A extends ActionsOn<S, T>,
  >(definition: Definition<S, A, T>): Component<S>;
  function component<
    S extends Schema,
    T extends string,
    A extends ActionsOn<S, T>,
  >(name: string, definition: Definition<S, A, T>): Component<S>;
  function component<
    S extends Schema,
    T extends string,
    A extends ActionsOn<S, T>,
  >(
    nameOrDefinition: string | Definition<S, A, T>,
    maybeDefinition?: Definition<S, A, T>,
  ): Component<S> {
    const definition = (
      typeof nameOrDefinition === "string" ? maybeDefinition : nameOrDefinition
    ) as Definition<S, A, T>;
    const tag =
      typeof nameOrDefinition === "string"
        ? `w-${nameOrDefinition}`
        : `w-${++generated}`;
    const handle: Component<S> = { tag, renders: 0, attributesSeen: [] };
    const counted: Definition<S, A, T> = {
      ...definition,
      render: (
        attributes: InferAttributes<S>,
        args: RenderArgs,
      ): HtmlResult => {
        handle.renders++;
        handle.attributesSeen.push(attributes);
        return definition.render(attributes, args);
      },
    };
    records.push({
      handle: handle as Component<Schema>,
      tag,
      definition: counted as unknown as Definition<Schema>,
      level: "none",
    });
    return handle;
  }

  const ssr = <S extends Schema>(
    handle: Component<S>,
    props: Partial<InferAttributes<S>> = {},
    children?: string,
  ): string => {
    defineAll();
    return String(tagResult(handle.tag, props, children));
  };

  const mount = async <S extends Schema>(
    handle: Component<S>,
    props: Partial<InferAttributes<S>> = {},
    children?: string,
  ): Promise<Loose> => {
    const markup = ssr(handle, props, children);
    // The server's own pass is not what a DOM test is asking about: it renders
    // in a different process in real life, and `ctx.ssr`/`parity` are how a
    // test asserts on it.
    logs.length = 0;
    for (const record of records) {
      record.handle.renders = 0;
      record.handle.attributesSeen.length = 0;
    }
    await openMarkup(markup);
    defineAll();
    await flush();
    return q(handle.tag);
  };

  const mountMarkup = async (markup: string): Promise<void> => {
    await openMarkup(markup);
    defineAll();
    await flush();
  };

  const raw = (markup: string): string => {
    defineAll();
    return String(html([markup] as unknown as TemplateStringsArray));
  };

  // The thunk matters: `html` serializes a prop by the receiving island's
  // declared type, so the call site has to be evaluated after the definitions
  // are in the registry — which is the order a server runs them in anyway.
  const expand = (call: () => HtmlResult): string => {
    defineAll();
    return String(call());
  };

  const create = async <S extends Schema>(
    handle: Component<S>,
  ): Promise<Loose> => {
    await ready();
    return document.createElement(handle.tag);
  };

  // A store's id is the key its seed travels under, so two alive at once must
  // not share one — the same reason a tag is generated rather than written.
  const makeStore = <V extends Record<string, unknown>, A>(
    definition: StoreDefinition<V, A>,
  ): Store<V, A> => {
    const made = store(`w-store-${++generated}`, definition);
    stores.push(made);
    return made;
  };

  const target = (root: Element, selector?: string | null): Element => {
    if (!selector) return root;
    const found = root.querySelector(selector);
    if (!found) {
      throw new Error(`no element matching "${selector}" in ${root.localName}`);
    }
    return found;
  };

  const markup = (root: Element, selector?: string): string =>
    target(root, selector ?? null).innerHTML.replace(DELEGATION_ATTRIBUTE, "");

  const fire = (
    root: Element,
    selector: string | null,
    type: string,
    init: EventInit & { detail?: unknown } = {},
  ): void => {
    const { detail, ...rest } = init;
    target(root, selector).dispatchEvent(
      detail === undefined
        ? new Event(type, { bubbles: true, ...rest })
        : new CustomEvent(type, { bubbles: true, detail, ...rest }),
    );
  };

  return {
    component,
    ssr,
    mount,
    mountMarkup,
    raw,
    expand,
    open: (markup = "") => openMarkup(markup),
    register: <S extends Schema>(handle: Component<S>): Promise<void> => {
      const record = recordOf(handle as unknown as Component<Schema>);
      record.level = typeof customElements !== "undefined" ? "dom" : "registry";
      return define(record.tag, record.definition);
    },
    flush,
    ready,
    create,
    attach: (element: Element): Loose => document.body.appendChild(element),
    store: makeStore,
    click: (root: Element, selector?: string) =>
      fire(root, selector ?? null, "click"),
    fire,
    node: (root: Element, selector: string): Loose => target(root, selector),
    nodes: (root: Element, selector: string): Loose[] => [
      ...root.querySelectorAll(selector),
    ],
    markup,
    text: (root: Element, selector?: string) =>
      target(root, selector).textContent,
    attributes: (element: Element): string[] =>
      [...element.attributes]
        .map((attribute) => `${attribute.name}=${attribute.value}`)
        .sort(),
    expectReport: (report: ExpectedReport) => expected.push(report),
    get logs() {
      return logs;
    },
  };
};

export type Context = {
  /** Records a definition under a generated tag (`w-1`, or `w-<name>` when named). Nothing is registered until it's needed. */
  component: {
    <S extends Schema, T extends string, A extends ActionsOn<S, T>>(
      definition: Definition<S, A, T>,
    ): Component<S>;
    <S extends Schema, T extends string, A extends ActionsOn<S, T>>(
      name: string,
      definition: Definition<S, A, T>,
    ): Component<S>;
  };
  /** The server markup for this component with these props — the props go through real attribute holes, so their wire format is the library's, not the harness's. */
  ssr: <S extends Schema>(
    handle: Component<S>,
    props?: Partial<InferAttributes<S>>,
    children?: string,
  ) => string;
  /** Server-render, load the page, run the definitions: the element, hydrated. */
  mount: <S extends Schema>(
    handle: Component<S>,
    props?: Partial<InferAttributes<S>>,
    children?: string,
  ) => Promise<Loose>;
  /** The same, for markup a test authors by hand — stale server output, a missing attribute, a non-Womble ancestor. */
  mountMarkup: (markup: string) => Promise<void>;
  /** Stringifies markup through island expansion, for a case whose attributes have to be written out literally. */
  raw: (markup: string) => string;
  /** The same for a call site with holes in it: registers the definitions, then evaluates the template — the order the server does both in. */
  expand: (call: () => HtmlResult) => string;
  /** Opens a page and registers nothing — for a test that has to arrange something before the definitions run. */
  open: (markup?: string) => Promise<void>;
  /** Runs one definition's `define()` now, without flushing — for the lifecycle tests, which are about the order these two things happen in. */
  register: <S extends Schema>(handle: Component<S>) => Promise<void>;
  /** Drains the microtask queue the registrations are parked in. Pair with `register`; every other entry point flushes for itself. */
  flush: () => Promise<void>;
  /** Opens an empty page and registers every recorded definition. */
  ready: () => Promise<void>;
  /** A detached element of this component's tag, for the pre-connection paths. */
  create: <S extends Schema>(handle: Component<S>) => Promise<Loose>;
  attach: (element: Element) => Loose;
  /** A store under a generated id, reset for you at teardown. */
  store: <V extends Record<string, unknown>, A>(
    definition: StoreDefinition<V, A>,
  ) => Store<V, A>;
  click: (root: Element, selector?: string) => void;
  fire: (
    root: Element,
    selector: string | null,
    type: string,
    init?: EventInit & { detail?: unknown },
  ) => void;
  /** One node inside a component, for the identity assertions patching is about. Throws rather than returning null when nothing matches. */
  node: (root: Element, selector: string) => Loose;
  /** Every node matching, as an array — what a list assertion reaches for. */
  nodes: (root: Element, selector: string) => Loose[];
  /** Rendered markup, `on-*` attributes stripped: a markup comparison is about structure and values, and pinning the delegation attributes makes every such test fail when an unrelated action is added. */
  markup: (root: Element, selector?: string) => string;
  text: (root: Element, selector?: string) => string | null;
  attributes: (element: Element) => string[];
  /** Declares a report this test expects. Without one, the test asserts Womble reported nothing. */
  expectReport: (report: ExpectedReport) => void;
  readonly logs: LogEntry[];
};

const DELEGATION_ATTRIBUTE = /\s+on-[\w-]+="[^"]*"/g;

/** What `store()` takes after its id — named here so the harness can supply the id itself. */
type StoreDefinition<V extends Record<string, unknown>, A> = Parameters<
  typeof store<V, A>
>[1];

// Every prop is an attribute-whole interpolation, so `Boolean` presence, JSON
// serialization and escaping are decided by the library rather than reimplemented
// here — the harness can't quietly disagree with the wire format it's testing.
const tagResult = (
  tag: string,
  props: Record<string, unknown>,
  children?: string,
): HtmlResult => {
  const keys = Object.keys(props);
  const close = children === undefined ? "/>" : `>${children}</${tag}>`;
  const strings =
    keys.length === 0
      ? [`<${tag} ${close}`]
      : [
          `<${tag} ${keys[0]}="`,
          ...keys.slice(1).map((key) => `" ${key}="`),
          `" ${close}`,
        ];
  return html(
    strings as unknown as TemplateStringsArray,
    ...keys.map((key) => props[key]),
  );
};
