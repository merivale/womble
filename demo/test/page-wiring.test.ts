// The bundle's own wiring: what `client.ts` does after the components are
// defined. This is code outside every island reaching in through the element.

import { assertEquals } from "@std/assert";
import { afterEach, describe, it } from "@std/testing/bdd";
import { q } from "womble/testing";
import { defineComponents } from "../components/mod.ts";
import { reports } from "../components/report-store.ts";
import { wirePage } from "../page-wiring.ts";
import { homePage } from "../pages/home.ts";
import { labPage } from "../pages/lab.ts";
import { testPage, text } from "./_page.ts";

describe("the page's own buttons", () => {
  const page = testPage();

  afterEach(() => reports.dispatch("clear"));

  const bodyOf = (markup: string): string =>
    markup.match(/<body>(.*)<\/body>/s)?.[1] ?? "";

  // The page is a thunk, not a string: a call site is expanded against the
  // registry as it is evaluated, so a page rendered before `defineComponents`
  // has run carries its island tags unexpanded — markup the browser nests the
  // rest of the page inside, and nothing any of these components would render.
  const load = async (markup: () => string): Promise<Document> => {
    await defineComponents();
    const document = await page.loadMarkup(bodyOf(markup()));
    wirePage(document);
    return document;
  };

  it("opens the drawer by calling one of its actions as a method", async () => {
    const document = await load(() => homePage(new Date(2024, 0, 1, 9, 0, 0)));
    assertEquals(q(".drawer", document).hasAttribute("hidden"), true);

    q("#shortcuts", document).click();

    assertEquals(q(".drawer", document).hasAttribute("hidden"), false);
  });

  it("commits on the counter without announcing anything", async () => {
    const document = await load(() => homePage(new Date(2024, 0, 1, 9, 0, 0)));

    q("#round", document).click();

    assertEquals(text(document, ".counter-count"), "4");
    assertEquals(
      text(document, ".summary-note"),
      "Nothing has moved yet today.",
    );
  });

  it("reports an unusable attribute written from a script, and carries on", async () => {
    // Two on the way in — the wire lab's own deliberate mistakes, made by the
    // server — and then the one this button causes.
    page.expectReport("invalid-attribute");
    page.expectReport("missing-ancestor");
    page.expectReport("missing-ancestor");
    page.expectReport("invalid-attribute");

    const document = await load(() => labPage());

    q("#break", document).click();

    assertEquals(q("profile-badge", document).level, 1);
    assertEquals(text(document, ".badge-who small"), "platform · level 1");
  });
});
