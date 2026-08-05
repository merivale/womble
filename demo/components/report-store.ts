// Shows: `setLogger`'s sink, kept in a store so a component can render it.
//
// Womble degrades rather than throwing — an unusable attribute, a missing
// ancestor, an effect that throws are all *reported* and the page
// carries on. The cost is that a real bug goes unnoticed if nothing is
// watching, so this demo watches.

import { type LogEntry, store } from "womble";

export const MAX_ENTRIES = 20;

export const reports = store("reports", {
  state: { entries: [] as LogEntry[] },
  actions: {
    record: ({ entries }, { entry }: { entry: LogEntry }) => ({
      entries: [...entries, entry].slice(-MAX_ENTRIES),
    }),
    clear: () => ({ entries: [] }),
  },
});
