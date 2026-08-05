// Every tag a `define()` has been made for. The server has nothing else — a
// definition here is what makes a tag an island rather than unknown markup —
// and the browser reads it for the same reason a call site does: to know how a
// prop of that island's is written.

import type { Html } from "./lib.ts";
import type { Source } from "./contract.ts";

// What a definition's callbacks look like once their declared types have been
// erased. `unknown` rather than `any`: an entry is read by machinery that knows
// nothing about the schema behind it, and everything that reaches into one of
// these values should have to say so at the point it does.
type ErasedAttributes = Record<string, unknown>;
type ErasedArgs = Record<string, unknown>;

export type PreparedAction = {
  params: Record<string, unknown>;
  run: (attributes: ErasedAttributes, args: ErasedArgs) => unknown;
};

export type Entry = {
  tag: string;
  schema: Record<string, unknown>;
  /** Declared keys in schema order — which is the order attributes are written in. */
  keys: string[];
  /** The lowercased attribute a key travels as, and the way back. */
  attributeFor: Map<string, string>;
  keyFor: Map<string, string>;
  actions: Map<string, PreparedAction>;
  effects: Map<string, (args: ErasedArgs) => unknown>;
  sources: Source[];
  ancestors: string[];
  render: (attributes: ErasedAttributes, args: ErasedArgs) => Html;
  /** Fields and actions whose names the platform, or the library, already had. */
  skipAccessor: Set<string>;
  skipMethod: Set<string>;
  silent: Set<string>;
};

const entries = new Map<string, Entry>();

export const setEntry = (entry: Entry): void => {
  entries.set(entry.tag, entry);
};

export const entryFor = (tag: string): Entry | undefined =>
  entries.get(tag.toLowerCase());

export const isIsland = (tag: string): boolean =>
  entries.has(tag.toLowerCase());
