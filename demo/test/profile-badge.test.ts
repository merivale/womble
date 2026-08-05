// The wire format, and what happens at the edge of it: a missing attribute, an
// unusable one, a boolean one, and a wrong-typed property assignment — which is
// the one channel that stays strict.

import { assertEquals, assertStringIncludes } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html } from "womble";
import { q } from "womble/testing";
import { testPage, text } from "./_page.ts";

describe("<profile-badge>", () => {
  const page = testPage();

  const ada = { name: "Ada", role: "platform", avatar: "🦉" };

  it("carries an object field through one JSON attribute", async () => {
    const document = await page.load(html`
      <profile-badge person="${ada}" level="3" />
    `);

    assertEquals(q("profile-badge", document).person, ada);
    assertEquals(text(document, ".badge-who strong"), "Ada");
    assertEquals(text(document, ".badge-who small"), "platform · level 3");
  });

  it("falls back to the schema's own values when nothing was written", async () => {
    const document = await page.load(html`
      <profile-badge />
    `);

    assertEquals(text(document, ".badge-avatar"), "👤");
    assertEquals(text(document, ".badge-who small"), "unassigned · level 1");
  });

  it("falls back and reports when an attribute can't be parsed", async () => {
    page.expectReport("invalid-attribute");

    const document = await page.loadMarkup(
      `<profile-badge person="not actually json"></profile-badge>`,
    );

    assertEquals(text(document, ".badge-who strong"), "Nobody");
    assertStringIncludes(page.reports[0].message, "person: expected object");
  });

  it("falls back and reports when a number attribute isn't one", async () => {
    page.expectReport("invalid-attribute");

    const document = await page.loadMarkup(
      `<profile-badge level="lots"></profile-badge>`,
    );

    assertEquals(q("profile-badge", document).level, 1);
    assertStringIncludes(
      page.reports[0].message,
      'level: expected number, received "lots"',
    );
  });

  it("falls back whole when an object attribute is missing a key", async () => {
    page.expectReport("invalid-attribute");

    const document = await page.loadMarkup(
      `<profile-badge person='{"name":"Ada"}'></profile-badge>`,
    );

    // Not "Ada" with the other two keys defaulted: an attribute is one value,
    // and half of one is not a better answer than the default.
    assertEquals(q("profile-badge", document).person, {
      name: "Nobody",
      role: "unassigned",
      avatar: "👤",
    });
  });

  it("treats a boolean field as a boolean attribute, text and all", async () => {
    const document = await page.loadMarkup(
      `<profile-badge compact></profile-badge>` +
        `<profile-badge compact="false"></profile-badge>` +
        `<profile-badge></profile-badge>`,
    );
    const [present, saysFalse, absent] = [
      ...document.querySelectorAll("profile-badge"),
      // deno-lint-ignore no-explicit-any
    ] as any[];

    assertEquals(present.compact, true);
    assertEquals(saysFalse.compact, true);
    assertEquals(absent.compact, false);
  });

  it("reflects a config field back to its attribute on every commit", async () => {
    const document = await page.load(html`
      <profile-badge person="${ada}" level="3" />
    `);

    q(".chip", document).click();

    assertEquals(q("profile-badge", document).getAttribute("level"), "4");
    assertEquals(text(document, ".badge-who small"), "platform · level 4");
  });

  it("rejects a wrong-typed property assignment, and keeps the value it had", async () => {
    page.expectReport("invalid-attribute");

    const document = await page.load(html`
      <profile-badge person="${ada}" level="3" />
    `);
    const badge = q("profile-badge", document);

    badge.level = "three";

    assertEquals(badge.level, 3);
    assertEquals(text(document, ".badge-who small"), "platform · level 3");
  });
});
