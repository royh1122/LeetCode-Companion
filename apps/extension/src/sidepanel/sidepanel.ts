/**
 * Side panel: the quick in-LeetCode workflow (timer, captured verdicts, notes,
 * confidence, finish). Works offline — actions queue and sync later — and is
 * explicit about sync state. Never claims "Synced" unless the queue is empty
 * and the last server contact succeeded.
 */
import { addDays, formatClock } from "@lcc/shared/dates";
import { OUTCOMES, OUTCOME_LABELS, type Outcome } from "@lcc/shared/enums";
import { displayActiveMs } from "../lib/activity";
import type { Controller, LastCode } from "../lib/controller";
import { send } from "../lib/messages";
import { reviewText } from "../lib/review-text";

type PanelState = Awaited<ReturnType<Controller["panelState"]>>;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const main = $("main");
const section = $("session");
let state: PanelState | null = null;
let activeTabId: number | null = null;
let outcome: Outcome | null = null;
let notesTimer: ReturnType<typeof setTimeout> | null = null;
let renderedSessionId: string | null = null;
/** The last "both versions kept" notice shown, so it shows once. */
let shownConflictAt: number | null = null;
let panelInputSentAt = 0;
/** Text fields the panel edits, by session field → input element id. */
const TEXT_FIELDS = { notes: "s-notes", timeComplexity: "s-tc", spaceComplexity: "s-sc" } as const;
type TextField = keyof typeof TEXT_FIELDS;
const fieldEl = (f: TextField) => $<HTMLInputElement | HTMLTextAreaElement>(TEXT_FIELDS[f]);
/** Local edits not yet handed to the background — never overwrite them on re-render. */
const dirty = new Set<TextField>();

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string | null)[]) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v as EventListener);
    else if (k === "className") e.className = String(v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, String(v));
  }
  for (const c of children) if (c != null) e.append(c);
  return e;
}

// `sidepanel.html?tab=<id>` pins the panel to one tab (used when opened as a page, e.g. in automated tests).
const pinnedTab = Number(new URLSearchParams(location.search).get("tab")) || null;

async function currentTab() {
  if (pinnedTab != null) return chrome.tabs.get(pinnedTab).catch(() => null);
  // The panel's own window, not whichever window was focused last: with two windows, the panel
  // must never show (or finish) the other window's session.
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab ?? null;
}

async function refresh() {
  const tab = await currentTab();
  activeTabId = tab?.id ?? null;
  try {
    state = await send<PanelState>({ type: "panel:get", tabId: activeTabId });
  } catch {
    state = null;
  }
  render(tab?.url ?? "");
}

function verdictChip(v: string, kind: string) {
  if (kind === "run") return h("span", { className: "chip neutral" }, `Run · ${v === "Pending" ? "…" : v}`);
  if (v === "Accepted") return h("span", { className: "chip good" }, "Accepted");
  if (v === "Pending") return h("span", { className: "chip neutral" }, "Judging…");
  if (v === "Unknown") return h("span", { className: "chip neutral" }, "Unknown");
  return h("span", { className: "chip bad" }, v);
}

