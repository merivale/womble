// The failure channel itself: `setLogger` is the sink Womble reports through,
// and this is what a consumer wiring it into their own app looks like.

import { assertEquals, assertStringIncludes } from "@std/assert";
import { afterEach, describe, it } from "@std/testing/bdd";
import { html, setLogger } from "womble";
import { q, qa } from "womble/testing";
import { MAX_ENTRIES, reports } from "../components/report-store.ts";
import { testPage, text, texts } from "./_page.ts";

describe("<report-console>", () => {
  const page = testPage();

  afterEach(() => reports.dispatch("clear"));

  const console_ = html`
    <report-console heading="Reported" />
  `;

  const entry = (message: string) => ({
    level: "error" as const,
    component: "some-tag",
    kind: "invalid-attribute" as const,
    message,
  });

  it("says so when nothing has been reported", async () => {
    const document = await page.load(console_);

    assertEquals(text(document, ".empty"), "Womble has reported nothing.");
    assertEquals(q(".console-bar button", document).disabled, true);
  });

  it("re-renders when its store notifies, holding no state of its own", async () => {
    const document = await page.load(console_);

    reports.dispatch("record", { entry: entry("something went wrong") });

    assertEquals(texts(document, ".console-message"), ["something went wrong"]);
    assertEquals(text(document, ".console-kind"), "invalid-attribute");
  });

  it("keeps only the last few, so a loop can't fill the page", async () => {
    const document = await page.load(console_);

    for (let index = 0; index < MAX_ENTRIES + 5; index++) {
      reports.dispatch("record", { entry: entry(`report ${index}`) });
    }

    assertEquals(qa(".console-list li", document).length, MAX_ENTRIES);
    assertEquals(texts(document, ".console-message")[0], "report 5");
  });

  it("clears them from its own action", async () => {
    const document = await page.load(console_);
    reports.dispatch("record", { entry: entry("something went wrong") });

    q(".console-bar button", document).click();

    assertEquals(text(document, ".empty"), "Womble has reported nothing.");
  });

  it("shows a real failure, when the sink is wired up as the demo wires it", async () => {
    // This is `demo/client.ts`, in one line. It replaces the logger this test's
    // own harness installed, which is why nothing lands in `page.reports` and
    // the teardown assertion still passes.
    const restore = setLogger((reported) =>
      reports.dispatch("record", { entry: reported }),
    );
    try {
      const document = await page.loadMarkup(
        `<report-console heading="Reported"></report-console>` +
          `<profile-badge level="lots"></profile-badge>`,
      );

      assertStringIncludes(
        text(document, ".console-message"),
        'level: expected number, received "lots"',
      );
    } finally {
      restore();
    }
  });
});
