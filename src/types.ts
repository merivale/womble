// The schema — a component's default attributes, which is also the declaration
// of what each attribute may carry. One object answers "what type is this
// field", "what does it hold when the attribute is absent", and "what does its
// text look like on the wire", so those three can never drift apart.

import { report } from "./log.ts";

const LIVE = Symbol.for("womble.live");

type LiveWrapper = { [LIVE]: true; value: unknown };

/**
 * A field the component owns from its first write: the attribute is only a seed.
 *
 * Typed as `T` rather than as the wrapper it really is, so `Live("")` still
 * reads as a string field everywhere the schema is inspected. The wrapper is a
 * runtime detail; the declaration it stands in for is what the author wrote.
 * `Symbol.for` rather than a fresh symbol, so two copies of this module loaded
 * side by side still recognise each other's fields.
 */
export const Live = <T>(value: T): T =>
  ({ [LIVE]: true, value }) as unknown as T;

export const isLiveField = (field: unknown): boolean =>
  typeof field === "object" && field !== null && LIVE in field;

const inside = (field: unknown): unknown =>
  isLiveField(field) ? (field as LiveWrapper).value : field;

export const isBooleanField = (field: unknown): boolean =>
  typeof inside(field) === "boolean";

const isObjectField = (field: unknown): boolean => {
  const value = inside(field);
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

/** What a field is called when a report has to name its type. */
export const expectedFor = (field: unknown): string => {
  const value = inside(field);
  return Array.isArray(value) ? "array" : typeof value;
};

const clone = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(clone)
    : typeof value === "object" && value !== null
      ? Object.fromEntries(
          Object.entries(value as Record<string, unknown>).map(
            ([key, nested]) => [key, clone(nested)],
          ),
        )
      : value;

/**
 * The value a field holds when its attribute is absent — a fresh copy, never
 * the schema's own.
 *
 * Cloned rather than handed out, because the schema object outlives every
 * element reading from it: two components defaulting to the same object
 * declaration must not end up sharing one, or a write through the first would
 * appear in the second.
 */
export const defaultValueFor = (field: unknown): unknown =>
  clone(inside(field));

/**
 * Reads the attribute text a field's type expects.
 *
 * A boolean is presence, so absence is `false` rather than "no value"; every
 * other field answers `undefined` when the attribute isn't there, and
 * `undefined` again when its text can't be parsed at all.
 */
export const parseValue = (field: unknown, raw: unknown): unknown => {
  const declared = inside(field);
  if (typeof declared === "boolean") return raw !== null && raw !== undefined;
  if (raw === null || raw === undefined) return undefined;
  const text = String(raw);
  if (typeof declared === "number") return Number(text);
  if (typeof declared === "string") return text;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/**
 * The attribute text a value travels as, for a field declared this way.
 *
 * Not the whole answer for a boolean field, which has no text meaning false —
 * ask `isBooleanField` first and write presence or absence instead. Every
 * caller does.
 *
 * Deliberately not injective: `-0` serializes to `"0"` and reads back as `0`,
 * and a number too large for its own text does not survive either. That is why
 * reflection round-trips a value through `parseValue` before writing it, and
 * reports rather than writing text the attribute could not carry back.
 */
export const serializeValue = (field: unknown, value: unknown): string => {
  const declared = inside(field);
  if (isObjectField(field)) {
    return JSON.stringify(ordered(declared as Record<string, unknown>, value));
  }
  return String(value);
};

/** The declared keys and nothing else: a key no schema names has no round trip to survive. */
export const pruneValue = (field: unknown, value: unknown): unknown =>
  isObjectField(field)
    ? ordered(inside(field) as Record<string, unknown>, value)
    : value;

// The schema's key order, not the value's, so the same state serializes to the
// same text however an action happened to build it — which is what makes the
// server's markup and the browser's reflection of it byte-identical rather than
// merely equivalent, and what lets a parity test compare them as strings.
const ordered = (
  declared: Record<string, unknown>,
  value: unknown,
): unknown => {
  if (typeof value !== "object" || value === null) return value;
  const source = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(declared)) {
    out[key] = isObjectField(declared[key])
      ? ordered(declared[key] as Record<string, unknown>, source[key])
      : source[key];
  }
  return out;
};

/** Structural comparison, with `Object.is` at the leaves — which is what catches `-0`. */
export const sameValue = (a: unknown, b: unknown): boolean => {
  if (
    typeof a !== "object" ||
    a === null ||
    typeof b !== "object" ||
    b === null
  ) {
    return Object.is(a, b);
  }
  const left = a as Record<string, unknown>,
    right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => key in right && sameValue(left[key], right[key]));
};

