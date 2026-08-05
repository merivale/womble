// Context: reading the nearest ancestor of a declared tag, dispatching one of
// its actions, and what happens when there is no such ancestor.

import { assertEquals, assertStringIncludes } from "@std/assert";
import { afterEach, describe, it } from "@std/testing/bdd";
import { html, storeSeeds } from "womble";
import { q, qa, resetStore } from "womble/testing";
import { board, type Task } from "../components/board-store.ts";
import { testPage, texts } from "./_page.ts";

describe("<task-item>", () => {
  const page = testPage();

  afterEach(() => {
    resetStore(board);
  });

  const tasks: readonly Task[] = [
    { id: 1, title: "Review pull request", done: false },
    { id: 2, title: "Deploy to staging", done: true },
  ];

  const loadBoard = (owner = { name: "Ada", avatar: "🦉" }) =>
    page.loadSeeded(
      [
        board.seed({
          tasks: tasks.map((task) => ({ ...task })),
          saved: true,
          flaky: false,
        }),
      ],
      () =>
        html`
          ${storeSeeds()}
          <task-board filter="all" owner="${owner}" />
        `,
    );

  it("reads state off an ancestor it was never handed", async () => {
    const document = await loadBoard({ name: "Grace", avatar: "🐝" });

    assertEquals(texts(document, ".task-owner"), ["🐝", "🐝"]);
  });

  it("dispatches one of that ancestor's actions rather than writing its state", async () => {
    const document = await loadBoard();

    qa(".task-check", document)[0].click();

    assertEquals(board.get("tasks")[0].done, true);
    assertEquals(qa(".task", document)[0].className, "task task-done");
  });

  it("re-renders when the ancestor commits, without owning any of it", async () => {
    const document = await loadBoard();

    q('[data-filter="done"]', document).click();

    assertEquals(texts(document, ".task-label"), ["Deploy to staging"]);
  });

  it("removes its own row through the same route", async () => {
    const document = await loadBoard();

    qa(".task-drop", document)[1].click();

    assertEquals(texts(document, ".task-label"), ["Review pull request"]);
    assertEquals(board.get("tasks").length, 1);
  });

  it("takes its own state from its own attributes, not from the ancestor", async () => {
    const document = await loadBoard();
    const [first] = qa("task-item", document);

    assertEquals(first.taskid, 1);
    assertEquals(first.label, "Review pull request");
    assertEquals(first.done, false);
  });

  it("reports a missing ancestor, and carries on regardless", async () => {
    // Once for the server's render, once for the browser's — the same failure
    // is reported wherever it happens.
    page.expectReport("missing-ancestor");
    page.expectReport("missing-ancestor");

    const document = await page.load(html`
      <task-item taskid="9" label="No board above me" />
    `);

    assertEquals(texts(document, ".task-label"), ["No board above me"]);
    assertStringIncludes(page.reports[0].message, "no ancestor <task-board>");

    // The dispatch has nowhere to go, and that is not an error either.
    q(".task-check", document).click();
    assertEquals(q("task-item", document).done, false);
  });
});
