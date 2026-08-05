// Effects: setup once, a cleanup on disconnect, `dispatch` from a callback
// that outlives the setup, and `rerun` — the one way an effect is redone.
//
// The fake clock goes in *before* the page loads in every test that needs one:
// this component's interval is created by an effect at hydration, and fake
// timers only intercept what is scheduled after they are installed.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html } from "womble";
import { q } from "womble/testing";
import { fakeTime, fire, testPage, text } from "./_page.ts";

describe("<live-clock>", () => {
  const page = testPage();

  const clock = html`
    <live-clock now="08:59:59" rate="1000" />
  `;

  const nineAm = new Date(2024, 0, 1, 9, 0, 0);
  const ticksLine = (document: Document) => text(document, ".clock-ticks");

  it("shows the time the server rendered until the first tick", async () => {
    const document = await page.load(clock);

    assertEquals(text(document, ".clock-time"), "08:59:59");
    assertEquals(ticksLine(document), "0 ticks since this island hydrated");
  });

  it("ticks once per rate, from inside the effect", async () => {
    const time = fakeTime(nineAm);
    try {
      const document = await page.load(clock);

      await time.advance(1000);

      assertEquals(text(document, ".clock-time"), "09:00:01");
      assertEquals(ticksLine(document), "1 tick since this island hydrated");

      await time.advance(2000);

      assertEquals(text(document, ".clock-time"), "09:00:03");
      assertEquals(ticksLine(document), "3 ticks since this island hydrated");
    } finally {
      time.restore();
    }
  });

  it("keeps the ticks off the attributes, because both fields are live", async () => {
    const time = fakeTime(nineAm);
    try {
      const document = await page.load(clock);

      await time.advance(1000);

      assertEquals(q("live-clock", document).getAttribute("now"), "08:59:59");
      assertEquals(q("live-clock", document).getAttribute("ticks"), "0");
    } finally {
      time.restore();
    }
  });

  it("rebuilds the interval at the new rate when an action asks for a rerun", async () => {
    const time = fakeTime(nineAm);
    try {
      const document = await page.load(clock);
      const select = q("select", document);

      select.value = "5000";
      fire(select, "change");

      // The one-second interval is gone: nothing happens on its schedule.
      await time.advance(4999);
      assertEquals(ticksLine(document), "0 ticks since this island hydrated");

      await time.advance(1);
      assertEquals(ticksLine(document), "1 tick since this island hydrated");
    } finally {
      time.restore();
    }
  });

  it("reflects the rate, which is config, and keeps the select in step", async () => {
    const document = await page.load(clock);
    const select = q("select", document);

    select.value = "2000";
    fire(select, "change");

    assertEquals(q("live-clock", document).getAttribute("rate"), "2000");
    assertEquals(q('option[value="2000"]', document).selected, true);
  });

  it("stops ticking once the element leaves the page", async () => {
    const time = fakeTime(nineAm);
    try {
      const document = await page.load(clock);
      const element = q("live-clock", document);

      await time.advance(1000);
      element.remove();
      await time.advance(5000);

      assertEquals(element.ticks, 1);
    } finally {
      time.restore();
    }
  });
});