export type ValidationError = {
  key: string;
  expected: string;
  received: unknown;
  reason: "missing" | "type-mismatch";
};

export type Validation = { valid: boolean; errors: ValidationError[] };

/** Checks a whole value against a schema, naming every key that fails and why. */
export const validateAttributes = (
  schema: unknown,
  values: unknown,
): Validation => {
  const errors: ValidationError[] = [];
  walk(schema as Record<string, unknown>, values, "", errors);
  return { valid: errors.length === 0, errors };
};

// Depth-first, naming a nested key by its path (`owner.name`) rather than by
// the attribute it arrived in. An object field travels as one blob of JSON, so
// the attribute's name alone would not say which part of it was wrong.
const walk = (
  schema: Record<string, unknown>,
  values: unknown,
  prefix: string,
  errors: ValidationError[],
): void => {
  const source = (values ?? {}) as Record<string, unknown>;
  for (const [key, field] of Object.entries(schema)) {
    const path = prefix + key;
    const value = source[key];
    const expected = expectedFor(field);
    if (value === undefined) {
      errors.push({
        key: path,
        expected,
        received: undefined,
        reason: "missing",
      });
    } else if (!holds(field, value)) {
      errors.push({
        key: path,
        expected,
        received: value,
        reason: "type-mismatch",
      });
    } else if (isObjectField(field)) {
      walk(inside(field) as Record<string, unknown>, value, `${path}.`, errors);
    }
  }
};

// A number field rejects `NaN` and the infinities along with the wrong type:
// they are all `typeof "number"`, and none of them survives the trip out to an
// attribute and back, so a schema that accepted them here would produce a value
// that silently changed on the next reflection.
const holds = (field: unknown, value: unknown): boolean => {
  const expected = expectedFor(field);
  if (expected === "number") {
    return typeof value === "number" && Number.isFinite(value);
  }
  if (expected === "string") return typeof value === "string";
  if (expected === "boolean") return typeof value === "boolean";
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

/**
 * The mistakes a schema can make that no attribute can reach, reported once at
 * `define()` time rather than left to surface as a puzzling value later.
 */
export const checkSchema = (
  schema: Record<string, unknown>,
  tag: string,
  what: string,
): void => {
  const faults: string[] = [];
  inspect(schema, "", faults, what, false);
  if (faults.length === 0) return;
  report(
    "invalid-schema",
    tag,
    `<${tag}>: invalid schema\n${faults
      .map((fault) => `- ${fault}`)
      .join("\n")}`,
  );
};

const inspect = (
  schema: Record<string, unknown>,
  prefix: string,
  faults: string[],
  what: string,
  nested: boolean,
): void => {
  for (const [key, field] of Object.entries(schema)) {
    const path = `${what} "${prefix}${key}"`;
    if (nested && isLiveField(field)) {
      faults.push(
        `${path} is declared Live() inside an object — only a whole field can be live`,
      );
      continue;
    }
    const value = inside(field);
    if (Array.isArray(value)) {
      faults.push(
        `${path} is declared as an array — no attribute in HTML carries a list; use a delimited string, a store, or call-site children`,
      );
    } else if (value === null) {
      faults.push(`${path} is declared as null, which has no attribute text`);
    } else if (typeof value === "function") {
      faults.push(
        `${path} is declared as a function, which no attribute can carry`,
      );
    } else if (typeof value === "number" && !Number.isFinite(value)) {
      faults.push(
        `${path} is declared as ${String(value)}, which no attribute can carry`,
      );
    } else if (value === true && !nested) {
      faults.push(
        isLiveField(field)
          ? `${path} is declared as a boolean defaulting to true — an absent attribute reads as false, and as true of a live field's seed the default would be unreachable from markup, silently`
          : `${path} is declared as a boolean defaulting to true — an absent attribute reads as false, so the default could never be reached`,
      );
    } else if (typeof value === "object") {
      inspect(
        value as Record<string, unknown>,
        `${prefix}${key}.`,
        faults,
        what,
        true,
      );
    }
  }
};
