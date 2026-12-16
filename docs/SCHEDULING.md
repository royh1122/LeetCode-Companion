# Scheduling policy

The scheduler is a set of pure functions in `packages/scheduler`: `planDay`, `computeNextReview`, `computeMastery` and `forecast`. The database layer (`packages/db/src/schedule.ts`) feeds them data and applies the result in one transaction. The rules below are exercised by tests in `packages/scheduler/test` and `packages/db/test`, though not every combination of settings is.

## Concepts

- **Plan queue.** An ordered list of problems the plan will introduce as *new*. It is built from the plan's lists in the order you set and de-duplicated by problem, so each problem appears once, at its first position.
- **Question order per list.** Each list in a plan is in **original order** (the list's own, usually grouped by topic) or **mix topics** (stored as `spread`): a random order in which the next question is on a different topic from the one before, whenever the list allows it, so the order doesn't hint at the technique. A topic is the list's section heading; related sections count as one (any tree section, any graph section, any DP section). Changing the setting rearranges only that list's waiting questions, within the queue places they already hold: questions on a day, done, skipped or added by hand stay put, and so do other lists'. Questions added to a spread list later are spread as they arrive. Hand-made changes afterwards can put two same-topic questions together; that is allowed.
- **Assignment.** A planned task for a date (`new`, `weekend_review`, `srs_review` or `manual`). An assignment is *not* a practice session; it only completes when a session for that problem is finished. A date passing doesn't complete it.
- **Session.** An actual sitting. Starting practice on a problem with an open assignment due today or earlier links the two automatically.
- **Study days.** These are local calendar dates in the configured time zone. Weeks run Monday through Sunday. Timestamps are stored in UTC milliseconds.

## Daily allocation (runs once per day, idempotent)

The first time the dashboard is opened on a day, the scheduler runs these steps. If the dashboard is not opened that day, nothing is allocated for it; see the backlog policy below.

1. **Expire stale SRS picks.** `srs_review` assignments from earlier days that were never started are marked *expired*. A pick that was started stays open and carries over. The problem stays due and is re-ranked today, so SRS tasks never pile up as duplicates.
2. **Mandatory cohort review.** This step runs only on configured review days. The *cohort* is the set of new questions completed earlier in the same week, in completion order.
   - Each review day has a quota (default Sat 12, Sun "rest"). The target is cumulative, so if Saturday was missed, Sunday includes Saturday's share.
   - A problem gets at most one weekend review per cohort week (enforced by a unique index).
   - Unfinished mandatory reviews carry over until done, skipped or rescheduled.
   - **Missed review days are caught up.** If a week's review days pass without the dashboard being opened (or a later review day is missed), the cohort reviews that were never assigned land on the next day it is opened, marked "Last week's review". They follow the same cumulative target as the last review day, so with Sunday at "rest" that is the whole cohort. Only the previous week is caught up.
3. **New questions.** These are pulled from the top of the queue once per day (recorded in `plan_days`). How many is set by the weekly target (below): at most the day's share, `newPerWeekday[weekday]` (less on a light day, none on a skipped day).
   - **Backlog policy (default):** carried-over unfinished new questions, and new questions rescheduled onto today from an earlier day, take today's slots, so the open new list never exceeds one day's quota. Missed days don't create debt, and your queue position only moves when questions are actually assigned. Only the active plan's questions count: an archived plan's leftovers don't shrink a new plan's days.
   - **Overlap policy (default `skip_practiced`):** a queue problem you already completed a session for (e.g. from an earlier list) is marked *skipped as practiced* instead of consuming quota. Use **Practice as new** on the Study plan page, or **Add to today as new** on a question page, to opt in.
4. **SRS reviews.** Problems whose next-review date is today or earlier, ranked by:

   `priority = daysOverdue / interval + weakness(failed/hints = 1, struggled = 0.5) + 0.25 × lapses`

   They are capped at `srsDailyCap` (default 5) or `srsReviewDayCap` on review days (default 3). The rest wait in the **Review queue**, where you can pull more into today. Excluded are:
   - problems with any open assignment, so a problem never has two tasks at once;
   - this week's cohort that hasn't had its weekend review yet, while a review day after the day it was finished is still ahead, because the weekend review covers them. Anything else practised this week (free practice, a logged attempt, a question finished on the last review day) is reviewed normally.
   - Exception: a cohort question whose last result was **failed or needed hints** is not held. It gets its next-day spaced review like anything else, and it still gets its weekend review: the two are separate.

## Weekly target and working ahead

- **Weekly target.** Each Monday–Sunday week has a target: the sum of `newPerWeekday`, counting only days from the plan's start. Skipped and light days don't lower it.
- **Counting.** A new question counts toward the week of the date it was first scheduled (`originalDate`), whatever its status, except skipped or cancelled ones. So skipping a question leaves the week one short, and finishing a carried-over question later doesn't count twice.
- **Daily pull.** `pull = max(0, min(share − carriedIn − ownToday, cumShare − assignedBefore − ownToday))`, where `share` is the day's share, `cumShare` is the sum of the shares from Monday through today, `assignedBefore` counts this week's new questions first scheduled before today, `ownToday` counts the ones already scheduled for today, and `carriedIn` counts open new questions from earlier days sitting on today (only under the default backlog policy). The second term is the week cap: questions done ahead use up the nearest upcoming days' shares first. The first term means a day is never pushed above its share, so a missed day never becomes debt.
- **Do more today** (dashboard) takes the next questions from the queue into today, up to what is left of the weekly target. It first makes up shares missed earlier in the week; after that each extra question comes off the nearest upcoming study day that still has questions. It never takes from next week. Adding a specific problem "Today, as new" counts the same way.
- **Weekend review.** Doing questions earlier in the week doesn't change how many there are, so the weekend review doesn't grow. Questions finished on Sunday get no weekend review (the cohort only holds questions finished *before* the review day); they get normal spaced-repetition reviews.
- **Stats.** Analytics shows the weekly target (done / target) next to plan adherence, because adherence only counts what was assigned and can't show a missed day. Overdue counts aren't affected: they only depend on review due dates.

- **Start one now** (dashboard) adds exactly one new question to today, on any day, with or without the time budget, and never adds reviews. It is shown where Do more today isn't (a day off, a week whose target is already reached, or with the time budget on); after a press it reads **Start another**.
  - While this week's target has room, it counts toward this week, exactly like Do more today (missed days are made up first), even when no study days are left this week.
  - Otherwise it counts toward the **next study day** (next week's first day with new questions): the question sits on today but is first scheduled for that day, so that day takes one fewer, and the Study plan calendar shows it lighter. Presses stop once that day's share is used up.
  - This only changes how many questions a day *takes*. Progress, analytics and weekly reviews follow the day a question was actually finished.
- **Empty days.** When today has no new questions, Today says why (not a study day, skipped, this week's questions already done, plan paused, plan not started, every list's questions used up) and when the next ones arrive (from the same projection as the Study plan calendar; with the time budget on, as a maximum).

## Plans without weekly reviews

Review days are optional. With none (Settings → Study plan: "—" on every day, or "No" in the plan setup), every finished question goes straight to spaced repetition: nothing is held for a weekend, a weak result is reviewed the next day, and there are no catch-up reviews. Days without new questions still show the spaced reviews due then.

## Plan setup

A new plan is set up from four plain choices; they only fill in the settings above, and Settings → Study plan shows the resulting numbers:

| Choice | Settings |
|---|---|
| Light / Steady / Intense | 2 / 3 / 5 new questions on each study day, 0 on the others |
| By minutes | Time budget on, the chosen minutes on every day; up to 5 new questions on study days |
| Weekly review: yes | Review days on the weekend days without new questions (Sat 12 + Sun rest when both; just Sunday if both are study days) |
| Weekly review: no | No review days |
| Mixed topics | Every list set to mix topics |

Everything else keeps its default (spaced reviews per day 5, 3 on review days; overlap and carry-over policies as above).

## Busy days ahead

- **Light day.** In the Study plan calendar, a future day can be made light: N new questions (0 up to one less than its quota) and no automatic spaced-repetition picks. Reviews due that day stay due and show as overdue the next day; nothing is postponed silently. You can still pull reviews from the Review queue.
- **Skip a future day.** Same as skipping today: no new questions that day, and your place in the queue is kept.
- **Not on review days.** Mandatory-review days can't be made light or skipped ahead of time, because their reviews would carry over onto Monday.
- **Reviews early.** The Review queue can pull reviews due in the next 2 days into today. The next interval is computed from the day you actually do it. This week's cohort is left out on the same terms as the daily picks, because the weekend review covers it.
- **Pull more.** The Review queue's "pull more" adds due reviews beyond today's picks, including this week's cohort (you chose to pull them). Cohort rows a review day ahead still covers are marked "Covered by this week's review day", so you can leave them for it.

## Daily time budget (optional)

Off by default. When it's on (Settings → Study plan → **Plan by minutes instead of question count**), each day is filled by **estimated minutes** instead of fixed counts. The minutes are set per weekday (suggested: 90 on weekdays, 120 at weekends).

- **Order of a day.** These rules replace the review caps, which are kept but not used while the budget is on.
  1. Mandatory cohort reviews are always placed, even past the budget. They use up its minutes.
  2. On a 0-minute day nothing else is picked.
  3. On a normal study day, the **minimum of new questions** (`minNewPerDay`, default 1) is reserved first and placed even when reviews fill the day, so the lists keep moving.
  4. Due spaced-repetition reviews are added in priority order while they fit the minutes left after that reserve. A review that doesn't fit is passed over for the next one. A review estimated longer than the whole day's budget is never picked automatically; pull it from the Review queue.
  5. More new questions are added in queue order while they fit, up to the day's `newPerWeekday` count and never past the week's target.
- **Minutes already taken.** Open tasks on today's list count toward the budget: carried-over, added by hand, or already picked. A problem with several open tasks counts once. Stale spaced-repetition picks from earlier days don't count. Sessions finished today count with their recorded time (an untimed one counts as its estimate), including free practice and work done before the dashboard was opened. A session counts on the day it ended.
- **Estimates** come from your timed sessions (a manual duration or the extension's active time; wall-clock-only sessions are not used as samples):
  - a new question: your median first attempt for its difficulty, else for all difficulties;
  - a review: your median review (weekend, spaced or free practice) after a similar result, priced by the problem's own last outcome (independent/easy, or struggled/hints/failed).

  A median needs at least 5 samples; until then defaults apply (new: Easy 12, Medium 20, Hard 35 min; review: 8 after a good result, 15 after a weak one). Estimates stay between 3 and 90 minutes.
- **Weekly target.** It becomes a ceiling: review-heavy days take fewer new questions, and nothing is made up later.
- **Do more today** becomes "I have more time": pick 15–90 minutes and the dashboard adds what fits. Due reviews come first (not this week's cohort while a review day covers it), then new questions within the week's target. Nothing is added past the minutes you pick.
- **Light days** are set in minutes. Reviews and new questions fit within those minutes, and there is no minimum of new questions. Light days set by count are kept but do nothing while the budget is on, and minute ones do nothing while it is off.
- **Calendar.** Because the real number of new questions depends on the reviews due that day, Study plan shows each future day's minutes and its maximum of new questions instead of projected titles.
- **Turning it on or off** never re-runs a day that was already allocated. The change applies to any part of today not yet allocated, and from tomorrow otherwise.

## Fixed weekend review vs. adaptive SRS

Both are kept. On the dashboard they share one **Reviews** card, weekly reviews first, each row tagged *Weekly* or *Spaced*. The **New questions** card is hidden on a day with nothing in it and nothing more to add (with the time budget on, "I have more time" moves to the Reviews card).

- A mandatory review *is* a review. Completing it updates spaced-repetition state like any other session.
- While a new problem waits for its weekend review, its SRS due date is ignored, so there is no double booking (except after a failed or hints result, see SRS reviews above).
- If a problem has both an open weekend review and is SRS-due, only the weekend review appears.
- Finishing any session also completes every other open task for that problem due by that day. That includes a new question assigned after the session started (for example, the problem was opened on LeetCode before the dashboard allocated the day).

## Skip, pause, reschedule

- **Skip today.** No new questions are pulled today (future days: see Busy days ahead). Today's not-yet-started new questions return to the queue at their original position. You can un-skip the same day.
- **Pause plan.** Nothing is allocated automatically. The review backlog stays visible.
- **Reschedule.** A new or mandatory task moves to the chosen date (today or later). A new question moved onto a day takes one of that day's slots instead of adding to it. An SRS task instead postpones the problem's next-review date, to a later day (it is already due today), and not while its session is in progress. A question started early with **Start one now** keeps counting toward the day it was taken from when moved. A postponement is kept until a session that ended after it was set; logging an older attempt leaves it in place.
- **Reorder queue.** Move items top, up, down or bottom; remove them; or add any problem by URL or slug, at the front or end, or to today as new.
- **Reshuffle.** A list set to mix topics can be given a new random order (Settings → Study plan → List order). Like switching the setting, it rearranges all of that list's waiting questions, including ones you moved by hand.

## Spaced repetition

These are defaults, and all are editable in Settings.

| Outcome | First interval | After a streak |
|---|---|---|
| Failed / needed hints | 1 day | resets to 1 day; streak → 0; counts a *lapse* only if the problem was in the review stage or on a success streak (not while still learning) |
| Struggled | 3 days | shrinks a long interval to ×0.5, but never below 3 days or above the previous interval |
| Independent | 7 days | previous × 2 (7 → 14 → 28 …), less if done early (below) |
| Easy | 21 days | previous × 2.5 |

- The maximum interval is 180 days.
- Growth only applies on top of an existing independent streak, so one lucky "easy" after struggles doesn't jump straight to months.
- **Early reviews grow by the days that passed.** A review done before its interval was up (a weekend review a few days after the first solve, a review pulled early, free practice) grows the interval only for the days that actually went by: `previous + (multiplier − 1) × days since the last review`, never below the outcome's first interval. A question solved Monday and reviewed independently on Saturday gets 7 + 5 = 12 days; solved Friday, 7 + 1 = 8. On time or late, the full multiplier applies.
- **Spaced reviews avoid the review days.** A review of 3 days or more that would fall on one of the plan's review days (by default Saturday and Sunday, which hold the weekly review) moves to a nearby other day: within 1 day for intervals under a week, 2 under 21 days, 3 beyond, further (up to 3) only if nothing is free that close. Which of the nearby days is picked depends on the problem, so moved reviews spread over the week instead of piling onto Friday and Monday. A next-day check after failed or hints is never moved. A plan without review days moves nothing, so reviews can fall on any day. Dates you pick yourself and postponements are kept as they are.
  - Without these two rules, every weekly review restarted a problem's interval on Saturday, and because the default intervals are multiples of a week (7, 14, 28 …), its spaced reviews stayed on Saturdays for good.
  - Upgrading re-derives every problem's review state once under these rules, after a backup (`pre-review-rules`). History is replayed as if the rules had always applied, so most dates move, but none moves into the past: a review that would now have been due earlier is due today (or stays on its old date if that was already overdue), until its next session.
- **Review state is derived.** It is re-computed by replaying every completed session in order, applying any date you picked instead of the recommendation. History is never reset; only the interval changes.

## Mastery (deterministic)

1. No completed session → **Not started**
2. Last session failed or needed hints → **Learning** if never solved independently, otherwise **Needs review**
3. Review overdue by more than 3 days → **Needs review**
4. 3 independent or easy sessions in a row, the last one at least 14 days after the previous → **Mastered**
5. Otherwise, improving performance → **Improving**; still struggling and never independent → **Learning**

An Accepted submission alone never makes a problem Mastered. The thresholds are editable in Settings.
