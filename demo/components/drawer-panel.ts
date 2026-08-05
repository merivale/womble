// Shows: a component commanded from outside the tree — its actions are methods
// on the element — plus an effect that registers a listener somewhere other
// than the component itself, and cleans it up on disconnect.

import {
  type CustomElement,
  define,
  definition,
  html,
  type InferAttributes,
  type Schema,
} from "womble";

export const DRAWER_PANEL = "drawer-panel";

// A config boolean has to default to `false`: absence is all a boolean
// attribute has to say false with. Named so that absence is the default, the
// way HTML names `novalidate` and `readonly`.
const attributes = {
  heading: "",
  expanded: false,
} satisfies Schema;

export type DrawerPanelAttributes = InferAttributes<typeof attributes>;

const drawerPanel = definition({
  attributes,
  // `hidden="${!expanded}"` rather than a conditional `${children}` hole: a
  // falsy hole drops the whole boolean attribute, and call-site children are
  // captured once, from the markup the first render produced — so a hole
  // that renders them only sometimes would lose them for good.
  render: ({ heading, expanded }, { children }) =>
    html`
      <aside class="drawer" hidden="${!expanded}">
        <div class="drawer-bar">
          <h3>${heading}</h3>
          <button
            type="button"
            class="drawer-dismiss"
            on-click="hide"
            aria-label="Close"
          >
            ✕
          </button>
        </div>
        <div class="drawer-body">${children}</div>
      </aside>
    `,
  actions: {
    // Neither name is taken by `HTMLElement`, so both are real methods:
    // `document.querySelector("drawer-panel").reveal()`. `close` would not
    // be — it is a native event name, so it would run but never announce.
    reveal: () => ({ expanded: true }),
    hide: () => ({ expanded: false }),
  },
  effects: {
    // `element` is this component's own root, and it is the whole of what an
    // effect gets: its attributes are properties, so `element.expanded` reads
    // current state rather than the snapshot this effect closed over at
    // mount, and its actions are methods.
    escape: ({ element }) => {
      const onKeydown = (event: Event) => {
        const key = (event as KeyboardEvent).key;
        if (key === "Escape" && element.expanded) element.hide();
      };
      element.ownerDocument.addEventListener("keydown", onKeydown);
      return () =>
        element.ownerDocument.removeEventListener("keydown", onKeydown);
    },
  },
});

export const defineDrawerPanel = (): Promise<void> =>
  define(DRAWER_PANEL, drawerPanel);

declare global {
  interface HTMLElementTagNameMap {
    "drawer-panel": CustomElement<typeof drawerPanel>;
  }
}
