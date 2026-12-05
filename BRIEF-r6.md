You are working on maskarajr/airdrop-radar, an entry in make.fun's token-radar-01 bounty. Start from branch r5 at commit 9bec306d8777cd94edf0f96930a5fe5a4ae75b65. Create a new branch named r6 from that commit. Do all the work on r6, and push r6 to origin. Do not touch main, do not merge, do not force-push, do not open a PR, and do not submit anything to make.fun. Read BRIEF.md and the repo first. Write every code change yourself in this session with your own edit tools (a file that is only pasted or rewritten whole can fail the transcript gate; r4 already failed with main.ts at 0/70 authored lines). Don't paste code from other entries, websites or make.fun repos.

## How this entry is scored (optimise for this, not for vibes)
An AI judge compares two entries from 3 screenshots (board, one protocol's detail view, filtered view) plus the dashboard source text (dashboard/ only, first 64 KB). Criteria, in order: (1) a working radar: covers the watchlist, ranks pre-token protocols by a stated implied value, and the screenshots and the code agree; (2) the value model follows from the snapshot's own TVL, 7-day growth and how long the protocol has run with no token, not from a hardcoded name list, and token-trading protocols are kept separate; (3) farm plans give concrete steps with cost and time, not slogans; (4) a sortable, filterable page with a detail view, readable at a glance; (5) it looks made: a chosen palette, consistent spacing, type that reads.
Each verdict carries a margin 1–5, and the score comes from the margins. Our live round won all 12 games, but almost every call stopped at margin 3 ("B edges page polish and palette, but not by more"), so it scored 0.903. Entries at 0.96+ win at margin 5. The goal of r6 is to turn margin 3 into margin 5: stay just as strong on criterion 2, remove every screen/code mismatch, make the farm plans clearly concrete, and tighten the existing look. Do not retheme.

## Part A — confirmed bugs (do these first, tests green before Part B)

### A1. One builder in lib/model.ts; delete the client-side resizer
`sizedFromFarm` (app.js ~418) only string-replaces the principal. That is wrong and must not be patched with a blanket `dep/row.deposit_usd` scale: it would also rescale gas and fees, and it would mis-size the derived amounts.
The real sizes in `actionSteps` (model.ts) are:
- lending borrow = `Math.max(10, Math.round(capital * 0.15))` (~line 723)
- perps notional = `Math.round(capital / 2)` (~line 836)
- prediction cap = `Math.max(10, Math.round(capital * 0.2))` (~line 836 area)
Export a single builder from lib/model.ts, for example:
`buildFarmSteps(protocol, age, capital) -> [{ role, act, cost, time }]`
Roles are a field on that object, never a prefix on the gate string. Suggested roles: safety, open, follow, hold, weekly, close, log.
When-labels, applied in the page from `role` (not by regex):
- safety, open: `Day 0`
- follow: `If needed` (this is the "Rebalance once if the price leaves the range" step, and the other follow-ups)
- hold: `Days 0–N`
- weekly: `Weekly ×k`
- close: `Day N`
- log: `each move`
Use the builder for `board.json` `farm_steps` at the model's `deposit_usd` (join `act` + ` Cost: ` + `cost` + ` Time: ` + `time`, same shape as today: plain 20–600 character strings; the gate refuses a role prefix).
Have main.ts also emit, into data.js, per-row plans for each selectable deposit: **$1,000 and $10,000 only**. The page reads those prebuilt plans. Delete `sizedFromFarm`, `splitStep` and `stepWhen`.

### A2. Deposits on screen: $1k and $10k only
There is no $50k toggle today (app.js ~521 and ~677: `plan` / `$1k` / `$10k`). Do not add $50k. Drop the **Plan size** toggle and drop the "Plan $X" column from the detail verdict grid, so one deposit is used everywhere on screen. The model's suggested deposit may stay as a fact line (`deposit_usd`), not as a third live size. Default view stays $10k (`data-dep="10000"`).

### A3. Exit rule: append, do not add a step
Do not add a dedicated EXIT step. That would change `farm_steps.length`, which `planLine` (app.js ~164) and `integrity` (app.js ~315, wants 4–8 steps) both display. Today's counts are 4/5/6/7; a new step is unnecessary.
Inside the builder, append the exit sentence to the **close** step when the plan has one (lending and perps). When it does not (dex, yield, staking, and the other shapeSteps branches), append it to the **hold** step. Never append it to the log step.
Call `exitTriggerTvl` from one place. Emit the 30% fraction on the radar object in data.js and use that value in the sentence. Current max farm-step length is 386 characters; the exit sentence is ~50–80 characters and must land on close/hold (those are shorter) so every step stays ≤600.
Keep the detail "What moves the value" row "TVL −30%" as a separate implied-value sensitivity (`impliedValue(tvl * fraction, …)`). Do not reuse the exit sentence for that row. Both may read the same emitted fraction.

### A4. Wrap expanded steps
app.css ~125: `.expanded .step p { white-space: nowrap; overflow: hidden; text-overflow: ellipsis }` truncates expanded steps. Use `white-space: normal; overflow: visible`. Then delete the duplicate `.step p` rules at css 126–127 (12px then 13px); keep one rule.

### A5. Column widths (the F5 root cause)
The 148px implied column is not the only clip. The 110px verdict column clips the MARGINAL pill, and the 148px name column wraps "Polymarket International". The plan column has ~366px of slack at 1440 (fixed columns today sum to 1018px; the wrap content is ~1384px). Set **name 190, implied 190, verdict 120**. Put implied on two lines (value, then the p25–p75 band). `.name-btn` must be `text-align: left` (the UA stylesheet centres button text, which shows when a name wraps). Nothing may clip in any screenshot.

### A6. Interpolate integrity labels
app.js ~330, ~333, ~898: "Watchlist 40/40" and "203/203 recomputed" are hardcoded. Interpolate `watch + '/' + DATA.watchlist.length` and `recomputed + '/' + rows.length`. The ledger label is already interpolated. Update tools/screenshot.mjs in the same commit so it asserts the interpolated text, not the literals (see Harness below).

### A7. Tests import the model builder, not app.js
app.js is a non-importable IIFE. `tools/test-plan.ts` (or .mjs) must `import` the builder from `lib/model.ts` and run under the same Node 22 that runs `main.ts` (`node --test tools/test-plan.ts`). Assert:
- a lending row with model `deposit_usd = 250`, rebuilt at capital 10000, has borrow = 1500 (`Math.max(10, Math.round(10000 * 0.15))`), and the rendered step amounts equal the builder;
- a hold step's role is `hold` (when-label "Days 0–N");
- the 30% exit text is on the close step when present, otherwise on the hold step, never on the log step;
- integrity labels follow the data counts (test the string helper, or a tiny exported formatter — do not try to import the IIFE).
The DOM audit uses this same builder as an independent oracle: for 20 rows at $1k and at $10k, every dollar amount in the rendered plan equals the builder's output for that capital.

## Part B — margin levers (only after Part A is green)
Byte budget: dashboard/ is 53,784 B, with **6,216 B** of headroom under the 60 KB whole-source cap. Do not minify. Remove dead `rangeBar()` in app.js (~367, never called) and the duplicate `.step p` rules (A4) first. Stay under 60,000 B. Suggested caps for new dashboard bytes (tools/ do not count): odds-ladder + age display ≤800; header chips + tab label ≤300; separation sentence ≤350; detail layout CSS ≤400; what-moves relabel ≤400; tally filter buttons ≤450; typography / caption fixes ≤300; leftover for wiring. If a lever does not fit, skip it and say so.

### B1. Display-only model breakdown (no refit)
Do not refit anything. Only log-TVL is a fitted term (`evidence.beta`). 7-day carry is a ±25% clamp vs the snapshot median (`carryFactor` / `CARRY_CAP`). Age enters only through the odds-cell chain (`yearBand` → `oddsOf`), not as its own fitted coefficient.
In the detail "How the figure is made" panel (label it `impliedValue()` / `oddsOf()`), show:
- log-TVL anchor with `beta` and its held-out miss;
- 7-day carry as the clamp, with this row's `carry` multiplier;
- the launch-odds ladder from the real `evidence.odds_terms` numbers, in order: base rate (~0.248 Brier) → + years with no token (age band) → + 7-day growth band → + TVL band → + category, each with its Brier/AUC and kept / tested-not-kept status.
Do not invent a new survival or hazard term.

### B2. Rank range wording
`rank_lo`–`rank_hi` is the p25–p75 of **80 residual-resample draws** (model.ts ~1355–1368). Write it that way in the detail header (`#rank of 203 · rank lo–hi, p25–p75 of 80 residual-resample draws`). Do not say "across refits". Keep the large implied value and the one-sentence T-bill verdict at the selected deposit.

### B3. Detail layout, still on-screen in the 1440 shot
Today "How the figure is made" starts near y 660 and "What moves the value" (app.js ~763) is cut off. Keep the first row as **chart | plan** (the plan must stay in the detail screenshot: criterion 3). Place **How the figure is made** and **What moves the value** as the second row, fully visible in the 1440×1440 detail shot. Move peers, the verdict grid and the net breakdown below the fold.

### B4. What-moves rows
- Line ~700, `(age_days || 0) + 182`, is a fake "+6 months" when age is unknown (it jumps the year-band from `unknown` to `under-1y`). For ages ≥3y (`yearBand` is already `3y-plus`) the band does not change, so say "−1 year" or "band unchanged", and do not add 182 days to a null age.
- Label TVL ×2 and ÷2 as moving across only the four TVL bands (`50-100m`, `100-250m`, `250m-1b`, `over-1b`).
- Keep an "As recorded" row and assert in the DOM audit that it equals `row.implied_value_usd` and also equals `impliedValue(tvl, change, age, category)`.

### B5. Farm-plan presentation
Numbered step cards with WHEN · COST · TIME chips, the exit sentence on the close/hold step (A3), and a footer `All in: N steps over D days on $X: net $Y, $Z/h`, all sized from the prebuilt plan for the selected $1k / $10k deposit. Show **1 or 2** plans expanded in the filtered screenshot — not 3. Three already overflow 1440 once steps wrap (A4). Change `tools/screenshot.mjs` so it expands 1 or 2 rows and asserts that count (it currently requires `tr.expanded.length >= 3`).

### B6. Look: polish the existing theme, do not retheme
Keep the current dark neutral + amber theme (`--bg #141414`, `--accent #e0a15c`, the existing farm/marginal/skip colours). No new palette and no light theme.
- `h1` already uses Georgia. Apply the same serif to remaining `h2`s (board section titles); `.detail h2` already has it.
- Keep `.fn` / `.band` / `.pill` / `.mini` at 11–12px; do not shrink them.
- Fix the `integrity()` caption colliding with the `impliedValue()` caption around board y 215–226.
- Stop the "Launch odds, added in order" header from wrapping.
- Left-align `.name-btn` (A5).

### B7. Separation, tabs, filters, header
- Add an explicit separation sentence that names the watchlist rule and the set-aside counts from `DATA.ledger` (today: CEX 42, Bridge 44, Liquid staking 41, plus Wrapper and Wrapped or versioned). Interpolate the counts; do not hardcode them.
- There is no "Set-aside" tab. Put the set-aside count on a **header chip**, not a fourth tab. The three tabs stay Board / Comps / Evidence.
- The "Tokens that trade 128" tab lists `comparables.slice(0, 80)`. Label it **"80 of 128"** (use `80 of ${DATA.counts.traded}`, or whatever the slice and the count actually are).
- Turn the `FARM 96 · MARGINAL 34 · SKIP 73` tally into filter buttons that set `state.verdict`. The default board is currently twelve grey SKIP rows at the top. If you replace the `#verdict` select, update the screenshot harness in the same commit (it currently does `document.getElementById('verdict').value = 'FARM'`).
- Keep a header thesis line and the short function-name labels (`impliedValue()`, `oddsOf()`, `farmPlan()`, `integrity()`). No text addressed to the judge.

## Hard limits (a violation scores 0)
- main.ts: Node 22 stdlib only, no network, no wall clock, no `Math.random`, no `chmodSync`. `Date.parse` of the snapshot's `as_of` / `listed_at` (already in `ageDays`) is fine; do not call `Date.now()`. It runs as uid 65534 with /bot read-only and writes /output. Two runs must be byte-identical under `diff -r`. Stable sort keys only (already `bySlug`). `vendor/makefun-board.ts` stays unchanged.
- board.json: **203 rows**. The only field that may differ from r5 (9bec306) is `farm_steps` (exit sentence, same step count and roles). Every other field must match. Gate: 3–12 steps of 20–600 characters. Integrity on the page: 4–8 steps. After appending the exit sentence, check max length and count on every row.
- No `http://` or `https://` in any dashboard HTML attribute, CSS file, or JS import (the SVG namespace concatenation already in app.js is the existing pattern).
- screenshots/: exactly 3 JPEGs (`1-board.jpg`, `2-detail.jpg`, `3-filtered.jpg`). Gate: at most 512 KiB each, long side at most 1440, short side at least 800. Binding cap is dossier.json ≤ 1.5 MiB (r5 was 1,344,440 B). Capture at 1440×1440, **each ≤ 340 KB, no minimum**. Re-capture with `tools/screenshot.mjs` after the final code change, and after every Part B step. The shots must show exactly what the code renders.
- Dashboard source (dashboard/ files together) ≤ 60 KB, so the judge reads every file whole. dossier.json ≤ 1.5 MiB and byte-identical to what `buildDossier` writes.
- README: update the description only.

## Harness (tools/screenshot.mjs) — update in the same commit as the change
The harness hardcodes all of the following. After each Part B step, run it, and fix the harness in that same commit if a selector or literal moved:
- `[data-dep="10000"]` pressed on the default board
- `th.sorted` / `.th-sort` starting with `Rank` (board) and `Net/hour` (filtered)
- literals `203/203 recomputed` and `Ledger 758/758` — change these to the interpolated values (conflict with A6)
- `.back`, `#verdict`, `td.pick input`, `.expand`, `#compare`, `.cmp thead th`, text `All in:`
- absence of `All 758 protocols` on tight/filtered views
- hash `metalx-swap`, text `TVL vs market cap`
- `tr.expanded` count: change `>= 3` to 1 or 2 (B5)

## Validate after every change (keep only improvements)
- Kit: `curl -sSL https://make.fun/c/token-radar-01/kit | tar xz -C /tmp`. Snapshot: `/tmp/token-radar-01-kit/input/snapshot.json`.
- `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /tmp/token-radar-01-kit/input/snapshot.json`, twice into two dirs, then `diff -r` must be empty.
- `node tools/gate-check.mjs out /tmp/token-radar-01-kit/input/snapshot.json` passes 7/7.
- `node --test tools/test-plan.ts` is green.
- `tools/dom-audit.mjs`: run it in all three harness states (default board, MetalX detail, filtered FARM + net/hour + 1 or 2 expanded plans). Cover `td`, `th`, `button`, `.pill`, `.mini`, `.chip`. Fail when `scrollWidth > clientWidth + 1` (1px tolerance). **This audit must fail on unmodified r5** (9bec306) as a control, before you start fixing, because r5 clips the implied column, the MARGINAL pill and wrapped names.
- Compare a fresh board.json to r5's: only `farm_steps` may differ.
- Report bytes for the dashboard source, each screenshot and the dossier.

## Anti-churn fail-safe (mandatory)
At most 3 optimisation attempts on Part B, or stop after 2 consecutive attempts that do not improve the checks above or the screenshots. Then stop, commit the best fully validated version, push r6, and report. Never leave r6 on an unvalidated commit.

## Bottleneck check-in (mandatory)
If you hit a wall (a gate you can't pass, the source won't fit in 60 KB, a screenshot won't stay ≤340 KB, the dossier would exceed 1.5 MiB, determinism breaks, or a model change would alter ranks or implied values) after 1–2 tries, stop. Commit the last good state and report the blocker clearly instead of looping.

## Report at the end
The r6 head commit. The Part A items done, each with its test. The Part B items done and any skipped (with why, especially byte-budget skips). Gate output, the determinism `diff -r`, test output, the DOM audit on r5 (must fail) and on r6 (must pass) in all three harness states. Dashboard source bytes and remaining headroom, the 3 screenshot sizes, the dossier size. Confirmation that only `farm_steps` changed in board.json vs 9bec306, with max step length and step-count histogram. Confirmation that `tools/screenshot.mjs` was run after the last Part B change and matches the page.
