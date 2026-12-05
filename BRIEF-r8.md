# BRIEF r8: token-radar-01 entry, round r8 (standalone)

You are building round r8 of our entry to make.fun's `token-radar-01` bounty in this repository (github.com/maskarajr/airdrop-radar). This file is your whole brief. Work only on branch `r8` (cut from 9e95e13; it holds the r7b entry). Commit and push to `r8` only. Never touch `main` or `r6`. Never force-push, merge, open a PR, or submit anything to make.fun. Write all code yourself in this session: do not paste code from other entries, sites or repos.
Transcript gate: the submission bundles this session's transcripts, and `main.ts` must contain lines you authored in this session (the model.js import wiring counts; deletions do not). Create and edit every file with your edit tools, never with heredocs, `cp`, or scripts that write source files. You need Chrome for the shots and the audit: set `CHROME` to its path (see `tools/screenshot.mjs`).

## 1. What is scored
- Hard gate (7 checks): dashboard files, board file, sorted by value, watchlist coverage, farm steps, screenshots, dossier matches. `tools/gate-check.mjs` re-implements it.
- Then an AI judge compares two entries pairwise. It sees 3 screenshots (board, one protocol's detail view, a filtered view) and the text of the `dashboard/` files only (first 64 KB). It never sees `lib/`, `main.ts` or data.js.
- Criteria, in order:
  1. A working radar: covers the watchlist, ranks pre-token protocols by an implied value it states, and the screenshots and code agree.
  2. The value model: follows from the snapshot's TVL, 7-day growth and time with no token, and separates traded tokens from those still to come.
  3. Farm plans: concrete steps with cost and time.
  4. The page: sortable, filterable, readable at a glance, with a detail view.
  5. It looks made.
  The first criterion that differs decides, unless a later one differs by much more. The margin runs 1 to 5, and the margin is the score.
- Our r7b won every game but mostly at margin 3 (80 calls over two rounds: 53 at 3, 23 at 4, 4 at 5). All four margin-5 calls were against the weakest house anchor. Polish words ("polish", "palette", "cleaner") show up at the same rate (about 36%) in margin-3 and margin-4 calls, so "the house wins polish" is a hypothesis about what holds the margin down, not a measured finding. The top entries put verifiable evidence on the cover, and their model code sits inside the dashboard source the judge reads.
- r8 goal: margin 5 on every call. Test the hypothesis: win criteria 4 and 5 outright, and make criteria 1–2 verifiable from the dashboard source.

## 2. Hard constraints (all must hold at the end)
- Program: Node 22 stdlib, `node main.ts`, no network, 1 CPU, 1 GB, 120 s. Two runs must write byte-identical output: no Date.now, no Math.random, stable sorts with a slug tie-break. Seeded randomness uses only mulberry32.
- Gates 7/7. The board keeps all 40 watchlist slugs and the set-aside rules and ledger. Rank = implied value, descending.
- Dossier ≤ 1.5 MiB. Exactly 3 screenshots (`1-board.jpg`, `2-detail.jpg`, `3-filtered.jpg`), 1440×1440 JPEG, 300,000–340,000 B each.
- `dashboard/` total ≤ 64,000 file bytes (now 58,462). The kit's dossier text is 58,728 B today (a fourth file adds about 80 B of headers) and its cap is 65,536 B. The files are concatenated in path order (app.css, app.js, index.html, model.js), so model.js is LAST and an overflow would truncate the model first. The dossier text must have no truncation line. No minifying, no external fonts, and no http(s) URL in any attribute, CSS or import.
- Byte budget (estimate 63.5–66 KB if nothing is cut, so you must cut): deletable cell code about 1.3 KB (yearBand 218 B, growthBand 216, tvlBand 184, cellRate 168, oddsOf 384, CELLS about 120; `carryOf` stays), termTable 1,988 B, model.js realistic 5.5–7 KB, cover and evidence tables +4–5 KB, CSV +about 600 B. Measure after every step.
- Cut in this order when bytes are short: (1) Lever 4 (already cut: do not build it), (2) the reliability table (Evidence only), (3) the never-ranked list, (4) CSV. Build CSV last and only if bytes remain once model.js is done.
- Every number on screen comes from DATA. No literal counts, metrics or coefficients in app.js, model.js, tests or shots. Coefficients are stored at full precision and rounded only for display.
- The integrity checks stay exact and data-driven. The page must recompute every ranked row and match DATA. A screen with no code behind it counts for nothing.

## 3. Get the data and run
- Kit: `curl -sSL https://make.fun/c/token-radar-01/kit | tar xz -C /tmp`. Snapshot: `/tmp/token-radar-01-kit/input/snapshot.json` (758 protocols, as_of 2026-11-14).
- Run: `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot>`. Run twice into two dirs; `diff -r` must be empty.
- `node tools/gate-check.mjs out <snapshot>` must pass 7/7. `node --test tools/test-plan.ts` must be green.
- Screenshots: `tools/screenshot.mjs` with `tools/states.mjs`. Audit: `node tools/dom-audit.mjs out <snapshot>`.

## 4. Lever 2 first: one model file (dashboard/model.js)
- Create `dashboard/model.js`, the ONLY place the value fit, the odds fit, the held-out tests and the implied value are computed. Write it as a plain classic script (no ES module syntax) that sets `globalThis.RadarModel` (and `module.exports` when present).
- `main.ts` loads it (e.g. `createRequire(import.meta.url)`; do not add a package.json) to build board.json and DATA. `index.html` adds `<script src="model.js"></script>` before `app.js` (the page already loads `../data.js`). Classic script, no ESM, no package.json. Delete the duplicated math from `lib/model.ts` and `lib/heldout.ts`. Farm economics and plans stay in lib (the DOM audit's oracle imports `buildFarmSteps` from there).
- DATA carries what the page needs to refit: per protocol `slug`, `category`, `tvl_usd`, `change_7d`, `listed_at`, `mcap_usd`, token flag and age_days, plus every fitted coefficient, threshold and metric (data.js does not count toward the 64 KB).
- On load the page refits the value fit and the final odds model from DATA's protocols. It recomputes implied value for all ranked rows and shows a chip like "refitted in this page: N of N rows equal the board".
- A seal: main.ts computes a 32-bit FNV-1a hash over the canonical JSON of the ranked rows (slug, rank, implied value) and stores it. The page recomputes it and shows "seal <hex> = board" only when they match.
- The expensive keep-rule (§5 M2) runs in main.ts through model.js and is stored in DATA. The page shows it but does not rerun it (the refit itself must stay under 300 ms). Set `window.RADAR_READY = true` after the refit and the chips render; `tools/states.mjs` waits on it instead of fixed sleeps.
- Determinism, so Node and the browser agree to the bit: one summation order everywhere, no `**` and no `Math.pow`, no `localeCompare`, integer `age_days` taken from DATA (no `Date` parsing in model.js), `Math.round` only at the very end. FNV-1a uses `Math.imul` and `>>> 0` over the string's char codes. The audit's refit-chip check stays required (it is the browser-parity test).

## 5. Lever 3: honest value and odds evidence
M1. Value fit (unchanged in kind): log-log OLS of market cap on TVL over the priced comps (tokens that trade, mcap > 0; 128 rows).
  - Tests: leave-one-out (LOO), and a time split with this exact cut: take the dated rows, sort by (`listed_at`, `slug`) comparing with code-unit `<` (never `localeCompare`), cut = d[floor(0.7·n) − 1] (n = dated rows). Train = rows with `listed_at` ≤ cut plus undated rows; test = the newer dated rows. Other fractions give different numbers (0.75 → ×3.11, 0.8 → ×4.07), so the stop rule would trip on a wrong cut.
  - Expected (check within 0.01): median miss ×3.40 LOO and ×3.18 time split (cutoff 2025-01-29, 99 train / 29 test). The flat elasticity-1 baseline is ×4.77 LOO.
M2. Keep-rule, used for both fits. A candidate term is kept only if its gain beats the 95th percentile of the gains from 60 seeded noise columns, on BOTH of that fit's tests.
  - Noise columns: mulberry32(seed), column-major (column c, then rows in slug order), z = sqrt(-2·ln(max(u1, 1e-12)))·cos(2π·u2).
  - Seeds: 20261205 for odds and 20261205+99 for value.
  - For the category term, the control is instead the category labels shuffled by Fisher–Yates (i from n−1 down to 1, j = floor(u·(i+1))) with seed 20261205+1+k, for k = 0..59.
  - Store each step's gain and threshold.
  - Value candidates, added to log TVL one at a time, plain OLS: family dummies, 7-day growth, age. Expected: none kept.
M3. FINAL odds model. Population: every protocol with TVL > 0. y = 1 when `gecko_id` or `symbol` is set.
  - Terms are tested in this order: age, TVL, 7-day growth, category.
  - z = intercept + b_age·ln(1 + age_days/365) + b_missing·[age unknown] + category effect. For age unknown the ln term is 0. An unseen or null category ('Uncategorized') gets effect 0.
  - P = 1/(1 + exp(−z)). Use one `logitOf` with this exact expression order in model.js, so the page and main.ts share it.
  - Fit by IRLS (Newton): at most 50 iterations, stop when the largest step is < 1e-9. Ridge 4 on the category dummies (one per category, no reference level), 1e-3 on the other terms.
  - Tests: 10-fold (fold = row index mod 10, rows in slug order), and the "age extrapolation test": train and test use the same exact cut as M1 (sorted by (`listed_at`, `slug`), cut = d[floor(0.7·n) − 1]; train = at or before the cut plus undated).
  - Expected keep-rule outcome: age kept, TVL not kept, 7-day growth not kept, category kept. If the kept set differs, or any expected number below is off by > 0.002, stop and report (bottleneck check-in).
  - 7-day growth is a fraction: clamp(change_7d, −30, 60)/100.
M4. Keep the 7-day carry in the launch value: launch = exp(value fit) × (1 + clamp((change_7d − snapshot median)/100, −25%, 25%)); the "snapshot median" is `DATA.median_change_7d` (stored by main.ts, read by the page, never recomputed differently). Label it everywhere as "assumption, clamp ±25%, tested": growth failed as a fitted value term, so the carry is a stated assumption, not a fit.
  - implied = launch × P. The detail view states both parts.
M5. Sign stability: 100 bootstrap refits of the final odds model (rows drawn with mulberry32(20261205+500)). Store, per kept term, the share of refits where its sign holds. Show it as one cell per term (not a table).
M6. Range honesty at two levels. Take P10/P25/P75/P90 of the value fit's LOO residuals, giving per-row P25–P75 and P10–P90 bands carried through carry × P. Store coverage on LOO (nested) and on the time split. Expected: about 49% / 80% on LOO and 52% / 76% on the time split.
  - The rank range keeps the existing 80 residual-resample draws, and they price rows with the model.js odds (no second odds path). Label it "residual-resample draws, no refit, odds held fixed", never "bootstrap".
M7. Honest metrics: store and show them. Never claim the board's odds are "fixed".
  - 10-fold Brier of the same out-of-fold predictions on three row sets, old cells vs new fit:
    - all rows: .2074 → .1961;
    - board-eligible (all rows minus the pre-token rows the set-aside rules drop): .1922 → .1904;
    - rankable (no excluded category, no wrapped or versioned name): .1976 → .1970.
    The page says the gain on rankable rows is within noise. Keep that line and the ECE .20 line on the Evidence tab only. On the cover show the noise-cleared keep-rule (terms kept vs tried, with the printed threshold).
  - Age extrapolation test: Brier .2958 → .2500. Show the new fit's AUC (about .64) alone; if you also show the old cells' AUC, label it ".48 (cells cannot extrapolate: no train rows under 415 days)". The new fit under-predicts: mean P about .14 against 34% of newer listings recording a token (ECE about .20). Show the train and test base rates, mean P, ECE and a 5-bin reliability table on Evidence, from DATA. Say that P is a low estimate for recent listings.
  - Show 7-day growth as a tested odds term with its fitted sign, and the caveat that for traded protocols the 7-day TVL change is measured after the token exists, so the sign is not a cause.
  - "Record behind the odds" table, from DATA counts: years listed (under 1, 1–2, 2–3, 3+, unknown) → peers, and the share recording a token.

## 6. Lever 1: shot-1 redesign (in our own words; principles only)
Shot 1 is the cover. Top to bottom, inside 1440×1440:
1. A slim header: name, snapshot date, and the chips "refitted in this page" and seal. One line under it: what is ranked and how ("N no-token protocols ranked by implied value = launch value × launch odds").
2. Six stat cards, each with its comparison:
   - value miss vs flat;
   - range honesty at the two levels;
   - odds Brier vs base rate;
   - terms kept vs tried (value · odds);
   - worth farming at the default ticket;
   - watchlist ranked N/N.
3. The formula line with fitted numbers rendered from DATA, with the carry labelled as an assumption.
4. Protocol accounting: one stacked bar and legend in which all 758 protocols fall into exactly one group (ranked watchlist, ranked early, priced comp, records a token with no usable cap, and each set-aside rule). Then "Never ranked, however large:" naming the largest set-aside protocols with their TVL, from DATA.
5. One evidence block in three columns:
   - value terms (kept / tested, not kept, with both tests and the noise threshold);
   - odds terms (the same, plus sign stability as one cell per term);
   - range honesty and the honest-metrics line.
   Compact tables, not prose.
6. The board, opening on All and sorted by rank from #1 (change `fresh()` at app.js:9 and the tight-FARM special case near app.js:946; Reset restores All; fix the index.html title that says "farm the default $10k view"), with the sandbox controls (ticket, drop share, Reset), the verdict tally, search, and category filter (CSV only if bytes remain, see §2).
   - Columns: rank with its rank range, protocol with a watchlist/early badge and chains, TVL, 7d, no-token age, odds bar, value if it launches, implied with a small P25–P75 range bar, verdict pill with net, net/hour.
   - At least 13 full rows (or cap the name width so rows stay one line), first row top ≤ 820 px.

Design rules:
- One sans type scale (no serif headline). Tabular numerals. One accent colour plus verdict colours, consistent 8 px spacing, no text walls, no mono one-liners.
- Panels carry their function names (impliedValue(), oddsOf(), ledger(), integrity()) so the source and the screen tie together.
- The Evidence tab holds the full tables, the reliability table and the caveats.

Detail (shot 2), MetalX Swap or the same deep link:
- "How the figure is made": TVL → value fit → carry (assumption) → value if it launches → odds terms for this row (age, category) → P → implied, with P25–P75 and P10–P90.
- The rank range with its label.
- The nearest priced peers with cap/TVL and their ratio to the model.
- The farm verdict grid, and the numbered plan with WHEN · COST · TIME chips.
- No dead gaps.

Filtered (shot 3): FARM verdict, sorted by net/hour, compare 3, exactly one expanded plan, at least 6 rows, collapsed header.

Ranks, verdicts and counts will move. Every caption (FARM tally, "N pay ≥ $25/h at $10k") comes from DATA. Rewrite the `ageMove`/`tvlMove` labels (app.js:64–82): they are built on the deleted bands. After the refit, check that shot 3 still has at least 6 FARM rows and that MetalX Swap on shot 2 still reads well (the deep link may need to change if it falls out of the ranked set).

Lever 4 (chain filter, JSON export) is CUT for r8. Do not build it.

## 7. Tests and harness
- `tools/test-plan.ts`:
  - (a) IRLS on the first 40 odds-population rows in slug order satisfies the optimality (KKT) check ‖Xᵀ(p−y) + λ·b‖∞ < 1e-9 with the same ridge vector λ, or matches a plain gradient-descent fit to 1e-6 (no hard-coded coefficients);
  - (b) the keep-rule drops a noise column;
  - (c) model.js run in Node gives the same implied value for every ranked row as board.json;
  - (d) the seal matches;
  - (e) the existing plan tests stay green.
- `tools/states.mjs`: one state builder shared by `screenshot.mjs` and `dom-audit.mjs`. States: board (All, rank sort), detail, filtered, comps, evidence. Rewrite the FARM asserts (about states.mjs:65–76) and the hard-coded strings (about :78–79 and :113–114). Assert on DATA fields and on aria-pressed, never on hard-coded strings. Wait on `window.RADAR_READY`, not fixed 120–220 ms sleeps.
- `tools/dom-audit.mjs`, rewritten for the new cover:
  - first row ≤ 820 px and ≥ 13 full rows on board;
  - all 6 stat cards present and their numbers equal DATA;
  - the accounting bar's groups sum to 758;
  - the "refitted" chip count equals the ranked rows;
  - the seal chip matches;
  - no text overlap, no clipping (`scrollWidth > clientWidth`) in any state, no panel bottom gap > 60 px on detail;
  - the as-recorded oracle recomputes implied value from DATA through `RadarModel` and matches the screen;
  - dollar amounts in the expanded plan equal the economics.
  The audit must REPORT a FAIL (print it and exit non-zero; never throw) on 9e95e13 (the control), including when `RadarModel` or the seal is missing, and pass on r8. Report both.

## 8. Order of work
1. model.js and the main.ts wiring with test (c). Board parity: the board may change only where M3 changes the odds.
2. The M1–M7 evidence and DATA fields.
3. The cover redesign, detail and filtered views.
4. The harness and audit, then re-capture the shots and look at all three for clipping, overlap and voids.
5. CSV only if bytes remain (§2).
Commit after each green step with a conventional message.

## 9. Verify before the final push
Gates 7/7; tests green; `diff -r` of two runs empty; run time; bytes (dashboard total, each shot, dossier, truncation line absent); audit on the control and on r8; the metric table (M1–M7 actual vs expected); first-row px; main.ts has lines authored in this session.

## 10. Anti-churn
At most 3 optimisation attempts on any change, and stop after 2 consecutive non-improving runs. Then commit the best verified candidate, push r8 and report. Do not tune ridge values, seeds, noise counts or term order to the numbers. The model is fixed above.

## 11. Bottleneck check-in
If a cap, gate, audit or metric check blocks a change after 1–2 tries, stop that change, commit what is green, push, and report the wall with numbers. Do not loop.

## 12. Report
Head commit sha; levers done or skipped (with why); the metric table vs expected; gates, tests, determinism and audit results; bytes; first-row px; the paths of the 3 shots; anything you could not do.
