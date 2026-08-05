// The page's own buttons — ordinary markup with no island around them, which
// is the case `on-<event>` deliberately doesn't cover: there is no component
// root to delegate on and no `actions` map to resolve a name against.
//
// So they reach their islands the way any outside code does: through the
// element. A component's actions are methods on it, exactly as `<dialog>` has
// `showModal()` — and typed, because each component publishes itself into
// `HTMLElementTagNameMap`, which is what makes `querySelector` know them.
//
// Split out of `client.ts` so a test can run it against a page without also
// running the bundle's top-level `define()` calls.

export const wirePage = (root: Document = document): void => {
  // `?.` twice over: the button may not be on this page at all, and a method
  // only exists once the tag has been registered.
  root.getElementById("shortcuts")?.addEventListener("click", () => {
    root.querySelector("drawer-panel")?.reveal();
  });

  // The counter commits and re-renders, but announces nothing: a programmatic
  // change is silent, exactly as assigning `.value` never fires `input`. The
  // summary line above it stays where it was.
  root.getElementById("round")?.addEventListener("click", () => {
    root.querySelector("stat-counter")?.increment();
  });

  // An attribute is HTML's stringly-typed channel, so an unusable one resolves
  // to the field's default and is reported — the element stays interactive
  // either way. The report lands in the log sink `client.ts` installed, and so
  // on the page.
  root.getElementById("break")?.addEventListener("click", () => {
    root.querySelector("profile-badge")?.setAttribute("level", "lots");
  });
};
