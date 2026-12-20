import config from './paper-accounts.json' with {type:'json'};

export function openingAccounts() {
  return config.profiles.map(profile => ({
    ...profile, type:'MODEL', enabled:true, initialCapital:config.initialCapital,
    cash:config.initialCapital, positions:[], nav:[], tradeHistory:[], nextPlan:null,
    todayOrders:[], todayTrades:[], recoveredOrders:[], recoveredTrades:[],
    summary:{totalAsset:config.initialCapital, cash:config.initialCapital, positionRate:0,
      dailyPnl:0, positionDailyPnl:0, cumulativeReturn:0, maxDrawdown:0,
      winRate:null, payoffRatio:null, closedTrades:0},
  }));
}

// Realized P&L uses both actual fills and both fees. Positions exit in full.
export function closeStats(trades) {
  const entries = new Map();
  let wins=0, losses=0, profit=0, loss=0, closedTrades=0;
  for (const t of trades) {
    const amount = Math.round(t.price*100)*t.shares;
    const fee = Math.round(t.fees*100);
    if (t.side==='BUY') {
      if (entries.has(t.code)) throw Error('Unexpected duplicate entry '+t.code);
      entries.set(t.code,{shares:t.shares,cost:amount+fee});
      continue;
    }
    const entry = entries.get(t.code);
    if (!entry || entry.shares!==t.shares || t.side!=='SELL') throw Error('Unmatched exit '+t.id);
    const net = amount-fee-entry.cost;
    t.realizedPnl = net/100;
    entries.delete(t.code);
    closedTrades++;
    if (net>0) { wins++; profit+=net; }
    if (net<0) { losses++; loss-=net; }
  }
  return {closedTrades, wins, losses,
    winRate:closedTrades ? +(100*wins/closedTrades).toFixed(2) : null,
    payoffRatio:wins && losses ? +((profit/wins)/(loss/losses)).toFixed(2) : null};
}

export function runParallel(previous, meta, simulate, reset=false) {
  if (meta.mode!=='real' || meta.provider!=='longbridge') throw Error('Real Longbridge batch required');
  const continuing = !reset && previous?.experiment?.id===config.id;
  const accounts = continuing ? previous.accounts : openingAccounts();
  const startedOn = continuing ? previous.experiment.startedOn : meta.tradeDate;
  const models = config.profiles.map(profile => {
    const matches = accounts.filter(a=>a.accountId===profile.accountId);
    const prior = matches[0];
    if (matches.length!==1 || prior.lane!==profile.lane || prior.initialCapital!==config.initialCapital ||
        (continuing && prior.nav.at(-1)?.date!==previous.meta.tradeDate))
      throw Error('Incomplete parallel account '+profile.lane);
    const account = simulate({accounts:[prior]},profile);
    if (account.accountId!==profile.accountId) throw Error('Wrong account '+profile.lane);
    Object.assign(account,profile);
    const scoped = item => ({...item,accountId:profile.accountId});
    for (const key of ['tradeHistory','todayOrders','recoveredOrders'])
      account[key]=account[key].map(scoped);
    account.nextPlan.orders=account.nextPlan.orders.map(scoped);
    Object.assign(account.summary,closeStats(account.tradeHistory));
    const byId=new Map(account.tradeHistory.map(t=>[t.id,t]));
    for (const key of ['todayTrades','recoveredTrades'])
      account[key]=account[key].map(t=>byId.get(t.id));
    const nav=account.nav, s=account.summary;
    const base=nav.filter(n=>n.date<meta.tradeDate).at(-1)?.totalAsset??account.initialCapital;
    const positionPnl=account.positions.reduce((sum,p)=>sum+p.dailyPnl,0);
    if (prior.nav.at(-1)?.date===meta.tradeDate) {
      const fingerprint = a=>JSON.stringify([a.cash,a.positions.map(p=>[p.code,p.shares]),
        a.todayOrders.map(o=>[o.id,o.status]),a.tradeHistory.map(t=>[t.id,t.price,t.shares,t.fees])]);
      if (fingerprint(prior)!==fingerprint(account)) throw Error('Changed same-day ledger '+profile.lane);
    }
    if (nav.at(-1)?.date!==meta.tradeDate ||
        nav.at(-1).totalAsset!==s.totalAsset || account.nextPlan.generatedAt!==meta.asOf ||
        !Number.isFinite(s.totalAsset) || !Number.isFinite(positionPnl) ||
        Math.abs(s.dailyPnl-(s.totalAsset-base))>.005 || Math.abs(s.positionDailyPnl-positionPnl)>.005 ||
        account.todayTrades.some(t=>!t) || account.todayOrders.some(o=>o.status==='PENDING') ||
        (prior.nextPlan?.executeOn===meta.tradeDate && prior.nextPlan.orders.some(plan=>
          !account.todayOrders.some(o=>o.code===plan.code && o.side===plan.side))))
      throw Error('Invalid parallel account mark '+profile.lane);
    return account;
  });
  return {models,experiment:{id:config.id,startedOn,initialCapital:config.initialCapital}};
}
