// A component reading a store through `sources`: the seed that crosses from
// the server, the re-render a notification causes, an object field on the
// wire, and two kinds of async — the component's own and the store's.

import { assertEquals } from "@std/assert";
import { afterEach, describe, it } from "@std/testing/bdd";
import { html, storeSeeds } from "womble";
import { q, qa, resetStore } from "womble/testing";
import {
  board,
  SAVE_LATENCY_MS,
  type Task,
} from "../components/board-store.ts";
import { ADD_LATENCY_MS } from "../components/task-board.ts";
import { fakeTime, fire, testPage, text, texts } from "./_page.ts";

describe("<task-board>", () => {
  const page = testPage();

  afterEach(() => {
    resetStore(board);
  });

  const tasks: readonly Task[] = [
    { id: 1, title: "Review pull request", done: false },
    { id: 2, title: "Write release notes", done: false },
    { id: 3, title: "Deploy to staging", done: true },
  ];

  const owner = { name: "Ada", avatar: "🦉" };

  /** What a route does: seed the store for this request, and write the seed into the page. */
  const load = (
    markup = html`
    <task-board filter="all" owner="${owner}" />
  `,
  ) =>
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
          ${storeSeeds()}${markup}
        `,
    );

  const addTask = (document: Document, title: string) => {
    q('input[name="title"]', document).value = title;
    fire(q("form.board-add", document), "submit");
  };

  it("renders the store's tasks, seeded from the page", async () => {
    const document = await load();

    assertEquals(texts(document, ".task-label"), [
      "Review pull request",
      "Write release notes",
      "Deploy to staging",
    ]);
  });

  it("reads its owner out of a single JSON attribute", async () => {
    const document = await load();

    assertEquals(
      text(document, ".board-owner"),
      "🦉 Ada's board — 2 still open",
    );
    assertEquals(q("task-board", document).owner, owner);
  });

  it("filters on its own config state, and reflects it", async () => {
    const document = await load();

    q('[data-filter="active"]', document).click();

    assertEquals(texts(document, ".task-label"), [
      "Review pull request",
      "Write release notes",
    ]);
    assertEquals(q("task-board", document).getAttribute("filter"), "active");
  });

  it("says so when the filter leaves nothing to show", async () => {
    const document = await load(html`
      <task-board filter="done" owner="${owner}" />
    `);
    q(".task-drop", document).click();

    assertEquals(text(document, ".empty"), "Nothing here.");
  });

  it("shows the add as pending, then the task the store gained", async () => {
    const time = fakeTime();
    try {
      const document = await load();

      addTask(document, "Cut the release");
      assertEquals(text(document, 'button[type="submit"]'), "Adding…");

      await time.advance(ADD_LATENCY_MS);

      assertEquals(text(document, 'button[type="submit"]'), "Add");
      assertEquals(texts(document, ".task-label").at(-1), "Cut the release");
    } finally {
      time.restore();
    }
  });

  it("rejects a duplicate title into its own errors", async () => {
    const time = fakeTime();
    try {
      const document = await load();

      addTask(document, "Write release notes");
      await time.advance(ADD_LATENCY_MS);

      assertEquals(
        text(document, ".notice-bad"),
        '"Write release notes" is already on the board.',
      );
      assertEquals(texts(document, ".task-label").length, 3);
    } finally {
      time.restore();
    }
  });

  it("rejects an empty title without waiting for the round trip", async () => {
    const time = fakeTime();
    try {
      const document = await load();

      addTask(document, "   ");
      await time.advance(0);

      assertEquals(text(document, ".notice-bad"), "A task needs a title.");
    } finally {
      time.restore();
    }
  });

  it("tracks the store's own async action, not its own", async () => {
    const time = fakeTime();
    try {
      const document = await load();
      q(".task-check", document).click();
      assertEquals(text(document, ".board-sync button"), "Save board");

      q(".board-sync button", document).click();
      assertEquals(text(document, ".board-sync button"), "Saving…");

      await time.advance(SAVE_LATENCY_MS);

      assertEquals(text(document, ".board-sync button"), "Saved");
    } finally {
      time.restore();
    }
  });

  it("shows what the store's action rejected with", async () => {
    const time = fakeTime();
    try {
      const document = await load();
      const flaky = q('input[type="checkbox"]', document);
      flaky.checked = true;
      fire(flaky, "change");

      q(".board-sync button", document).click();
      await time.advance(SAVE_LATENCY_MS);

      assertEquals(
        text(document, ".notice-bad"),
        "The server didn't answer. Try again.",
      );
    } finally {
      time.restore();
    }
  });

  it("shares the store between two boards, but not their own state", async () => {
    const document = await load(html`
      <task-board filter="all" owner="${owner}" />
      <task-board filter="done" owner="${{ name: "Grace", avatar: "🐝" }}" />
    `);
    const [first, second] = qa("task-board", document);

    assertEquals(qa(".task-label", first).length, 3);
    assertEquals(qa(".task-label", second).length, 1);

    // One row's toggle reaches the store, and both boards hear about it.
    qa(".task-check", first)[0].click();

    assertEquals(qa(".task-label", second).length, 2);
    assertEquals(first.filter, "all");
    assertEquals(second.filter, "done");
  });
});
