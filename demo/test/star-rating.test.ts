// A live field, a boolean config field, and an action that declines to commit
// but announces anyway.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html } from "womble";
import { q, qa } from "womble/testing";
import { testPage, texts } from "./_page.ts";

describe("<star-rating>", () => {
  const page = testPage();

  it("renders one star per point of max, filled up to the value", async () => {
    const document = await page.load(html`
      <star-rating value="2" max="4" />
    `);

    assertEquals(texts(document, ".star"), ["★", "★", "☆", "☆"]);
  });

  it("takes the rating from the star that was clicked", async () => {
    const document = await page.load(html`
      <star-rating value="0" />
    `);

    qa(".star", document)[3].click();

    assertEquals(q("star-rating", document).value, 4);
    assertEquals(texts(document, ".star"), ["★", "★", "★", "★", "☆"]);
  });

  it("keeps the attribute the page wrote, because value is live", async () => {
    const document = await page.load(html`
      <star-rating value="1" />
    `);

    qa(".star", document)[4].click();

    assertEquals(q("star-rating", document).getAttribute("value"), "1");
  });

  it("drops the readonly attribute when the hole is falsy", async () => {
    const served = await page.serve(html`
      <star-rating value="3" readonly="${false}" />
    `);

    assertEquals(served.includes("readonly"), false);
  });

  it("announces every commit, including one that changed nothing", async () => {
    const document = await page.load(html`
      <star-rating value="0" />
    `);
    const heard: string[] = [];
    q("star-rating", document).addEventListener("rate", () =>
      heard.push("rate"),
    );

    qa(".star", document)[2].click();
    qa(".star", document)[2].click();

    assertEquals(q("star-rating", document).value, 3);
    assertEquals(heard, ["rate", "rate"]);
  });

  it("declines to commit when readonly, however the action is reached", async () => {
    const document = await page.load(html`
      <star-rating value="3" readonly />
    `);
    const rating = q("star-rating", document);

    qa(".star", document)[0].click(); // the button is disabled — no event at all
    rating.rate(); // the action itself, called as a method

    assertEquals(rating.value, 3);
  });

  it("responds to a config attribute changing under it", async () => {
    const document = await page.load(html`
      <star-rating value="2" max="3" />
    `);

    q("star-rating", document).setAttribute("max", "6");

    assertEquals(texts(document, ".star").length, 6);
  });
});
