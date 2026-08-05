// What a component's element promises: hydrated state, actions reachable from
// a click and from a method call, and the config/live split in the attributes.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html } from "womble";
import { q } from "womble/testing";
import { testPage, text } from "./_page.ts";

describe("<stat-counter>", () => {
  const page = testPage();

  const counter = html`
    <stat-counter label="Coffees" count="3" step="2" />
  `;

  it("hydrates the count the server rendered", async () => {
    const document = await page.load(counter);

    assertEquals(text(document, ".counter-count"), "3");
    assertEquals(text(document, ".counter-label"), "Coffees");
  });

  it("counts up and down by its step", async () => {
    const document = await page.load(counter);

    q('[aria-label="Increase Coffees"]', document).click();
    assertEquals(text(document, ".counter-count"), "5");

    q('[aria-label="Decrease Coffees"]', document).click();
    assertEquals(text(document, ".counter-count"), "3");
  });

  it("stops at zero rather than going negative", async () => {
    const document = await page.load(html`
      <stat-counter label="Incidents" count="1" />
    `);

    q('[aria-label="Decrease Incidents"]', document).click();
    q('[aria-label="Decrease Incidents"]', document).click();

    assertEquals(text(document, ".counter-count"), "0");
  });

  it("leaves the count attribute alone, because the field is live", async () => {
    const document = await page.load(counter);

    q('[aria-label="Increase Coffees"]', document).click();

    assertEquals(q("stat-counter", document).count, 5);
    assertEquals(q("stat-counter", document).getAttribute("count"), "3");
  });

  it("reflects the label, because that field is config", async () => {
    const document = await page.load(counter);
    const element = q("stat-counter", document);

    element.label = "Teas";

    assertEquals(element.getAttribute("label"), "Teas");
    assertEquals(text(document, ".counter-label"), "Teas");
  });

  it("re-renders when a state property is written", async () => {
    const document = await page.load(counter);

    q("stat-counter", document).count = 41;

    assertEquals(text(document, ".counter-count"), "41");
  });

  it("runs an action as a method on the element", async () => {
    const document = await page.load(counter);

    q("stat-counter", document).increment();

    assertEquals(text(document, ".counter-count"), "5");
  });

  it("takes an attribute change from outside", async () => {
    const document = await page.load(counter);

    q("stat-counter", document).setAttribute("step", "10");
    q('[aria-label="Increase Coffees"]', document).click();

    assertEquals(text(document, ".counter-count"), "13");
  });
});
