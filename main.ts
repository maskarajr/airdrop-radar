// A working token-radar-01 entry (Node 22, standard library only).
//
// The program reads the sealed snapshot from /input/snapshot.json (or --input <file|dir>), scores every
// pre-token protocol with the model in lib/model.ts, writes the ranked board to /output/board.json, and
// copies this repository's dashboard/ and screenshots/ to /output. Last, it writes /output/dossier.json,
// the summary the judge reads, with the vendored make.fun library.
//
// The dashboard is a static page, no framework and no network: dashboard/index.html, dashboard/app.css
// and dashboard/app.js read /output/data.js, which this program writes from the same board. A starting
// point, not a winner: it covers the watchlist, states the model and gives every protocol a farm plan.
// Change the model, the page or the plan; keep the gate's shape.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, farmVerdict, parseSnapshot, positionNet, type BoardRow } from './lib/model.ts';
import boardCsv from './dashboard/board-csv.js';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const stepCounts = board.map(row => row.farm_steps.length);
const accounted = radar.ledger.reduce((sum, segment) => sum + segment.count, 0);
if (accounted !== snapshot.protocols.length) throw new Error(`token radar: ledger accounts for ${accounted} of ${snapshot.protocols.length} protocols`);
// The page opens on radar.default_deposit_usd. Ranks and implied values stay the model's.
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true, mode: 0o755 });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`, { mode: 0o644 });
const deposit = radar.default_deposit_usd, share = radar.settings.default_share;
writeFileSync(join(out, 'board.csv'), boardCsv(board, deposit, share, (r: BoardRow) => {
  const e = positionNet(r.implied_value_usd, r.tvl_usd, deposit, share, r.gas_total_usd, r.fee_rate, r.hold_days, r.work_minutes);
  return [farmVerdict(e.net_usd, e.per_hour_usd), e.net_usd, e.per_hour_usd];
}));
writeFileSync(join(out, 'data.js'), dataScript(radar), { mode: 0o644 });

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true, mode: 0o755 });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    const dest = join(to, name);
    copyFileSync(path, dest);
    copied.push(name);
  }
  return copied;
}

const dashboard = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
const jpgs = shots.filter((name) => name.endsWith('.jpg') || name.endsWith('.jpeg'));
if (jpgs.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${jpgs.length} jpegs: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }), { mode: 0o644 });

process.stdout.write(
  `token radar: ${accounted}/${snapshot.protocols.length} accounted for; ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early/off-list), ${radar.live_size} traded comps\n` +
    `token radar: default view $${radar.default_deposit_usd} FARM ${radar.view_verdicts.FARM} MARGINAL ${radar.view_verdicts.MARGINAL} SKIP ${radar.view_verdicts.SKIP}\n` +
    `token radar: ${radar.counts.watchlist_in_fit}/${radar.counts.watchlist} watchlist inside the odds fit; ${radar.odds.model}, even/odd Brier ${radar.odds.brier.toFixed(3)} vs ${radar.odds.base_brier.toFixed(3)} base, five-fold ${radar.odds.fold_brier.toFixed(3)}; plans run ${Math.min(...stepCounts)}–${Math.max(...stepCounts)} steps\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (${dashboard.length} files), ${join(out, 'screenshots')} (${jpgs.length} jpegs) and ${join(out, 'dossier.json')}\n`,
);
