// Call-site children: content the component didn't author, projected whole,
// on both substrates — and left alone by the parent's own re-renders.

import { assertEquals, assertStringIncludes } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html } from "womble";
import { q } from "womble/testing";
import { testPage, text } from "./_page.ts";

describe("<info-card>", () => {
  const page = testPage();

  const card = html`
    <info-card heading="Featured">
      <p>Written by the page.</p>
      <stat-counter label="Widgets" count="7" />
    </info-card>
  `;

  it("renders the call-site content inside its own markup on the server", async () => {
    const served = await page.serve(card);

    assertStringIncludes(served, '<div class="card-body">');
    assertStringIncludes(served, "<p>Written by the page.</p>");
    // The nested island is expanded too, so it arrives already rendered.
    assertStringIncludes(served, '<span class="counter-count">7</span>');
  });

  it("projects the same content after hydration", async () => {
    const document = await page.load(card);

    assertEquals(text(document, ".card-heading"), "Featured");
    assertEquals(text(document, ".card-body p"), "Written by the page.");
  });

  it("lets an island in that content hydrate and act on its own", async () => {
    const document = await page.load(card);

    q('[aria-label="Increase Widgets"]', document).click();

    assertEquals(text(document, ".counter-count"), "8");
  });

  it("leaves the projected content alone when the parent re-renders", async () => {
    const document = await page.load(card);
    q('[aria-label="Increase Widgets"]', document).click();

    q("info-card", document).heading = "Renamed";

    assertEquals(text(document, ".card-heading"), "Renamed");
    assertEquals(text(document, ".counter-count"), "8");
  });

  it("renders an empty body for a tag with no content at all", async () => {
    const document = await page.load(html`
      <info-card heading="Nothing here" />
    `);

    assertEquals(text(document, ".card-body"), "");
  });
});
