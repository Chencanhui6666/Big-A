import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import calendar from './cn-sessions.json' with {type:'json'};
import {settle} from './session-accounting.mjs';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataRoot = join(projectRoot, 'public', 'data');

async function readJson(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; }
}

const manifest = await readJson(join(dataRoot, 'manifest.json'));
if (!manifest?.files?.portfolio || !manifest?.files?.review) {
  console.log(JSON.stringify({ generatedAt: new Date().toISOString(), symbols: [], reason: 'no-complete-latest-batch' }, null, 2));
  process.exit(0);
}

const batchRoot = join(dataRoot, manifest.path);
const [portfolio, review] = await Promise.all([
  readJson(join(batchRoot, manifest.files.portfolio)),
  readJson(join(batchRoot, manifest.files.review)),
]);
const symbols = new Map();
const add = (code, source) => {
  if (!code) return;
  const normalized = String(code).split('.')[0];
  const previous = symbols.get(normalized) ?? new Set();
  previous.add(source); symbols.set(normalized, previous);
};

const models = portfolio?.accounts?.filter(account=>account.enabled && account.type==='MODEL') ?? [];
const historical = new Map();
function request(code,date) {
  if (date && date<=manifest.tradeDate) historical.set(code+date,{code,tradeDate:date});
}
for (const model of models) {
  for (const position of model.positions ?? []) add(position.code, 'open-position');
  for (const order of model.nextPlan?.orders ?? []) add(order.code, 'next-session-plan');
}
for (const signal of review?.dailySignalReview?.signals ?? []) {
  if (signal.status?.startsWith('PENDING') || signal.threeDayReturn==null) add(signal.code,'signal-settlement');
  const checked=settle(signal,calendar.sessions,manifest.tradeDate,()=>null);
  const start=calendar.sessions.indexOf(signal.signalDate);
  if (start<0) continue;
  if (checked.oneDayReturn==null) request(signal.code,calendar.sessions[start+1]);
  if (checked.threeDayReturn==null) request(signal.code,calendar.sessions[start+3]);
  if (checked.tradingDaysElapsed<3 && checked.threeDayReturn==null) add(signal.code,'signal-settlement');
}

console.log(JSON.stringify({
  generatedAt: new Date().toISOString(),
  latestSnapshotId: manifest.snapshotId,
  symbols: [...symbols].sort(([a], [b]) => a.localeCompare(b)).map(([code, sources]) => ({ code, sources: [...sources].sort() })),
  historicalExecutionQuotes:[...historical.values()],
  instructions: 'Fetch timestamped Longbridge carryQuotes for every symbol. Include current adjusted ma20, ma60 and atr20Pct for positions and planned buys even outside the shortlist. Supply exact historicalExecutionQuotes for overdue date/code pairs when available, including gaps since the last batch. Include tradeStatus, prevClose, volume and exchange limitUp/limitDown when available. Supply tradingDays from Longbridge CN covering signal history through the next session beyond the bundled calendar.',
}, null, 2));
