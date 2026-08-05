// Shows: a live field beside two config ones, a boolean config field (which is
// a boolean attribute), a list of nested `html` results, and an action that
// declines to commit.

import { define, html, type InferAttributes, Live, type Schema } from "womble";

export const STAR_RATING = "star-rating";

// `value` is live and the other two are config — the same split HTML draws
// between `<input>.value` and `<details open>`. The markup's `value` is where
// this rating *starts*; once the user has picked one it is theirs, so it stays
// on the property and the attribute keeps the original as the default. `max`
// and `readonly` are configuration: a parent owns them, they reflect, and
// changing either attribute changes the component.
const attributes = {
  value: Live(0),
  max: 5,
  readonly: false,
} satisfies Schema;

export type StarRatingAttributes = InferAttributes<typeof attributes>;

export const defineStarRating = (): Promise<void> =>
  define(STAR_RATING, {
    attributes,
    render: ({ value, max, readonly }) =>
      html`
        <div class="${readonly ? "stars stars-readonly" : "stars"}">
          ${Array.from({ length: max }, (_, index) => index + 1).map(
            (n) =>
              html`
              <button
                type="button"
                class="star"
                data-value="${n}"
                disabled="${readonly}"
                aria-label="${n} of ${max}"
                on-click="rate"
              >
                ${n <= value ? "★" : "☆"}
              </button>
            `,
          )}
        </div>
      `,
    actions: {
      // Which star was clicked comes off the element, the same way a native
      // listener reads `event.target.value`. Returning nothing when readonly
      // commits nothing — but it still announces, so a parent hears a click it
      // may want to respond to either way.
      rate: (state, { element }) =>
        state.readonly ? undefined : { value: Number(element.dataset.value) },
    },
  });
