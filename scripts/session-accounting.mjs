import calendar from './cn-sessions.json' with { type: 'json' };

export function sessionsFor(input, date) {
  const dates = input?.tradingDays ?? calendar.sessions;
  if (!Array.isArray(dates) || dates.some((d,i) => !/^\d{4}-\d\d-\d\d$/.test(d) ||
      [0,6].includes(new Date(d).getUTCDay()) || (i && dates[i-1]>=d)) ||
      !dates.includes(date) || dates.at(-1)<=date) throw Error('Missing CN session or next session: '+date);
  if (input?.tradingDays) {
    const overlap=calendar.sessions.filter(d=>d>=dates[0] && d<=dates.at(-1));
    if (overlap.join()!==dates.filter(d=>d>=calendar.from && d<=calendar.through).join())
      throw Error('CN calendar conflicts with Longbridge sessions');
  }
  return dates;
}

export function sourceDay(q) {
  const ms = Date.parse(q?.timestamp);
  return Number.isFinite(ms) ? new Date(ms+28800000).toISOString().slice(0,10) : null;
}

export function executionBlock(q, side, date) {
  if (sourceDay(q)!==date || q?.tradeStatus!=='Normal' ||
      ![q.open,q.volume,q.prevClose].every(x=>Number.isFinite(Number(x)) && x>0))
    return '停牌、成交量不足或缺少当日有效交易数据';
  if (side==='BUY' && (!q.name || /ST|退/i.test(q.name) || !/^(60[0135]\d{3}\.SH|00[0123]\d{3}\.SZ)$/.test(q.symbol)))
    return '不符合普通账户范围';
  // Prefer exchange bounds. A daily bar cannot establish auction queue priority.
  const cents = x => Math.round(Number(x)*100);
  const ref = cents(q.prevClose);
  const rate = /ST/i.test(q.name) ? 5 : 10;
  const upper = q.limitUp>0 ? cents(q.limitUp) : Math.round(ref*(100+rate)/100);
  const lower = q.limitDown>0 ? cents(q.limitDown) : Math.round(ref*(100-rate)/100);
  if (side==='BUY' && cents(q.open)>=upper) return '涨停开盘，不假设买入成交';
  if (side==='SELL' && cents(q.open)<=lower) return '跌停开盘，不假设卖出成交';
  return null;
}

export function heldTrend(input, code, date) {
  const row = [...(input.carryQuotes??[]),...input.quotes,...(input.trendCandidates??[])]
    .find(q=>q.symbol.split('.')[0]===code && sourceDay(q)===date && q.ma20>0 && q.ma60>0 && q.last>0);
  if (!row) throw Error('Missing current holding MA20/MA60: '+code);
  return row;
}

export function markBenchmark(nav, regime, date) {
  if (!regime?.symbol || sourceDay(regime)!==date || !Number.isFinite(Number(regime.close)) || !(Number(regime.close)>0))
    throw Error('Missing dated benchmark close');
  const first = nav.find(p=>p.benchmarkSymbol===regime.symbol && p.benchmarkBase>0);
  const benchmarkBase = first?.benchmarkBase ?? Number(regime.close);
  const benchmarkStart = first?.benchmarkStart ?? date;
  return {benchmarkSymbol:regime.symbol,benchmarkTimestamp:regime.timestamp,benchmarkClose:Number(regime.close),
    benchmarkStart,benchmarkBase,benchmark:Number(regime.close)/benchmarkBase};
}

export function maxDrawdown(nav, initial) {
  let peak=initial, worst=0;
  for (const {totalAsset} of nav) {
    peak=Math.max(peak,totalAsset);
    worst=Math.min(worst,100*(totalAsset/peak-1));
  }
  return +worst.toFixed(2);
}

export function settle(signal, dates, date, quoteAt) {
  const start=dates.indexOf(signal.signalDate);
  const elapsed=start<0 ? null : dates.indexOf(date)-start;
  const entry=dates[start+1], third=dates[start+3];
  const result={...signal,tradingDaysElapsed:elapsed};
  delete result.missingReason;
  const valid=(ts,d)=>!!d && sourceDay({timestamp:ts})===d;
  const pending=reason=>Object.assign(result,{status:'PENDING_MISSING_QUOTE',missingReason:reason});
  if (start<0 || elapsed<1 || !valid(signal.entryTimestamp,entry) || !(signal.entryPrice>0)) {
    result.entryPrice=result.entryTimestamp=null;
    result.oneDayReturn=result.threeDayReturn=null;
  }
  for (const [prefix,due,n] of [['oneDay',entry,1],['threeDay',third,3]]) {
    if (elapsed<n || !valid(result[prefix+'CloseTimestamp'],due) || !Number.isFinite(result[prefix+'Return'])) {
      result[prefix+'Return']=result[prefix+'CloseTimestamp']=null;
    }
  }
  if (start<0) return pending('交易日历未覆盖信号日期');
  if (elapsed<1) return {...result,status:'PENDING_NEXT_OPEN'};
  const q=quoteAt(signal.code,entry);
  if (!result.entryPrice && entry && sourceDay(q)===entry && q.open>0 && q.tradeStatus==='Normal') {
    result.entryPrice=Number(q.open);
    result.entryTimestamp=q.timestamp;
    result.entryRule='next-trading-session-open';
  }
  if (!result.entryPrice) return pending('缺少指定开盘价 '+entry);
  for (const [prefix,due,n] of [['oneDay',entry,1],['threeDay',third,3]]) {
    if (elapsed<n || result[prefix+'Return']!=null || !due) continue;
    const bar=quoteAt(signal.code,due);
    if (sourceDay(bar)===due && bar.last>0 && bar.tradeStatus==='Normal') {
      result[prefix+'Return']=+((bar.last/result.entryPrice-1)*100).toFixed(2);
      result[prefix+'CloseTimestamp']=bar.timestamp;
    }
  }
  if (result.oneDayReturn==null) return pending('缺少指定收盘价 '+entry);
  if (elapsed>=3 && result.threeDayReturn==null) return pending('缺少指定收盘价 '+third);
  return {...result,status:elapsed>=3?'SETTLED_3D':'SETTLED_1D'};
}
