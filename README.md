# LeetCode Companion

A local-first study companion for working through LeetCode question lists you choose. It plans each day's questions, tracks every attempt as its own session, and captures your submissions (code and verdict) through a Chrome extension. Over time it builds a searchable history of how your solving improves.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/today-dark.png">
  <img alt="The Today page: two new questions and three reviews, with weekly progress at the top" src="docs/images/today-light.png">
</picture>

You keep solving on LeetCode. The dashboard and extension handle everything around it. Everything stays on your computer.

This is an independent, open-source personal tool. It is not affiliated with or endorsed by LeetCode.

## Contents

- [What it does](#what-it-does)
- [Privacy](#privacy)
- [Setup](#setup)
- [Daily workflow](#daily-workflow)
- [Your data](#your-data)
- [Updating and uninstalling](#updating-and-uninstalling)
- [Commands](#commands)
- [Troubleshooting](#troubleshooting)
- [What is tested](#what-is-tested)
- [More documentation](#more-documentation)

## What it does

- **Extension**: recognizes the problem you're on, captures each Submit with its code and verdict, and lets you take notes and finish the session from a side panel. Optional: everything also works from the dashboard by hand.
- **Today**: new questions at the pace you set (a number per day, or minutes per day), and one reviews list with the weekly and spaced-repetition reviews that are due. Missed days carry over without piling up.
- **Sessions**: every attempt gets its own timer, notes, submissions, reflection and next-review date. A problem is never "done forever."
- **History**: a timeline of every session per question, code diffs between attempts, and permanent notes.
- **Analytics**: mastery, weekly sessions and study time, time to first Accepted, independent solve rate, topics and review backlog.

<table>
<tr>
<td width="28%" valign="top">
<a href="docs/images/extension-light.png"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/extension-dark.png"><img alt="The extension's side panel during a session: timer, captured submissions, notes and the outcome picker" src="docs/images/extension-light.png"></picture></a>
<p align="center"><b>Extension side panel</b></p>
</td>
<td width="72%" valign="top">
<a href="docs/images/session-light.png"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/session-dark.png"><img alt="A finished session: outcome, duration, submissions up to Accepted, and the session note" src="docs/images/session-light.png"></picture></a>
<p align="center"><b>A session</b></p>
</td>
</tr>
</table>

<table>
<tr>
<td width="50%" valign="top">
<a href="docs/images/problem-light.png"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/problem-dark.png"><img alt="A question's page: session history with outcomes and submissions, next to permanent notes" src="docs/images/problem-light.png"></picture></a>
<p align="center"><b>Question history</b></p>
</td>
<td width="50%" valign="top">
<a href="docs/images/analytics-light.png"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/analytics-dark.png"><img alt="Analytics: unique problems and session totals, mastery across all problems, and weekly charts" src="docs/images/analytics-light.png"></picture></a>
<p align="center"><b>Analytics</b></p>
</td>
</tr>
</table>

Screenshots show made-up demo data from `npm run demo`. Click one for full size.

> Problem ≠ Session ≠ Submission. A *problem* is one LeetCode question, with one permanent record however many lists contain it. A *session* is one sitting spent solving or reviewing it. A *submission* is one code version judged by LeetCode.

## Privacy

Everything stays on your computer. By default the dashboard listens only on `127.0.0.1`, your code and notes live in a local SQLite file, and nothing is sent to any third party. The extension only observes what your own LeetCode page already loads; it never sends requests to LeetCode, stores no password, and talks only to the dashboard you paired it with. You are responsible for using it within LeetCode's terms of service.

**Other devices (optional).** [Server mode](docs/SERVER_MODE.md) lets the same dashboard serve your other devices over a private network such as Tailscale or home Wi-Fi: computers with the extension capture as usual, and a tablet, phone or any other browser can plan, review and log attempts by hand. It is off by default and has no login, so it must never face the public internet.

## Setup

### Requirements

- Node.js 22.12 or later.
- Google Chrome 120 or later, for the extension.
- Tested on Windows and Linux (WSL). macOS is untested. The desktop shortcuts are Windows-only.

### Install

1. Install [Node.js](https://nodejs.org/) 22.12 or later (the "LTS" download is fine).
2. Get the project: `git clone https://github.com/royh1122/LeetCode-Companion.git`, or on GitHub click **Code → Download ZIP** and unzip it.
3. Open a terminal in the project folder and run:

   ```bash
   npm install
   npm run up
   ```

   The dashboard opens at http://127.0.0.1:4317 and walks you through the rest: choosing a question list, setting up your plan, and your first question.

The repo's `.npmrc` turns off package install scripts, so the SQLite driver uses its ready-made binaries instead of compiling from source. `npm run up` creates the database and builds the extension on its first run.

### Start and stop the dashboard

```bash
npm run up               # start (rebuilds only if the code changed) and open http://127.0.0.1:4317
npm run down             # stop it
```

From a terminal, `npm run up` runs the server in that terminal (Ctrl+C stops it). `npm run up -- --background` runs it in the background. `npm run up` also rebuilds the extension when its code changed, and then tells you to reload it in `chrome://extensions`.

**On Windows, use shortcuts.** Run `npm run shortcuts` once. It creates **LeetCode Companion** and **Stop LeetCode Companion** on your Desktop and in the Start menu.
- **Starting:** double-click **LeetCode Companion**. The server starts invisibly in the background, with no window or taskbar entry, and the dashboard opens in your browser when it's ready. If the server is already running, it just opens the dashboard.
- **Updates:** if the code was updated, a small notice says it's rebuilding, which takes about a minute.
- **Stopping:** double-click **Stop LeetCode Companion**. The server also stops when you shut down or sign out.
- **Logs:** the server writes to `data/server.log` (the previous run is in `data/server.prev.log`), and the launcher writes to `data/launcher.log`. If starting fails, a message points you to these files.
- **Maintenance:** run `npm run shortcuts` again if you move the project folder, or `npm run shortcuts -- --remove` to delete the shortcuts.

**Another port.** If port 4317 is taken, set `LCC_PORT` for both `up` and `down` (for example `LCC_PORT=4320 npm run up` in bash, or `$env:LCC_PORT=4320; npm run up` in PowerShell), and put the same URL (`http://127.0.0.1:4320`) in the extension's options.

### Install the Chrome extension

Optional, but it saves your code, verdicts and time automatically. `npm run up` has already built it into `apps/extension/dist`.

1. Go to `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and pick `apps/extension/dist`.
2. The options page opens. Keep the dashboard address as `http://127.0.0.1:4317`.
3. In the dashboard, go to **Settings → Devices → Add a device**. Enter the code it shows in the extension's options (or paste the whole line), then click **Pair & test connection**. Each browser is paired separately and listed under Settings → Devices, where it can be renamed or removed.
4. Pin the extension. Clicking its icon opens the side panel.

After changing extension code, run `npm run ext:build` again and click reload on the extension's card in `chrome://extensions`.

<details>
<summary><b>What the extension's permissions are for</b></summary>

- **Read and change data on leetcode.com:** a script on LeetCode pages observes the page's own Submit/Run/verdict requests and, on study-plan pages, the plan's question list. It doesn't change the page's requests or send any of its own.
- **127.0.0.1 / localhost:** talking to your dashboard on this computer.
- **Other addresses (optional, asked for when you pair):** only in [server mode](docs/SERVER_MODE.md), for a dashboard on another computer. The extension asks for access to that one address; it never gets access to other sites.
- **storage:** settings, this browser's pairing key, and changes waiting to sync.
- **sidePanel:** the side panel.
- **alarms:** syncing every 30 seconds.

</details>

### Import a question list

The first screen asks you to import a question list. There are three ways:

1. **A ready-made list.** One ships with the app: the Tech Interview Handbook's 5-week list (61 questions, by the author of Blind 75, MIT licence). Bundled lists live in `packages/db/lists`, each with its source and licence.
2. **A LeetCode study plan, through the extension** (LeetCode 75, Top Interview 150, …). Open one at `leetcode.com/studyplan/…` with the extension installed and the side panel offers **Import into dashboard**.
3. **Paste your own.** Give it a name and paste either:
   - **Links or slugs**, one per line, in the order you want to study them. A line starting with `#` names a group, which becomes the questions' pattern:

     ```
     # Arrays
     https://leetcode.com/problems/two-sum/
     valid-anagram
     ```

     Questions imported this way start with a title made from the slug and no difficulty. The extension fills in the real title and number when you start a session on the problem or it captures a submission. Difficulty stays blank unless a list provides it (study-plan JSON and LeetCode study plans do).
   - **Study-plan JSON** in the shape `{ "name", "planSubGroups": [{ "name", "questions": [{ "titleSlug", "title", "difficulty", … }] }] }`, either bare or wrapped as `{ "data": { "studyPlanV2Detail": … } }`. Only `titleSlug` is required per question.

Import more lists any time from **Question library → Import a question list**, then add them to your plan under **Settings → Study plan → List order**. Importing under the name of an existing list replaces that list's questions; if your plan already uses the list, new questions join the end of the queue. Importing a list only fills in problem details that are missing, and never touches your history.

Each list in the plan can keep its **original order** (usually grouped by topic, good for learning one topic at a time) or **mix topics**: a random order in which the next question is on a different topic from the last whenever possible, so the order doesn't hint at the technique. Set it per list under **Settings → Study plan → List order**; a mixed list also gets a **Reshuffle** button. The topics come from the list's section headings (lines starting with `#` in a pasted list).

### Set up your plan

After the first list, the dashboard asks four plain questions on one page:

1. **How much time do you have?** Light (2 new questions a day), Steady (3), Intense (5), or **By minutes**: pick minutes per day and each day is filled to fit, reviews first, with new questions in the time left (the [daily time budget](docs/SCHEDULING.md#daily-time-budget-optional)).
2. **Which days do you study?** New questions come on these days. Reviews that are due show up every day.
3. **Review the week's questions together at the weekend?** Yes adds a weekly review on the weekend days you don't study (Sunday if you study both); No means each question just comes back when it's due.
4. **Question order:** one topic at a time (the list's own order) or mixed topics (spread apart).

A summary line shows what that adds up to. Everything can be changed later under **Settings → Study plan**, including what the setup doesn't ask: how many spaced reviews a day at most (5, or 3 on weekly review days) and how lists that share questions are handled. Light or skipped days ahead are set on **Study plan → Next 14 days**.

Today then shows a short **Getting started** checklist (list, plan, first question, extension), and on a day without new questions it says why and when the next ones come. **Start one now** gets you going early: it counts toward this week while the weekly target has room, otherwise toward the next study day, which then has one fewer.

## Daily workflow

1. Open the dashboard. **Today** lists your questions.
2. Click **Start** (or **Review**). This creates a session, opens the problem on LeetCode in a reused tab, and shows the session workspace in the dashboard.
3. Solve on LeetCode as usual. Each **Submit** is captured with its code and verdict and appears in the side panel and the dashboard within a second or two. **Run** results are stored separately and never counted as submissions.
   To have an AI chat check your attempt, click **Copy for review** in the side panel. It copies the problem name and link, the code of your last Submit or Run with its result, your notes and your time and space complexity, ready to paste. Empty fields are left out, and the problem statement is not included. Notes also has its own **Copy** button.
4. In the side panel (or the dashboard session page), pick how it went (keys **1–5**), add a one-line note, and click **Finish**. The recommended next-review date is shown, and you can override it.
5. Go back to Today for the next question.

**Without the extension**, everything still works from the dashboard. The session page has a timer, pause/resume, notes, outcome, and **Log a submission manually**. You can also add a past attempt from any question page.

**Opening LeetCode directly** also works. The extension recognizes the problem and offers *Start session*, *Resume*, *History* or *Ignore*. Refreshing the page or opening a second tab never creates a duplicate session.

**Review mode.** For problems you've practiced before, previous notes, code and hints are hidden until you click *Reveal*. Each reveal is recorded and pre-ticks "used hints."

## Your data

### Where it lives

Everything lives in `data/leetcode-companion.db` (SQLite, WAL mode). Override the location with `LCC_DATA_DIR` (a folder) or `LCC_DB_PATH` (the file; ignored when `LCC_DATA_DIR` is set). Backups go to a `backups` folder next to the database file.

### Backups and restore

- **Backups.** Use **Settings → Back up now** or `npm run db:backup`. A backup is also taken automatically before every schema migration, JSON import and restore, before an update re-derives review dates under new rules, and before deleting a session or submission. `npm run db:backup` copies the database as it is, without applying pending migrations.
- **Cleanup.** **Settings** shows how much space backups take and can delete old automatic ones, keeping the newest 20.
- **Restore.** Stop the dashboard, run `npm run db:restore` with no argument to list backups, then run `npm run db:restore -- data/backups/<file>.db`.
- **JSON export/import.** Use **Settings → Export JSON** (or `npm run db:export`). Problems are referenced by slug, so an export works in any installation. Import *merges* and never overwrites:
  - sessions and submissions that already exist are skipped;
  - a note that differs from yours is kept as a note revision, so both texts survive;
  - plans are only imported into a database that has none.
- **Upgrades.** Schema changes ship as Drizzle migrations in `packages/db/drizzle`. They're applied on start with a pre-migration backup.

### Moving to another computer

1. On the old one, stop the dashboard (`npm run down`), then copy `data/leetcode-companion.db` (or take a fresh `npm run db:backup` and copy that file).
2. On the new one, set up the app as above (Setup), but don't create a plan. Copy the file to `data/leetcode-companion.db` before the first start, or with the dashboard stopped run `npm run db:restore -- <copied file>`.
3. Start the dashboard and pair the extension on the new computer (Settings → Devices → Add a device). The old computer's devices come with the database; remove the ones you no longer use.
4. Alternatively, **Settings → Export JSON** on the old computer and **Import JSON** on the new one merges your history into whatever is already there. Paired devices aren't part of the export; pair the extension again on the new computer.

### Editing and deleting history

- **Edit** a finished session from its question page or its session page. You can change the rating ("how it went"), whether you used hints, difficulty felt, notes, mistakes, takeaway and duration. Changing the rating re-calculates that session's next-review date and the problem's schedule.
- **Delete a submission.** Expand it and click **Delete submission** (or **Delete run**). The session's "first Accepted" time is re-calculated.
- **Delete a session**, for example a test run, with **Delete**. This permanently removes the session and its submissions.
  - If the session completed a planned task, the task goes back to open. A past spaced-repetition pick expires instead, and the problem is simply due again.
  - The problem's review state and mastery are re-calculated from the sessions that remain.
  - Only finished or abandoned sessions can be deleted; abandon an open one first.
- A database backup (`…/backups/…-pre-delete-*.db`, next to the database) is taken before deleting a session or a submission. To undo one, use `npm run db:restore`. Rescheduling, skipping, postponing and removing from the queue can be undone right away with the **Undo** button that appears after them.

## Updating and uninstalling

**Updating:**

```bash
git pull
npm install
npm run down && npm run up    # restarts the dashboard; `up` rebuilds when the code changed
npm run ext:build
```

Then click reload on the extension's card in `chrome://extensions` and refresh your LeetCode tabs. If an update changes the database, a backup is taken automatically on start; `npm run db:restore` undoes it.

**Uninstalling:**

1. Remove the extension in `chrome://extensions` (this also deletes any changes it hadn't synced yet).
2. Run `npm run down`, and on Windows `npm run shortcuts -- --remove`.
3. Delete the project folder. Your history is in `data/leetcode-companion.db` and `data/backups/`; export or copy it first if you want to keep it.

## Commands

| Command | What it does |
|---|---|
| `npm run up` / `npm run down` | Start the dashboard (build only if needed, open the browser; add `-- --background` to run it hidden) / stop it. `up` also reads `data/server.json` for [server mode](docs/SERVER_MODE.md). |
| `npm run shortcuts` | Windows: create Start/Stop shortcuts on the Desktop and in the Start menu |
| `npm run dev` | Dashboard with hot reload (port 4317) |
| `npm run app` | Build and run the production dashboard (port 4317); always a full rebuild |
| `npm run ext:build` / `ext:watch` | Build the extension once / on change |
| `npm test` | Unit and integration tests (scheduler, database, shared helpers, extension logic, and the `db:*` scripts against a temporary database) |
| `npm run test:e2e` | End-to-end: starts a dashboard on a temporary database (in server mode with a stand-in address, `lcc-e2e.localhost`), checks the security boundary, and runs the UI flow and the extension flow in Chromium (the extension pairs by code through that address). Runs on its own port (4327, or `LCC_E2E_PORT`). Needs Playwright's Chromium once: `npx playwright install chromium`. Add `-- --real-leetcode` to also load a real leetcode.com page. |
| `npm run typecheck` | Strict TypeScript across all packages, scripts and end-to-end tests |
| `npm run lint` | Biome lint (no formatter) |
| `npm run demo` then `npm run dev:demo` | Generates 5 weeks of made-up history on the bundled Tech Interview Handbook list in `data/demo` and serves it on port **4318**. |
| `npm run db:migrate` | Apply schema migrations. Takes an automatic backup first if anything is pending. |
| `npm run db:backup` | Consistent SQLite snapshot → `data/backups/` |
| `npm run db:restore -- <file>` | Restore a backup. Stop the dashboard first. The current database is backed up before it's replaced. |
| `npm run db:export [-- file]` / `db:import -- <file>` | Portable JSON export / merge import |

## Troubleshooting

- **Side panel says "Not paired" or "Not recognised by the dashboard".** The browser was never paired, or was removed under Settings → Devices. Create a code there (**Add a device**) and enter it in the extension options.
- **"Dashboard unreachable — n change(s) queued".** Start the dashboard. Queued events sync automatically every 30 s, or immediately when you click **Sync now**.
- **"Capture unavailable on this page".** Reload the LeetCode tab after installing or reloading the extension.
- **Submissions don't appear, but there's no "Capture unavailable".** LeetCode may have changed its requests. Log submissions manually, and see the [integration doc](docs/LEETCODE_INTEGRATION.md).
- **No "Import into dashboard" card on a study plan.** It appears only on `leetcode.com/studyplan/<plan>/` with the extension paired. Reload the extension, then reload the page. Plans you can't open on LeetCode (e.g. premium-only) have no list to read.
- **Import errors.** "Line N is not a LeetCode problem link or slug" means that line isn't a `leetcode.com/problems/…` link or a slug like `two-sum`. "That JSON is not a study list" means the JSON doesn't have `name` and `planSubGroups[].questions[].titleSlug`. A list can have at most 3000 questions.
- **Port 4317 in use.** Stop the other process, or use another port (see *Another port* under [Start and stop the dashboard](#start-and-stop-the-dashboard)). The extension's dashboard URL must match.
- **`npm install` fails with node-gyp / Visual Studio errors.** Make sure you're installing from the repo folder, so its `.npmrc` applies, or run `npm install --ignore-scripts`.

## What is tested

**Needs a manual check by you:**
- **Capture on your real, logged-in LeetCode account.** The automated tests use a stand-in page, because the automated browser gets Cloudflare's bot challenge on leetcode.com. On a real account, Submit capture has been confirmed by hand for Wrong Answer and Accepted results; Run capture and other verdicts have not. **First-run check:** submit any problem once with the side panel open and confirm the verdict appears. If it doesn't, the panel may show "Capture unavailable" (the page hook didn't load) or simply show nothing (LeetCode changed its requests); either way you can log manually (see [docs/LEETCODE_INTEGRATION.md](docs/LEETCODE_INTEGRATION.md)).
- Active-time accuracy is an estimate (see the doc). Chrome's real side-panel window was exercised as a regular extension page, not the docked panel.
- **Server mode on a real network.** Tailscale Serve was checked by hand on 2026-11-17: the dashboard from an iPad in Safari. Home Wi-Fi (`listen: network`) and the Docker image have not been checked on a real network yet (see [docs/SERVER_MODE.md](docs/SERVER_MODE.md)).

<details>
<summary><b>Verified by automated tests</b> (unit/integration tests plus end-to-end flows)</summary>

- Weekly allocation (5×5 new, 12 + 13 weekend review); a skipped Saturday is caught up on Sunday.
- Missed days and carry-over without runaway catch-up; skip-day keeps your place; paused plans; time-zone boundaries.
- Weekly target: "Do more today" lightens the next study day (and makes up a missed day first), "Today, as new" counts the same way, rescheduled questions take a slot, light and skipped days ahead, reviews done up to 2 days early.
- Daily time budget: reviews first, new questions in the time left, the minimum of new questions (including after skip and un-skip), time already spent today, 0-minute and light days in minutes, "I have more time", estimates from timed history, and an unrelated settings save keeping the budget on.
- List import (links, slugs and study-plan JSON) and overlapping lists: there's one record per problem, and already-practiced overlaps don't consume new-question quota.
- Duplicate-review prevention and SRS intervals and growth.
- Session lifecycle; history is preserved across repeat attempts.
- Submission dedup and attribution (bound / inferred / unlinked → manual link).
- Idempotent sync and offline session aliasing; export/import round trip.
- Dashboard E2E: start practice (opens a LeetCode tab tagged with the session) → autosaved notes → manual submission → finish via keyboard → Today and the question page update, history lists it, and the other pages render. The runner creates the plan beforehand with new questions on every day, so the end-to-end tests pass on any weekday. Before that, a first-run flow goes through the guided plan setup and checks the getting-started checklist, Start one now (at weekends) and the numbers the setup chose.
- Extension E2E with the **real built extension in Chromium** against the real dashboard, using a stand-in LeetCode page served at real `leetcode.com/problems/...` URLs that issues the same Submit/Run/check requests:
  - pairing by code through a server-mode address works (the dashboard's line pasted into the options page), and a bad key is rejected;
  - removing the device in Settings stops its sync, and pairing again with a new code delivers what was queued meanwhile;
  - the tab binds to the dashboard session;
  - WA then Accepted are captured with separate code versions, and the Run (made via XHR) is stored separately;
  - the dashboard updates live;
  - a refresh or a second tab doesn't create a duplicate session;
  - while offline, events are queued with an honest status, then synced exactly once on reconnect;
  - finishing from the side panel works;
  - a direct visit gets the offer, and a session can be started from the panel;
  - a study-plan page (reached by in-app navigation, or loaded directly) offers its list, and importing it adds the questions;
  - forged page messages (verdicts for submissions it never saw, submits for another problem) are ignored (unit tests).
- Security boundary, checked over plain HTTP against the dashboard the E2E run starts (the dev server, which uses the same `proxy.ts` and headers as production):
  - a foreign `Host` header returns 403 (DNS rebinding);
  - in server mode, the listed address is accepted (directly or forwarded by a local proxy) and a wrong port, a lookalike or a foreign forwarded host is refused; a server action from the listed origin passes Next's origin check;
  - cross-site or other-origin API calls return 403;
  - extension endpoints without a paired device's key return 401, and a web origin or CORS preflight is refused (the pairing endpoint too);
  - no CORS headers are sent, and `X-Frame-Options: DENY` is set.

</details>

## More documentation

[Architecture](docs/ARCHITECTURE.md) · [Scheduling policy](docs/SCHEDULING.md) · [LeetCode integration & limitations](docs/LEETCODE_INTEGRATION.md) · [Server mode](docs/SERVER_MODE.md)

## License

[MIT](LICENSE). Third-party material is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
