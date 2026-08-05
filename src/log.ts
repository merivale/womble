// Where a failure goes. Womble degrades rather than throwing, so every
// recoverable mistake becomes an entry here instead of an exception: the page
// carries on, and whoever installed a logger hears about it.

export type LogKind =
  | "invalid-attribute"
  | "invalid-schema"
  | "invalid-template"
  | "missing-ancestor"
  | "reserved-name"
  | "native-event-action"
  | "effect-error"
  | "source-error"
  | "store-error"
  | "registration-failed"
  | "reflection-mismatch"
  | "hydration-mismatch";

export type LogEntry = {
  level: "error";
  kind: LogKind;
  /** The component the report is about, or `null` for one no element owns. */
  component: string | null;
  message: string;
  detail?: unknown;
};

/**
 * Where reports go. Installed with `setLogger`, which hands back the restore
 * for whatever was there before — a pair rather than a stack, so a test can put
 * the previous sink back without the library keeping a list of them.
 */
export type Logger = (entry: LogEntry) => void;

const PREFIX = "[merivale/womble]";

// `console.error` and nothing else: a library that degrades rather than throwing
// has to be heard by default, and anything cleverer than this is the
// application's choice to make rather than one to inherit.
const defaultLogger: Logger = (entry) => {
  if ("detail" in entry) {
    console.error(`${PREFIX} ${entry.message}`, entry.detail);
  } else console.error(`${PREFIX} ${entry.message}`);
};

let logger: Logger = defaultLogger;

/** Installs a logger, and hands back the restore for whatever was there before. */
export const setLogger = (next: Logger): (() => void) => {
  const previous = logger;
  logger = next;
  return () => {
    logger = previous;
  };
};

// Two entry points rather than an optional parameter: `detail` decides how the
// default sink prints, and "absent" has to be distinguishable from "present and
// undefined" for that to work.
export const report = (
  kind: LogKind,
  component: string | null,
  message: string,
): void => logger({ level: "error", kind, component, message });

export const reportWith = (
  kind: LogKind,
  component: string | null,
  message: string,
  detail: unknown,
): void => logger({ level: "error", kind, component, message, detail });
