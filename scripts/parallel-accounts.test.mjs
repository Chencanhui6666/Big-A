import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import calendar from './cn-sessions.json' with {type:'json'};
import config from './paper-accounts.json' with {type:'json'};
import { openingAccounts, closeStats } from './parallel-accounts.mjs';

test('independent starting capital, no made-up ratios, full round-trip fees',()=>{
  const [a,d,e]=openingAccounts();
  a.positions.push({});
  a.cash=0;
  assert.equal(d.cash,1e6);
  assert.equal(e.positions.length,0);
  assert.equal(closeStats([]).winRate,null);
  const trade=(side,price)=>({side,price,code:'600000',shares:100,fees:5});
  const ledger=[trade('BUY',10),trade('SELL',12)];
  assert.equal(closeStats(ledger).payoffRatio,null);
  ledger.push(trade('BUY',10),trade('SELL',9.15));
  const stats=closeStats(ledger);
  assert.equal(stats.winRate,50);
  assert.equal(stats.payoffRatio,2);
  assert.equal(ledger[3].realizedPnl,-95);
});

test('isolated pipeline: common entries, separate exits, carry union, same-day replay',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'ade-test-'));
  try {
    await cp('scripts',join(dir,'scripts'),{recursive:true});
    const put=(path,obj)=>writeFile(join(dir,path),JSON.stringify(obj));
    const read=async path=>JSON.parse(await readFile(join(dir,path),'utf8'));
    // Test-only fixture. Move the opening date into the bundled calendar.
    await put('scripts/paper-accounts.json',{...config,afterTradeDate:'2026-10-01'});
    const dates=calendar.sessions.filter(d=>d>'2026-10-01').slice(0,23);
    const input=JSON.parse(await readFile('provider-data/longbridge-latest.json','utf8'));
    const run=async i=>{
      const date=dates[i],timestamp=date+'T15:00:00+08:00';
      const quotes=input.quotes.map((q,j)=>({...q,timestamp,open:i>1&&j===1?10.5:10,last:i>0&&j===1?10.5:10,
        prevClose:i>1&&j===1?10.5:10,high:10.6,low:9.9,ma20:9.5,ma60:9,ma20Slope5:1,historyBars:61,
        atr20Pct:2,ret1:1,ret20:12,volRatio:1,signalDirection:'neutral',trendEfficiency:.6,
        averageTurnover20:5e8,tradeStatus:'Normal'}));
      await put('fixture.json',{...input,quotes,quoteTimestamp:timestamp,capturedAt:timestamp,
        marketRegime:{...input.marketRegime,timestamp},carryQuotes:quotes.slice(0,2),
        trendCandidates:i===0?quotes.slice(0,2):[]});
      execFileSync(process.execPath,['scripts/run-pipeline.mjs','--provider-input=fixture.json','--as-of='+timestamp],{cwd:dir});
      return (await read('public/data/latest/portfolio.json')).accounts.filter(a=>a.lane);
    };
    const counts=accounts=>accounts.map(a=>a.positions.length);
    const opening=await run(0);
    assert.deepEqual(opening.map(a=>a.nextPlan.orders.length),[2,2,2]);
    const filled=await run(1);
    assert.deepEqual(counts(filled),[2,2,2]);
    assert.deepEqual(await run(1),filled);
    for(let i=2;i<=22;i++){
      const accounts=await run(i);
      if(i===7) {
        assert.deepEqual(counts(accounts),[1,1,2]);
        assert.deepEqual(await run(i),accounts);
      }
      if(i===12) assert.deepEqual(counts(accounts),[0,1,2]);
      if(i===17) {
        assert.deepEqual(counts(accounts),[0,0,2]);
        const carry=JSON.parse(execFileSync(process.execPath,['scripts/prepare-carry-symbols.mjs'],{cwd:dir}));
        for (const p of accounts[2].positions) assert(carry.symbols.some(s=>s.code===p.code&&s.sources.includes('open-position')));
      }
      if(i===22) {
        assert.deepEqual(counts(accounts),[0,0,0]);
        for(const a of accounts) {
          assert.equal(a.tradeHistory.length,4);
          assert.equal(a.summary.winRate,50);
          assert(a.summary.payoffRatio>0);
          assert(a.tradeHistory.every(t=>t.accountId===a.accountId));
          assert.equal(a.nav.length,23);
        }
      }
    }
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
});
