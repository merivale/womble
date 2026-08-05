// Shows: listening to a child island (`on-<action>` on the child's own tag),
// reading the announcing element's state off its properties, and a parent
// seeding a child's live field with a literal attribute.

import { define, html, type InferAttributes, type Schema } from "womble";

export const SHIFT_SUMMARY = "shift-summary";

const attributes = {
  lastchanged: "",
  latest: 0,
} satisfies Schema;

export type ShiftSummaryAttributes = InferAttributes<typeof attributes>;

export const defineShiftSummary = (): Promise<void> =>
  define(SHIFT_SUMMARY, {
    attributes,
    // The counters' attributes are literals rather than holes, so each one is
    // seeded by this markup and owned by the counter from then on — the
    // arrangement `<details open>` has with the page around it.
    render: ({ lastchanged, latest }) =>
      html`
        <div class="summary">
          <div class="summary-counters">
            <stat-counter
              label="Coffees"
              count="3"
              on-increment="note"
              on-decrement="note"
            />
            <stat-counter
              label="Deploys"
              count="1"
              on-increment="note"
              on-decrement="note"
            />
            <stat-counter
              label="Incidents"
              count="0"
              on-increment="note"
              on-decrement="note"
            />
          </div>
          <p class="summary-note">${
            lastchanged === ""
              ? "Nothing has moved yet today."
              : `${lastchanged} is now ${latest}.`
          }</p>
        </div>
      `,
    actions: {
      // `element` is the <stat-counter> that announced, so its state is read
      // straight off its properties — the same way a native listener reads
      // `event.target.value`. The event itself carries no payload.
      note: (_state, { element }) => ({
        lastchanged: (element as HTMLElement & { label: string }).label,
        latest: (element as HTMLElement & { count: number }).count,
      }),
    },
  });