function renderSync() {
  const el = $("sync");
  el.replaceChildren();
  if (!state) {
    el.append(h("span", { className: "dot", style: "background:var(--bad)" }), "Extension error");
    return;
  }
  const { conn, queueLength, paired, failed, retryable } = state;
  let color = "var(--good)";
  let text = "Synced";
  if (!paired) {
    color = "var(--warn)";
    text = "Not paired — open the extension options";
  } else if (conn.status === "unauthorized") {
    color = "var(--bad)";
    text = "Not recognised by the dashboard — pair again in options";
  } else if (conn.status === "offline") {
    color = "var(--warn)";
    text = queueLength ? `Dashboard unreachable — ${queueLength} change(s) queued` : "Dashboard unreachable";
  } else if (queueLength) {
    color = "var(--warn)";
    text = `Pending sync (${queueLength})`;
  } else if (conn.status === "unknown") {
    color = "var(--subtle)";
    text = "Not connected yet";
  }
  el.append(h("span", { className: "dot", style: `background:${color}` }), text);
  const qw = state.queueWarning;
  if (qw) {
    const parts = [qw.codeDropped ? `code of ${qw.codeDropped} submission(s) not kept` : "", qw.dropped ? `${qw.dropped} change(s) lost` : ""].filter(Boolean);
    el.append(h("span", { className: "chip bad", title: "The extension's storage for unsent changes is full. Start the dashboard so they can sync." }, `Storage full: ${parts.join(", ")}`));
  }
  if (failed.length) el.append(h("span", { className: "chip bad", title: failed.map((f) => `${f.event.type}: ${f.error}`).join("\n") }, retryable ? `${retryable} not sent` : `${failed.length} rejected`));
  // Set-aside changes still hold their data (code, notes): they can be sent again once the dashboard is fixed.
  if (retryable) el.append(h("button", { title: "Send the changes the dashboard could not take again", onclick: async () => (await send({ type: "sync:retry" }), refresh()) }, "Retry"));
  if (!paired || conn.status === "unauthorized") el.append(h("button", { onclick: () => chrome.runtime.openOptionsPage() }, "Options"));
  else el.append(h("button", { onclick: async () => (await send({ type: "sync:now" }), refresh()) }, "Sync now"));
}

