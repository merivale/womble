// What a committed action announces, and what it doesn't. A parent hears a
// child island through `on-<action>` on the child's own tag; a programmatic
// change stays silent, exactly as assigning `.value` never fires `input`.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html } from "womble";
import { q, qa } from "womble/testing";
import { testPage, text } from "./_page.ts";

describe("<shift-summary>", () => {
  const page = testPage();

  const summary = html`
    <shift-summary />
  `;

  it("says nothing until a child does", async () => {
    const document = await page.load(summary);

    assertEquals(
      text(document, ".summary-note"),
      "Nothing has moved yet today.",
    );
  });

  it("hears a child island commit, and reads its state off the element", async () => {
    const document = await page.load(summary);

    q('[aria-label="Increase Deploys"]', document).click();

    assertEquals(text(document, ".summary-note"), "Deploys is now 2.");
  });

  it("hears whichever child announced, not the first one", async () => {
    const document = await page.load(summary);

    q('[aria-label="Increase Coffees"]', document).click();
    q('[aria-label="Decrease Incidents"]', document).click();

    assertEquals(text(document, ".summary-note"), "Incidents is now 0.");
  });

  it("stays quiet for a programmatic change, which is not an announcement", async () => {
    const document = await page.load(summary);

    q("stat-counter", document).increment();

    assertEquals(text(document, ".counter-count"), "4");
    assertEquals(
      text(document, ".summary-note"),
      "Nothing has moved yet today.",
    );
  });

  it("leaves each child's own state to the child", async () => {
    const document = await page.load(summary);

    q('[aria-label="Increase Coffees"]', document).click();

    assertEquals(
      qa("stat-counter", document).map((counter) => counter.count),
      [4, 1, 0],
    );
  });
});
