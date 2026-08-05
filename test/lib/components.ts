// The component shapes more than one chapter reaches for, where the component
// is the vehicle rather than the subject. Anything a chapter is actually about
// is still written inline, in the test that is about it.

import { type Definition, definition, html, type Schema } from "womble";

/**
 * A component that renders its own resolved attributes, so a case can say what
 * arrived on the far side rather than inventing markup to carry it.
 *
 * `key=value` per attribute, values as JSON — which makes a string's quotes
 * visible, and a number's absence of them.
 */
export const shown = <S extends Schema>(attributes: S): Definition<S> => ({
  attributes,
  render: (values) =>
    html`
      ${show(values)}
    `,
});

/** `shown` as the factory a `parity` case takes, so no state leaks between substrates. */
export const showing =
  <S extends Schema>(attributes: S) =>
  (): Definition<S> =>
    shown(attributes);

export const show = (values: object): string =>
  Object.entries(values)
    .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
    .join(" ");

/**
 * The smallest component with an action: `<p>` holding a count, and a `+`
 * button whose `on-click` runs `inc`.
 *
 * Written through the public `definition()` helper, which is what a consumer
 * declaring a component apart from its `define()` call reaches for.
 */
export const counting = () =>
  definition({
    attributes: { count: 0 },
    render: ({ count }) =>
      html`
        <p>${count}</p><button on-click="inc">+</button>
      `,
    actions: { inc: ({ count }) => ({ count: count + 1 }) },
  });
