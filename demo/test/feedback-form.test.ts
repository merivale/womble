// An async action: what `args.pending` and `args.errors` show while a promise
// is in flight and after it settles. Plus the two halves of a controlled
// input, and a parent driving a child island.

import { assertEquals, assertStringIncludes } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html } from "womble";
import { q, qa, tick } from "womble/testing";
import { LATENCY_MS } from "../components/feedback-form.ts";
import { fakeTime, fire, testPage, text } from "./_page.ts";

describe("<feedback-form>", () => {
  const page = testPage();

  const form = html`
    <feedback-form />
  `;

  const submit = (document: Document) => fire(q("form", document), "submit");

  it("takes the score from the rating it is driving", async () => {
    const document = await page.load(form);

    qa(".star", document)[3].click();

    assertEquals(q("feedback-form", document).score, 4);
    assertEquals(text(document, ".feedback-echo"), "4 of 5");
  });

  it("re-asserts its own score on the child it drives", async () => {
    const document = await page.load(form);

    q("feedback-form", document).score = 2;

    assertEquals(q("star-rating", document).getAttribute("value"), "2");
    assertEquals(q("star-rating", document).value, 2);
  });

  it("writes what was typed into state, and back onto the property", async () => {
    const document = await page.load(form);
    const comment = q("textarea", document);

    comment.value = "the ratings are lovely";
    fire(comment, "input");

    assertEquals(
      q("feedback-form", document).comment,
      "the ratings are lovely",
    );
    assertEquals(comment.value, "the ratings are lovely");
    assertEquals(
      text(document, ".feedback-echo"),
      "No rating yet, with a comment",
    );
  });

  it("shows what a rejected action rejected with", async () => {
    const document = await page.load(form);

    submit(document);
    await tick();

    assertEquals(text(document, ".notice-bad"), "Pick a rating first.");
  });

  it("shows the action as pending until its promise settles", async () => {
    const document = await page.load(form);
    const clock = fakeTime();
    try {
      qa(".star", document)[4].click();
      submit(document);

      assertEquals(text(document, "button[type=submit]"), "Sending…");
      assertEquals(q("button[type=submit]", document).disabled, true);

      await clock.advance(LATENCY_MS);

      assertEquals(text(document, "button[type=submit]"), "Send feedback");
      assertEquals(
        text(document, ".notice-good"),
        "Thanks — that's been recorded.",
      );
    } finally {
      clock.restore();
    }
  });

  it("clears the previous failure when the same action is dispatched again", async () => {
    const document = await page.load(form);

    submit(document);
    await tick();
    assertStringIncludes(text(document, ".notice-bad"), "Pick a rating");

    qa(".star", document)[0].click();
    const clock = fakeTime();
    try {
      submit(document);
      assertEquals(document.querySelector(".notice-bad"), null);

      await clock.advance(LATENCY_MS);

      assertEquals(
        text(document, ".notice-good"),
        "Thanks — that's been recorded.",
      );
    } finally {
      clock.restore();
    }
  });
});
