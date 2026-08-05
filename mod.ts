/**
 * Womble — a declarative library for browser-native custom elements.
 *
 * Define a component's attributes, the actions by which they are allowed to
 * change, and how it renders as a function of them; the same `render` produces
 * the server's markup and the browser's hydration and re-renders. See README.md
 * for the full contract, and `@merivale/womble/testing` for the test-only entry
 * point.
 *
 * @module
 */

export { html, unsafeHtml } from "./src/html.ts";
export type { HtmlResult } from "./src/lib.ts";
export { define, definition } from "./src/define.ts";
export { setLogger } from "./src/log.ts";
export type { LogEntry } from "./src/log.ts";
export { Live } from "./src/types.ts";
export {
  /** One store's value, as `storeSeeds()` carries it from a render to the browser. */
  type Seed as StoreSeed,
  type Store,
  store,
  storeSeeds,
  withStores,
} from "./src/store.ts";

// The types a component author writes down, and nothing else. A definition is
// written as values and its types are read back off it, so the machinery that
// does the reading — `Action`, `SchemaField`, `Ancestors`, the halves of
// `CustomElement` — has no call site outside this library and stays inside it.
//
// Each callback is represented by the type of the `args` object it is handed,
// and not by the type of the function itself. That is the shape authors
// actually write: a `render` or an action declared apart from its definition
// literal annotates its parameters and lets the return type infer, so
// `RenderArgs` earns its place and a `Render` function type would not. Adding
// an export later is a minor version; removing one is not.
export type {
  ActionArgs,
  ActionsOn,
  CustomElement,
  Definition,
  EffectArgs,
  InferAttributes,
  InferType,
  RenderArgs,
  Schema,
  Source,
} from "./src/contract.ts";
