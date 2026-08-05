// The routes, end to end: what the server sends, and what happens when a
// browser loads exactly that.
//
// This is the test that catches what a component test can't — a page that
// forgot `storeSeeds()`, a component the bundle never defines, an island that
// hydrates into different markup than it was served.

import { assertEquals, assertStringIncludes } from "@std/assert";
import { afterEach, describe, it } from "@std/testing/bdd";
import { q, qa, resetStore } from "womble/testing";
import { board } from "../components/board-store.ts";
import { defineComponents } from "../components/mod.ts";
import { boardPage, INITIAL_TASKS } from "../pages/board.ts";
import { homePage } from "../pages/home.ts";
import { labPage } from "../pages/lab.ts";
import { testPage, texts } from "./_page.ts";

describe("the demo's pages", () => {
  const page = testPage();

  afterEach(() => {
    resetStore(board);
  });

  const nineAm = new Date(2024, 0, 1, 9, 0, 0);

  /**
   * `setupDom` takes body markup, and the seed script lives in the head — so a
   * whole-page test moves it in. Everything else about the page is unchanged.
   */
  const bodyOf = (markup: string): string => {
    const seeds = markup.match(
      /<script type="application\/json"[^>]*>.*?<\/script>/s,
    );
    const body = markup.match(/<body>(.*)<\/body>/s);
    return (seeds?.[0] ?? "") + (body?.[1] ?? "");
  };

  describe("on the server", () => {
    it("renders every island the overview page names", async () => {
      await defineComponents();
      const markup = homePage(nineAm);

      assertStringIncludes(markup, "<!DOCTYPE html>");
      for (const tag of [
        "shift-summary",
        "stat-counter",
        "live-clock",
        "feedback-form",
        "star-rating",
        "info-card",
        "drawer-panel",
      ]) {
        assertStringIncludes(markup, `<${tag} `);
      }
      // Expanded, not left as a bare tag for the browser to fill in.
      assertStringIncludes(markup, '<span class="counter-count">3</span>');
      assertStringIncludes(markup, "09:00:00");
    });

    it("is a pure function of its arguments", async () => {
      await defineComponents();

      assertEquals(homePage(nineAm), homePage(nineAm));
    });

    it("carries this request's tasks in the seed script", async () => {
      await defineComponents();
      const markup = boardPage([{ id: 7, title: "Only mine", done: false }]);

      assertStringIncludes(
        markup,
        '<script type="application/json" data-womble-stores>',
      );
      assertStringIncludes(
        markup,
        '{"board":{"tasks":[{"id":7,"title":"Only mine","done":false}]}}',
      );
      assertStringIncludes(markup, '<span class="task-label">Only mine</span>');
    });

    it("leaves the module's own store value alone between requests", async () => {
      await defineComponents();

      boardPage([{ id: 7, title: "Only mine", done: false }]);

      assertEquals(board.get("tasks"), []);
    });

    it("reports what the wire lab deliberately gets wrong", async () => {
      page.expectReport("invalid-attribute");
      page.expectReport("missing-ancestor");
      await defineComponents();

      const markup = labPage();

      assertStringIncludes(markup, "<filter-panel ");
      assertStringIncludes(markup, "<report-console ");
    });
  });

  describe("in a browser", () => {
    it("hydrates the whole overview page, reporting nothing", async () => {
      await defineComponents();
      const document = await page.loadMarkup(bodyOf(homePage(nineAm)));

      assertEquals(qa("stat-counter", document).length, 4);
      q('[aria-label="Increase Coffees"]', document).click();

      assertEquals(
        q(".summary-note", document).textContent,
        "Coffees is now 4.",
      );
    });

    it("hydrates the board page against the seed the server wrote", async () => {
      await defineComponents();
      const document = await page.loadMarkup(bodyOf(boardPage()));

      assertEquals(
        texts(document, ".task-list .task-label").slice(
          0,
          INITIAL_TASKS.length,
        ),
        INITIAL_TASKS.map((task) => task.title),
      );

      // The two boards on that page share one store.
      qa(".task-check", document)[0].click();
      assertEquals(board.get("tasks")[0].done, true);
      assertEquals(
        qa("task-board", document)[1].querySelectorAll(".task").length,
        2,
      );
    });

    it("puts a failure report on the wire lab page rather than throwing", async () => {
      // The badge's unusable attributes are reported once, by the server —
      // which then reflected the defaults it fell back to, leaving the browser
      // a tag with nothing wrong in it. The orphan row reports on both.
      page.expectReport("invalid-attribute");
      page.expectReport("missing-ancestor");
      page.expectReport("missing-ancestor");
      await defineComponents();
      const document = await page.loadMarkup(bodyOf(labPage()));

      // The console renders from the same store the log sink writes to; the
      // demo's own sink lives in client.ts, so here it starts empty.
      assertEquals(
        q(".console .empty", document).textContent,
        "Womble has reported nothing.",
      );
      assertEquals(qa("profile-badge", document).length, 6);
    });
  });
});
