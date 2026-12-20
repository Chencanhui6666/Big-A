import test from 'node:test';
import assert from 'node:assert/strict';
import {sessionsFor,settle,heldTrend,markBenchmark,maxDrawdown,executionBlock} from './session-accounting.mjs';
import {mkdtemp,cp,readFile,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const d='2026-09-30', next='2026-10-08',third='2026-10-12';
const dates=sessionsFor({},d);
const bar=date=>({name:'测试',symbol:'600000.SH',timestamp:date+'T15:00:00+08:00',
  open:10,prevClose:10,volume:100,tradeStatus:'Normal',last:10.5});
test('CN holiday, weekend and uncovered dates',()=>{
  assert.equal(dates[dates.indexOf(d)+1],next);
  assert.equal(dates[dates.indexOf(d)+3],third);
  assert.throws(()=>sessionsFor({},'2026-10-01'));
  assert.throws(()=>sessionsFor({},'2027-01-04'));
});
test('no fill on stale, suspended, zero volume or adverse limit opens',()=>{
  const q=bar(d);
  assert.equal(executionBlock(q,'BUY',d),null);
  for(const patch of [{tradeStatus:'Halted'},{volume:0},{name:'ST风险'},{open:11},{limitUp:10}])
    assert.ok(executionBlock({...q,...patch},'BUY',d));
  assert.ok(executionBlock({...q,open:9},'SELL',d));
  assert.ok(executionBlock(q,'SELL',next));
});
test('held symbols require their own dated averages outside shortlist',()=>{
  const q={...bar(d),ma20:11,ma60:12};
  const data={quotes:[],carryQuotes:[q],trendCandidates:[]};
  assert.equal(heldTrend(data,'600000',d),q);
  assert.throws(()=>heldTrend(data,'600000',next));
});
test('strict settlement rejects late substitution, retains valid legs and repairs old flags',()=>{
  const s={signalDate:d,code:'600000',entryPrice:8,entryTimestamp:bar(third).timestamp,
    threeDayReturn:99,threeDayCloseTimestamp:bar(third).timestamp};
  const late=settle(s,dates,third,()=>bar(third));
  assert.equal(late.status,'PENDING_MISSING_QUOTE');
  assert.equal(late.threeDayReturn,null);
  const first=settle(late,dates,next,()=>bar(next));
  assert.equal(first.oneDayReturn,5);
  const missing=settle(first,dates,third,()=>null);
  assert.equal(missing.oneDayReturn,5);
  assert.equal(missing.threeDayReturn,null);
  const complete=settle(missing,dates,third,()=>({...bar(third),last:11}));
  assert.equal(complete.threeDayReturn,10);
  assert.deepEqual(settle({...complete,status:'PENDING_MISSING_QUOTE'},dates,third,()=>null),complete);
});
test('real benchmark ignores synthetic values, drawdown persists after recovery',()=>{
  const first=markBenchmark([{benchmark:123}],{...bar(d),close:100},d);
  assert.equal(markBenchmark([first],{...bar(next),close:95},next).benchmark,.95);
  assert.throws(()=>markBenchmark([],{...bar(d),close:100},next));
  assert.equal(maxDrawdown([100,80,120].map(totalAsset=>({totalAsset})),100),-20);
});
test('isolated real batch rebuild preserves account, corrects stale review flags and never publishes to project',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'phase1-'));
  try {
    for (const folder of ['scripts','public/data','provider-data']) await cp(folder,join(dir,folder),{recursive:true});
    const json=async path=>JSON.parse(await readFile(join(dir,path),'utf8'));
    const manifest=await json('public/data/manifest.json');
    const input=await json('provider-data/longbridge-latest.json');
    assert.equal(input.quoteTimestamp.slice(0,10),manifest.tradeDate);
    const run=async()=>{
      execFileSync(process.execPath,['scripts/run-pipeline.mjs','--provider-input=provider-data/longbridge-latest.json','--as-of='+manifest.asOf],{cwd:dir});
      return (await json('public/data/latest/portfolio.json')).accounts[0];
    };
    const first=await run();
    assert.deepEqual(await run(),first);
    assert.equal(first.nav.at(-1).benchmarkClose,input.marketRegime.close);
    const review=(await json('public/data/latest/review.json')).dailySignalReview;
    assert(!review.signals.some(s=>s.status.startsWith('PENDING') && s.oneDayReturn!=null && s.threeDayReturn!=null));
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
});