function render(url: string) {
  renderSync();
  main.replaceChildren();
  const tab = state?.tab;
  const s = state?.session;
  if (!tab?.slug) {
    section.hidden = true;
    renderedSessionId = null;
    const sp = state?.studyPlan;
    if (sp && onStudyPlanPage(url, sp.slug)) {
      main.append(studyPlanCard(sp));
      return;
    }
    main.append(
      h(
        "div",
        { className: "empty" },
        /leetcode\.com/.test(url) ? "Open a problem page (leetcode.com/problems/…) to track it." : "Open a LeetCode problem to start tracking. Your dashboard's Start Practice button opens it for you.",
      ),
    );
    if (state?.recentlyFinished) main.append(finishedCard(state.recentlyFinished));
    return;
  }
  if (tab.mode !== "bound" || !s) {
    section.hidden = true;
    renderedSessionId = null;
    if (state?.recentlyFinished) main.append(finishedCard(state.recentlyFinished));
    const p = tab.context?.problem;
    const name = p?.title ?? tab.title ?? tab.slug;
    const card = h(
      "div",
      { className: "card" },
      h("div", { className: "ptitle" }, `${p?.frontendId ? `#${p.frontendId} ` : ""}${name}`),
      h("div", { className: "muted small" }, p ? (p.sessionCount ? `${p.sessionCount} previous session(s) · ${p.mastery.replace("_", " ")}${p.nextReviewDate ? ` · review due ${p.nextReviewDate}` : ""}` : "Not practiced yet") : tab.context === null ? "Dashboard unreachable — a new session will be queued and synced later." : ""),
    );
    const btns = h("div", { className: "btns" });
    if (tab.resumable) {
      btns.append(h("button", { className: "primary", onclick: async () => (await send({ type: "resume", tabId: activeTabId!, sessionId: tab.resumable!.id }), refresh()) }, "Resume session"));
    } else {
      btns.append(h("button", { className: "primary", onclick: async () => (await send({ type: "start", tabId: activeTabId! }), refresh()) }, state?.recentlyFinished ? "Practice again" : "Start session"));
    }
    btns.append(h("button", { onclick: () => send({ type: "open-dashboard", path: `/problems/${tab.slug}` }) }, "History"));
    card.append(btns);
    // After finishing, the tab is quiet on purpose; "Ignored" only describes an explicit Ignore click.
    if (tab.mode === "ignored" && !state?.recentlyFinished) card.append(h("div", { className: "muted small" }, "Ignored for this visit."));
    main.append(card);
    return;
  }

  // Bound to a session
  section.hidden = false;
  const fresh = renderedSessionId !== s.id;
  // Switching to another session with an edit still waiting: hand it over before the fields are replaced.
  if (fresh && renderedSessionId && dirty.size) void saveNotesNow().catch(() => undefined);
  renderedSessionId = s.id;
  $("s-title").textContent = `${s.problem.frontendId ? `#${s.problem.frontendId} ` : ""}${s.problem.title ?? s.problem.slug}`;
  $("s-meta").textContent = `${s.isReview ? "Review" : "First attempt"} · started ${new Date(s.startedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}${s.status === "paused" ? " · paused" : ""}`;
  const pauseBtn = $<HTMLButtonElement>("s-pause");
  pauseBtn.textContent = s.status === "paused" ? "Resume" : "Pause";
  pauseBtn.onclick = async () => (await send({ type: s.status === "paused" ? "unpause" : "pause", sessionId: s.id }), refresh());

  const cap = $("s-capture");
  cap.replaceChildren(
    tab.captureReady
      ? h("span", { className: "chip good" }, "Submission capture active")
      : h("span", { className: "chip warn", title: "Reload the LeetCode tab. If it persists, log submissions manually in the dashboard." }, "Capture unavailable on this page — reload the tab, or log manually in the dashboard"),
  );
  const subs = $("s-subs");
  subs.replaceChildren(
    ...(s.submissions.length
      ? s.submissions.map((x, i) =>
          h("li", {}, h("span", { className: "muted" }, String(i + 1)), verdictChip(String(x.verdict), x.kind), h("span", { className: "muted small" }, `${x.lang ?? ""} · ${new Date(x.submittedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`)),
        )
      : [h("li", { className: "muted small" }, "None yet — Submit on LeetCode and it appears here.")]),
  );
  if (fresh) dirty.clear();
  // The dashboard had newer text than an edit sent from here and kept both: show what it stored,
  // even in the field being typed in (only fields with nothing unsent are replaced).
  const conflict = !fresh && s.conflictAt != null && s.conflictAt !== shownConflictAt;
  if (fresh || conflict) shownConflictAt = s.conflictAt ?? null;
  for (const f of Object.keys(TEXT_FIELDS) as TextField[]) {
    const el = fieldEl(f);
    if (fresh || (!dirty.has(f) && (document.activeElement !== el || conflict))) el.value = s[f] ?? "";
  }
  if (conflict) $("s-notes-status").textContent = "· also changed in the dashboard meanwhile: both versions kept";
  if (fresh) {
    outcome = null;
    ($<HTMLInputElement>("s-hints")).checked = false;
  }
  renderOutcomes();
  $("s-history").onclick = () => send({ type: "open-dashboard", path: `/problems/${s.problem.slug}` });
  tick();
}

function onStudyPlanPage(url: string, slug: string) {
  try {
    const u = new URL(url);
    return u.hostname === "leetcode.com" && u.pathname.split("/")[1] === "studyplan" && u.pathname.split("/")[2] === slug;
  } catch {
    return false;
  }
}

function studyPlanCard(sp: NonNullable<PanelState["studyPlan"]>) {
  const card = h(
    "div",
    { className: "card" },
    h("div", { className: "ptitle" }, sp.name),
    h("div", { className: "muted small" }, `${sp.count} questions on this study plan. Import them into your dashboard as a list; your history is not touched.`),
  );
  const btn = h("button", { className: "primary" }, sp.status === "imported" ? "Import again" : "Import into dashboard") as HTMLButtonElement;
  btn.onclick = async () => {
    btn.disabled = true;
    btn.textContent = "Importing…";
    await send({ type: "list:import", tabId: activeTabId! }).catch(() => null);
    void refresh();
  };
  card.append(h("div", { className: "btns" }, btn));
  if (sp.message) card.append(h("div", { className: "small", style: `color:var(${sp.status === "error" ? "--bad" : "--muted"})` }, sp.message));
  return card;
}

function renderOutcomes() {
  const { recommendations: recs, timeZone } = state?.session ?? {};
  const box = $("s-outcomes");
  const checked = outcome ? OUTCOMES.indexOf(outcome) : 0;
  box.replaceChildren(
    ...OUTCOMES.map((o, i) =>
      h(
        "button",
        // Roving tab stop: Tab reaches the group once; arrow keys move within it (see below).
        { type: "button", role: "radio", "aria-checked": outcome === o ? "true" : "false", tabindex: i === checked ? "0" : "-1", onclick: () => ((outcome = o), renderOutcomes()) },
        `${OUTCOME_LABELS[o].label}`,
        h("span", { className: "d" }, OUTCOME_LABELS[o].description),
      ),
    ),
  );
  const now = new Date();
  let today: string;
  try {
    today = now.toLocaleDateString("en-CA", { timeZone });
  } catch {
    today = now.toLocaleDateString("en-CA");
  }
  const sel = $<HTMLSelectElement>("s-review");
  const prev = sel.value;
  const rec = outcome && recs ? recs[outcome] : null;
  const opts: [string, string][] = [["", rec ? `Recommended: ${rec}` : outcome ? "Recommended by the dashboard" : "Pick an outcome first"]];
  for (const [l, n] of [["Tomorrow", 1], ["In 3 days", 3], ["In 1 week", 7], ["In 3 weeks", 21]] as const) opts.push([addDays(today, n), `${l} (${addDays(today, n)})`]);
  sel.replaceChildren(...opts.map(([v, l]) => h("option", { value: v }, l)));
  sel.value = opts.some(([v]) => v === prev) ? prev : "";
  $<HTMLButtonElement>("s-finish").disabled = !outcome;
}

function finishedCard(s: NonNullable<PanelState["recentlyFinished"]>) {
  return h(
    "div",
    { className: "card" },
    h("div", { className: "ptitle" }, `${s.status === "completed" ? "Finished" : "Abandoned"}: ${s.problem.title ?? s.problem.slug}`),
    h("div", { className: "muted small" }, s.outcome ? `Outcome: ${OUTCOME_LABELS[s.outcome as Outcome]?.label ?? s.outcome} · ${s.submissions.filter((x) => x.kind === "submit").length} submission(s)` : ""),
    h("div", { className: "btns" }, h("button", { onclick: () => send({ type: "open-dashboard", path: "/" }) }, "Next question ↗")),
  );
}

function tick() {
  const s = state?.session;
  if (!s || section.hidden) return;
  const now = Date.now();
  const activeMs = s.status === "in_progress" ? displayActiveMs(s.activity, now) : s.activity.activeMs;
  $("s-active").textContent = `≈${formatClock(activeMs)}`;
  $("s-elapsed").textContent = formatClock(now - s.startedAt);
}

function pendingText(): Partial<Record<TextField, string>> {
  return Object.fromEntries([...dirty].map((f) => [f, fieldEl(f).value]));
}

/** Hand the edited fields to the background now (the pause after typing elapsed, or the panel is closing). */
async function saveNotesNow() {
  if (notesTimer) clearTimeout(notesTimer);
  notesTimer = null;
  const id = renderedSessionId;
  if (!id || !dirty.size) return;
  // Send only the fields edited here, so an untouched field never blanks what the dashboard has.
  const sent = pendingText();
  await send({ type: "notes", sessionId: id, ...sent });
  for (const [k, v] of Object.entries(sent)) if (fieldEl(k as TextField).value === v) dirty.delete(k as TextField);
  $("s-notes-status").textContent = "· saved locally";
}

for (const f of Object.keys(TEXT_FIELDS) as TextField[]) {
  fieldEl(f).addEventListener("input", () => {
    if (!state?.session) return;
    // Time spent typing here counts as active (the LeetCode page sees no input meanwhile).
    if (activeTabId != null && Date.now() - panelInputSentAt > 10_000) {
      panelInputSentAt = Date.now();
      void send({ type: "panel:input", tabId: activeTabId }).catch(() => undefined);
    }
    $("s-notes-status").textContent = "· unsaved";
    dirty.add(f);
    if (notesTimer) clearTimeout(notesTimer);
    notesTimer = setTimeout(() => void saveNotesNow(), 700);
  });
}
// Closing the panel right after typing must not lose the last edit.
window.addEventListener("pagehide", () => void saveNotesNow().catch(() => undefined));

$("s-finish").addEventListener("click", async () => {
  const s = state?.session;
  if (!s || !outcome) return;
  const btn = $<HTMLButtonElement>("s-finish");
  btn.disabled = true;
  if (notesTimer) clearTimeout(notesTimer);
  notesTimer = null;
  // Autosaved edits are already queued ahead of Finish. Only carry text still waiting to be saved.
  const text = pendingText();
  dirty.clear();
  const review = ($<HTMLSelectElement>("s-review")).value || null;
  await send({ type: "finish", sessionId: s.id, reflection: { outcome, hintsUsed: ($<HTMLInputElement>("s-hints")).checked || outcome === "hints", ...text, nextReviewDate: review } });
  outcome = null;
  await refresh();
});

/** Copy text and show the result on the button for a moment. */
async function copyWithFeedback(btn: HTMLButtonElement, text: () => Promise<string>, note = "") {
  const label = btn.dataset.label ?? btn.textContent ?? "";
  btn.dataset.label = label;
  let shown: string;
  try {
    const t = await text();
    if (t.trim()) {
      await navigator.clipboard.writeText(t);
      shown = `Copied ✓${note}`;
    } else shown = "Nothing to copy";
  } catch {
    shown = "Copy failed";
  }
  btn.textContent = shown;
  setTimeout(() => {
    if (btn.textContent === shown) btn.textContent = label;
  }, 1500);
}

$("s-copy-notes").addEventListener("click", () => void copyWithFeedback($<HTMLButtonElement>("s-copy-notes"), async () => fieldEl("notes").value));

$("s-copy-review").addEventListener("click", async () => {
  const s = state?.session;
  if (!s) return;
  const last = await send<LastCode | null>({ type: "panel:code", sessionId: s.id }).catch(() => null);
  // Code of a submission since deleted in the dashboard is not offered.
  const sub = last ? s.submissions.find((x) => x.platformId === last.platformId) : undefined;
  const code = last && (sub || !last.platformId) ? { ...last, verdict: sub ? String(sub.verdict) : null, totalCorrect: sub?.totalCorrect, totalTestcases: sub?.totalTestcases } : null;
  const text = reviewText({ problem: s.problem, code, notes: fieldEl("notes").value, timeComplexity: fieldEl("timeComplexity").value, spaceComplexity: fieldEl("spaceComplexity").value });
  await copyWithFeedback($<HTMLButtonElement>("s-copy-review"), async () => text, code ? "" : " (no code captured yet)");
});

$("s-abandon").addEventListener("click", async () => {
  const s = state?.session;
  if (!s || !confirm("Abandon this session? It stays in your history; the task returns to your list.")) return;
  await send({ type: "abandon", sessionId: s.id });
  await refresh();
});

$("open-dash").addEventListener("click", () => send({ type: "open-dashboard", path: "/" }));

// Arrow keys move between the outcome options and select them (radio group).
$("s-outcomes").addEventListener("keydown", (e) => {
  const step = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[e.key];
  if (step === undefined) return;
  e.preventDefault();
  const at = outcome ? OUTCOMES.indexOf(outcome) : -1;
  outcome = OUTCOMES[(at + step + OUTCOMES.length) % OUTCOMES.length]!;
  renderOutcomes();
  $("s-outcomes").querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
});

window.addEventListener("keydown", (e) => {
  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT" || section.hidden) return;
  const o = OUTCOMES.find((x) => OUTCOME_LABELS[x].key === e.key);
  if (o) {
    outcome = o;
    renderOutcomes();
  }
});

chrome.storage.onChanged.addListener(() => void refresh());
chrome.tabs.onActivated.addListener(() => void refresh());
chrome.tabs.onUpdated.addListener((_id, info) => {
  if (info.url || info.status === "complete") void refresh();
});
setInterval(tick, 1000);
setInterval(() => void refresh(), 5000);
void refresh();
