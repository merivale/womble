/** The demo's whole stylesheet, served at `/demo/styles.css`. */
export const STYLESHEET = `
:root {
  --bg: #fbfaf8;
  --panel: #ffffff;
  --ink: #16181d;
  --muted: #6b7280;
  --line: #e2e0dc;
  --accent: #2f5d50;
  --accent-ink: #ffffff;
  --bad: #b3261e;
  --good: #1b6b3a;
  --radius: 0.6rem;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #14161a;
    --panel: #1c1f25;
    --ink: #eceef2;
    --muted: #9aa2ae;
    --line: #2c313a;
    --accent: #7fc8ae;
    --accent-ink: #10241d;
    --bad: #ff938a;
    --good: #7fd6a2;
  }
}

* { box-sizing: border-box; }

body {
  margin: 0;
  background: var(--bg);
  color: var(--ink);
  font: 16px/1.6 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
}

a { color: inherit; }

.masthead {
  border-bottom: 1px solid var(--line);
  background: var(--panel);
}

.masthead-inner,
main,
.foot {
  max-width: 48rem;
  margin: 0 auto;
  padding: 1rem 1.25rem;
}

.masthead h1 { margin: 0; font-size: 1.35rem; letter-spacing: -0.01em; }
.masthead p { margin: 0.25rem 0 0.75rem; color: var(--muted); }

nav { display: flex; gap: 0.5rem; flex-wrap: wrap; }
nav a {
  text-decoration: none;
  border: 1px solid var(--line);
  border-radius: 999px;
  padding: 0.15rem 0.8rem;
  font-size: 0.9rem;
}
nav a[aria-current="page"] {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--accent-ink);
}

section { margin: 0 0 2.5rem; }
section > h2 { margin: 0 0 0.25rem; font-size: 1.1rem; }
.note { margin: 0 0 1rem; color: var(--muted); font-size: 0.9rem; }
.note code { font-size: 0.85em; }

code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  background: color-mix(in srgb, var(--ink) 8%, transparent);
  border-radius: 0.25rem;
  padding: 0.05em 0.3em;
}

button {
  font: inherit;
  cursor: pointer;
  border-radius: 0.4rem;
  border: 1px solid var(--line);
  background: var(--panel);
  color: inherit;
  padding: 0.3rem 0.7rem;
}
button:disabled { opacity: 0.55; cursor: default; }

input[type="text"], textarea, select {
  font: inherit;
  color: inherit;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 0.4rem;
  padding: 0.35rem 0.5rem;
}

.chip {
  border-radius: 999px;
  padding: 0.15rem 0.75rem;
  font-size: 0.9rem;
}
.chip-on { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }

.notice { margin: 0.5rem 0 0; font-size: 0.9rem; }
.notice-bad { color: var(--bad); }
.notice-good { color: var(--good); }
.empty { color: var(--muted); font-style: italic; margin: 0.5rem 0; }

/* stat-counter + shift-summary */
.summary-counters { display: flex; gap: 0.75rem; flex-wrap: wrap; }
.summary-note { color: var(--muted); font-size: 0.9rem; margin: 0.75rem 0 0; }
.counter {
  display: flex; align-items: center; gap: 0.6rem;
  border: 1px solid var(--line); border-radius: var(--radius);
  background: var(--panel); padding: 0.4rem 0.6rem;
}
.counter-step { width: 1.9rem; height: 1.9rem; border-radius: 999px; padding: 0; line-height: 1; }
.counter-readout { margin: 0; display: flex; flex-direction: column; align-items: center; line-height: 1.15; }
.counter-count { font-size: 1.25rem; font-weight: 650; font-variant-numeric: tabular-nums; }
.counter-label { font-size: 0.72rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }

/* live-clock */
.clock {
  border: 1px solid var(--line); border-radius: var(--radius);
  background: var(--panel); padding: 0.75rem 1rem;
}
.clock-time { margin: 0; font-size: 2rem; font-variant-numeric: tabular-nums; font-weight: 600; }
.clock-rate { display: block; margin: 0.5rem 0; font-size: 0.9rem; color: var(--muted); }
.clock-ticks { margin: 0; font-size: 0.85rem; color: var(--muted); }

/* star-rating + feedback-form */
.stars { display: inline-flex; }
.star { border: none; background: none; font-size: 1.35rem; color: #d4a017; padding: 0 0.05rem; }
.star:disabled { opacity: 1; }
.stars-readonly .star { cursor: default; }
.feedback { display: flex; flex-direction: column; gap: 0.6rem; align-items: flex-start; }
.feedback-comment { width: 100%; }
.feedback-actions { display: flex; align-items: center; gap: 0.75rem; }
.feedback-echo { color: var(--muted); font-size: 0.85rem; }

/* info-card */
.card {
  border: 1px solid var(--line); border-radius: var(--radius);
  background: var(--panel); padding: 0.75rem 1rem; margin-bottom: 1rem;
}
.card-heading { margin: 0 0 0.5rem; font-size: 1rem; }
.card-body > :first-child { margin-top: 0; }
.card-body > :last-child { margin-bottom: 0; }

/* drawer-panel */
.drawer {
  border: 1px solid var(--accent); border-radius: var(--radius);
  background: var(--panel); padding: 0.5rem 1rem 1rem;
}
.drawer[hidden] { display: none; }
.drawer-bar { display: flex; align-items: center; justify-content: space-between; }
.drawer-bar h3 { margin: 0.35rem 0; font-size: 1rem; }
.drawer-dismiss { border: none; background: none; color: var(--muted); }

/* task-board + task-item */
.board { border: 1px solid var(--line); border-radius: var(--radius); background: var(--panel); padding: 1rem; }
.board-owner { margin: 0 0 0.75rem; color: var(--muted); font-size: 0.9rem; }
.board-filters { display: flex; gap: 0.4rem; margin-bottom: 0.75rem; }
.task-list { display: flex; flex-direction: column; }
.task { display: flex; align-items: center; gap: 0.6rem; padding: 0.35rem 0; border-bottom: 1px solid var(--line); }
.task-check { width: 1.5rem; height: 1.5rem; padding: 0; flex: none; }
.task-label { flex: 1; }
.task-owner { opacity: 0.7; }
.task-done .task-label { text-decoration: line-through; color: var(--muted); }
.task-drop { border: none; background: none; color: var(--muted); padding: 0 0.25rem; }
.board-add { display: flex; gap: 0.5rem; margin-top: 0.75rem; }
.board-add input { flex: 1; }
.board-sync { display: flex; align-items: center; gap: 1rem; margin-top: 0.75rem; flex-wrap: wrap; }
.board-flaky { display: flex; align-items: center; gap: 0.4rem; font-size: 0.85rem; color: var(--muted); }

/* profile-badge */
.badge {
  display: flex; align-items: center; gap: 0.75rem;
  border: 1px solid var(--line); border-radius: var(--radius);
  background: var(--panel); padding: 0.6rem 0.9rem; margin-bottom: 0.6rem;
}
.badge-compact { padding: 0.3rem 0.6rem; }
.badge-avatar { font-size: 1.6rem; }
.badge-who { display: flex; flex-direction: column; flex: 1; line-height: 1.25; }
.badge-who small { color: var(--muted); }

/* filter-panel */
.panel {
  display: flex; flex-direction: column; gap: 1rem;
  border: 1px solid var(--line); border-radius: var(--radius);
  background: var(--panel); padding: 1rem;
}
.panel-compact { gap: 0.4rem; padding: 0.6rem; }
.field { display: flex; flex-direction: column; gap: 0.3rem; }
.field > span { font-size: 0.85rem; color: var(--muted); }
.field small { color: var(--muted); }
.field-inline { display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; }
.chips { display: flex; gap: 0.4rem; flex-wrap: wrap; }

/* report-console */
.console { border: 1px dashed var(--line); border-radius: var(--radius); padding: 0.75rem 1rem; }
.console-bar { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
.console-bar h3 { margin: 0.25rem 0; font-size: 1rem; }
.console-list { margin: 0.5rem 0 0; padding-left: 1.2rem; font-size: 0.85rem; }
.console-list li { margin-bottom: 0.4rem; }
.console-kind { color: var(--bad); }
.console-message { display: block; white-space: pre-wrap; color: var(--muted); }

.foot { color: var(--muted); font-size: 0.85rem; border-top: 1px solid var(--line); }
`;
