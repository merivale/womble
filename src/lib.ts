// The pieces both substrates need: the shape a template reduces to, the
// escaping every value goes through, and the marker that lets a result say
// where its call-site children belong.
//
// It exists to be a leaf. Island expansion is the server's, patching is the
// browser's, and each has to name what the other produces — so without a module
// below both, `html.ts` and `server.ts` would have to import each other.
// Nothing here may import either.

/** Call-site content: a marker on the server, the live nodes in the browser. */
export class Children {
  constructor(
    readonly markup: string | null,
    readonly nodes: Node[] | null,
  ) {}
}

export const CHILDREN_TOKEN = "\u0003";

// The comments an island's call-site children arrive between. Stamped with the
// tag whose render wrote them, because the pair is not reliably the first one in
// the subtree: an island that renders another island before its own children
// hole puts that one's pair first, and an island that projects its children
// *into* another puts its own pair inside that one's. The stamp is what lets
// each island find the pair its own render wrote.
export const childrenOpen = (tag: string): string => `children:${tag}`;
export const childrenClose = (tag: string): string => `/children:${tag}`;

export type HoleKind =
  "child" | "attribute" | "boolean" | "property" | "none" | "pending";

/** Where a hole sits, decided once when the template is evaluated. */
export type Hole = {
  kind: HoleKind;
  /** The attribute the hole writes, as it should appear in the DOM. */
  name: string | null;
  /** The tag the attribute is on, lowercased. */
  tag: string | null;
  /** Whether the hole is the whole of that attribute's value. */
  whole: boolean;
  /** The declared field this hole is a prop of, when the tag is an island. */
  field?: unknown;
  /** The live property to assign, for a `.prop` binding in the browser. */
  property?: string;
  /**
   * Whether the author left the value unquoted (`n=${x}` rather than
   * `n="${x}"`), so there is no closing quote for `write` to step over.
   */
  unquoted?: boolean;
};

export class Html {
  #raw: string | undefined;
  // Handed in rather than imported, because expansion is the server's and this
  // module sits below it. `html.ts` is the only place that both constructs one
  // of these and can see `expand`, which is what keeps the dependency one-way.
  readonly #expand: (markup: string) => string;
  constructor(
    readonly key: TemplateStringsArray,
    readonly statics: readonly string[],
    readonly values: readonly unknown[],
    readonly holes: readonly Hole[],
    readonly build: () => string,
    expand: (markup: string) => string,
  ) {
    this.#expand = expand;
  }
  /** The finished markup, which only the server ever asks for — so no value is stringified until it does. */
  get raw(): string {
    if (this.#raw === undefined) this.#raw = this.build();
    return this.#raw;
  }
  toString(): string {
    return this.#expand(this.raw);
  }
}

export type HtmlResult = Html;

export const escapeText = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const escapeAttribute = (text: string): string =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** What a value reads as when nothing has declared a type for it. */
export const attributeText = (value: unknown): string =>
  value === null || value === undefined
    ? ""
    : Array.isArray(value)
      ? value.map(attributeText).join(", ")
      : String(value);

const RECEIPTS = new WeakSet<Promise<unknown>>();

/**
 * A promise that is only a receipt for someone else's work, not a result of
 * this action's own.
 *
 * An action may return a promise to say "wait for me". It may also return one
 * incidentally — by calling another action, or dispatching to a store, and
 * handing back what that gave it. Marking the ones the library itself made is
 * what lets the second case be told from the first, so an action is not put
 * into `pending` for awaiting a receipt it never meant as its own work.
 */
export const receipt = <T>(promise: Promise<T>): Promise<T> => {
  RECEIPTS.add(promise);
  return promise;
};

export const isReceipt = (value: unknown): boolean =>
  value instanceof Promise && RECEIPTS.has(value);
