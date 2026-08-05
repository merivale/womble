// Every component in the demo, defined in one call.
//
// Two things about this shape are deliberate, and worth copying:
//
//  - **Each module exports a `defineX()` rather than calling `define()` at
//    import time.** A self-registering module registers whenever it happens to
//    be imported, which is fine in a bundle and awkward everywhere else — a
//    test wants a fresh registration per page, and the server wants the
//    registry filled before it renders. A function makes that explicit.
//  - **Every `define()` is called first, and the batch awaited afterwards.**
//    Awaiting one at a time would yield to the microtask queue between them,
//    which is where `define()` parks the registration that upgrades and
//    hydrates matching elements — so an element could hydrate before the
//    component it renders had been defined.
//
// Ancestors are registered before their descendants. Nothing depends on
// definition order (the registry write is synchronous), but a context consumer
// that upgrades before its provider renders once for nothing.

import { defineDrawerPanel } from "./drawer-panel.ts";
import { defineFeedbackForm } from "./feedback-form.ts";
import { defineFilterPanel } from "./filter-panel.ts";
import { defineInfoCard } from "./info-card.ts";
import { defineLiveClock } from "./live-clock.ts";
import { defineProfileBadge } from "./profile-badge.ts";
import { defineReportConsole } from "./report-console.ts";
import { defineShiftSummary } from "./shift-summary.ts";
import { defineStarRating } from "./star-rating.ts";
import { defineStatCounter } from "./stat-counter.ts";
import { defineTaskBoard } from "./task-board.ts";
import { defineTaskItem } from "./task-item.ts";

export const defineComponents = async (): Promise<void> => {
  const registrations = [
    defineShiftSummary(),
    defineStatCounter(),
    defineFeedbackForm(),
    defineStarRating(),
    defineInfoCard(),
    defineDrawerPanel(),
    defineLiveClock(),
    defineTaskBoard(),
    defineTaskItem(),
    defineProfileBadge(),
    defineFilterPanel(),
    defineReportConsole(),
  ];
  await Promise.all(registrations);
};
