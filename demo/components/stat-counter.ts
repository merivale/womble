// Shows: live vs config attributes, actions as attribute transitions, actions
// as methods on the element, and a committed action announcing itself.

import {
  type CustomElement,
  define,
  definition,
  html,
  type InferAttributes,
  Live,
  type Schema,
} from "womble";

export const STAT_COUNTER = "stat-counter";

// `count` is the user's, not the page's: the attribute says where to start
// counting, and from the first click the component owns it — so it never
// reflects back. `label` and `step` are config: a parent owns them, they
// reflect, and changing either attribute changes the component.
const attributes = {
  label: "",
  count: Live(0),
  step: 1,
} satisfies Schema;

export type StatCounterAttributes = InferAttributes<typeof attributes>;

const statCounter = definition({
  attributes,
  render: ({ label, count }) =>
    html`
      <div class="counter">
        <button
          type="button"
          class="counter-step"
          on-click="decrement"
          aria-label="Decrease ${label}"
        >
          −
        </button>
        <p class="counter-readout">
          <span class="counter-count">${count}</span>
          <span class="counter-label">${label}</span>
        </p>
        <button
          type="button"
          class="counter-step"
          on-click="increment"
          aria-label="Increase ${label}"
        >
          +
        </button>
      </div>
    `,
  actions: {
    // Neither name is a native event, so both announce themselves as
    // bubbling events a parent can hear with `on-increment` / `on-decrement`.
    increment: ({ count, step }) => ({ count: count + step }),
    decrement: ({ count, step }) => ({ count: Math.max(0, count - step) }),
  },
});

export const defineStatCounter = (): Promise<void> =>
  define(STAT_COUNTER, statCounter);

declare global {
  interface HTMLElementTagNameMap {
    "stat-counter": CustomElement<typeof statCounter>;
  }
}
