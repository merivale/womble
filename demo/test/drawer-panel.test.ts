// Commanding a component from outside the tree, and an effect that registers a
// listener elsewhere — including the cleanup, which is the half most easily
// left untested.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html } from "womble";
import { q } from "womble/testing";
import { testPage } from "./_page.ts";

describe("<drawer-panel>", () => {
  const page = testPage();

  const drawer = html`
    <drawer-panel heading="Shortcuts">
      <p>Nothing to see.</p>
    </drawer-panel>
  `;

  const pressEscape = (document: Document) =>
    document.dispatchEvent(
      new (
        document.defaultView as unknown as {
          KeyboardEvent: typeof KeyboardEvent;
        }
      ).KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );

  it("starts hidden, because a config boolean defaults to false", async () => {
    const document = await page.load(drawer);

    assertEquals(q(".drawer", document).hasAttribute("hidden"), true);
    assertEquals(q("drawer-panel", document).expanded, false);
  });

  it("opens when an action is called as a method, the way a script would", async () => {
    const document = await page.load(drawer);

    q("drawer-panel", document).reveal();

    assertEquals(q(".drawer", document).hasAttribute("hidden"), false);
    assertEquals(q(".drawer-body p", document).textContent, "Nothing to see.");
  });

  it("reflects the open state back to its attribute", async () => {
    const document = await page.load(drawer);

    q("drawer-panel", document).reveal();

    assertEquals(q("drawer-panel", document).getAttribute("expanded"), "");
  });

  it("closes from its own button", async () => {
    const document = await page.load(drawer);
    q("drawer-panel", document).reveal();

    q(".drawer-dismiss", document).click();

    assertEquals(q("drawer-panel", document).expanded, false);
  });

  it("closes on Escape, which is an effect listening on the document", async () => {
    const document = await page.load(drawer);
    q("drawer-panel", document).reveal();

    pressEscape(document);

    assertEquals(q("drawer-panel", document).expanded, false);
  });

  it("ignores Escape while closed, because the effect reads current state", async () => {
    const document = await page.load(drawer);

    pressEscape(document);

    assertEquals(q("drawer-panel", document).expanded, false);
  });

  it("removes that listener when the element leaves the page", async () => {
    const document = await page.load(drawer);
    const panel = q("drawer-panel", document);
    panel.reveal();

    panel.remove();
    pressEscape(document);

    // Still open: the cleanup ran, so nothing was listening to close it.
    assertEquals(panel.expanded, true);
  });
});
