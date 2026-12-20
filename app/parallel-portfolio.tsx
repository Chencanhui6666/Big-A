'use client';
import { useState, type ReactNode } from 'react';
import { openingAccounts } from '../scripts/parallel-accounts.mjs';
import config from '../scripts/paper-accounts.json';
import styles from './parallel.module.css';

type Trade = {
  id:string; tradeDate:string; name:string; code:string; side:'BUY'|'SELL';
  price:number; shares:number; fees:number; realizedPnl?:number; reason:string;
};
type Position = {code:string;name:string;shares:number;costPrice:number;lastPrice:number;
  stopLoss:number;holdingDays:number;dailyPnl:number;unrealizedPnl:number};
type Order = Pick<Trade,'name'|'code'|'side'|'reason'> & {
  targetWeight:number;cancelIf?:string;status?:string;rejectReason?:string;
};
type Account = {
  lane:string; name:string; timeStopDays:number|null; maxHoldingDays:number;
  summary:{totalAsset:number;cash:number;dailyPnl:number;positionDailyPnl:number;positionRate:number;
    cumulativeReturn:number;maxDrawdown:number;winRate:number|null;payoffRatio:number|null;closedTrades:number};
  tradeHistory:Trade[]; positions:Position[]; todayOrders:Order[];
  riskState?:{state:string}; nextPlan:null|{executeOn:string;orders:Order[]};
};
type Portfolio = {meta:{snapshotId:string;mode:string};experiment?:{id:string;startedOn:string};accounts:Account[]};
const fmt=(n:number)=>n.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const pct=(n:number|null)=> n==null?'—':fmt(n)+'%';
const color=(n:number)=>n>0?'gain':n<0?'loss':'';
const side=(s:string)=>s==='BUY'?'买入':'卖出';

export default function ParallelPortfolio({data,latest,children}:{data:Portfolio;latest:boolean;children:ReactNode}) {
  const [lane,setLane]=useState('');
  const [direction,setDirection]=useState('');
  const [query,setQuery]=useState('');
  const pending=latest && data.meta.mode==='real' && data.meta.snapshotId===config.anchor && !data.experiment;
  if(!pending && data.experiment?.id!==config.id) return children;
  const models:Account[]=pending?openingAccounts():data.accounts.filter(a=>a.lane);
  const selected=models.filter(a=>!lane || lane===a.lane);
  const trades=selected.flatMap(a=>a.tradeHistory.map(t=>({...t,lane:a.lane})))
    .filter(t=>(!direction||direction===t.side)&&(t.name+t.code).includes(query.trim()))
    .sort((a,b)=>b.tradeDate.localeCompare(a.tradeDate)||a.lane.localeCompare(b.lane));
  const positions=selected.flatMap(a=>a.positions.map(p=>({...p,lane:a.lane})));
  const plans=selected.flatMap(a=>a.nextPlan?.orders.map(o=>({...o,lane:a.lane}))??[]);
  const missed=selected.flatMap(a=>a.todayOrders.filter(o=>o.status!=='FILLED').map(o=>({...o,lane:a.lane})));
  return <div className={styles.board}>
    <div className={styles.heading}><h2>三账户对照</h2>
      <span>{pending?'已初始化 · 等待下一批真实收盘数据':data.experiment?.startedOn+' 起'} · 各 100 万元 · 仅模拟</span>
    </div>
    <div className={styles.cards}>
      {models.map(a=>{
        const s=a.summary;
        return <button type="button" key={a.lane} aria-pressed={lane===a.lane}
          className={styles.card} onClick={()=>setLane(lane===a.lane?'':a.lane)}>
          <span className={styles.title}><b>{a.lane}</b>{a.name}<small>{a.riskState?.state??'待首批'}</small></span>
          <span className={styles.hint}>{a.timeStopDays==null?'无时间止损':a.timeStopDays+' 日收益不足 2% 退出'} · 最长 {a.maxHoldingDays} 日</span>
          <span className={styles.balance}>¥ {fmt(s.totalAsset)}</span>
          <span className={styles.metrics}>
            <span>累计收益率<strong className={color(s.cumulativeReturn)}>{pct(s.cumulativeReturn)}</strong></span>
            <span>最大回撤<strong>{pct(Math.abs(s.maxDrawdown))}</strong></span>
            <span>胜率<strong>{pct(s.winRate)}</strong></span>
            <span>盈亏比<strong>{s.payoffRatio==null?'—':fmt(s.payoffRatio)}</strong></span>
          </span>
          <span className={styles.meta}>仓位 {pct(s.positionRate)} · 持仓 {a.positions.length} 只 · 已平仓 {s.closedTrades} 笔</span>
          <span className={styles.meta}>可用资金 ¥ {fmt(s.cash)}</span>
          <span className={styles.meta}>当日账户 {pending?'—':fmt(s.dailyPnl)} · 持仓 {pending?'—':fmt(s.positionDailyPnl)}</span>
        </button>
      })}
    </div>
    <p className={styles.note}>共用买入评分、止损和趋势退出。胜率按扣费后盈利的平仓笔数计算；盈亏比为平均盈利额除以平均亏损绝对额。样本不足显示 —。账户当日盈亏还包含已平仓损益和费用。</p>
    <div className={styles.heading}><h2>{lane?lane+' 账户':'全部账户'}明细</h2>
      <div className={styles.tabs}>{['','A','D','E'].map(id=><button key={id} aria-pressed={id===lane} onClick={()=>setLane(id)}>{id||'全部'}</button>)}</div>
    </div>
    <section className="panel">
      <div className={styles.heading}><h3>买卖成交 · {trades.length} 笔</h3>
        <div className={styles.filters}>
          <input aria-label="搜索股票" value={query} onChange={e=>setQuery(e.target.value)} placeholder="股票名称或代码"/>
          <select aria-label="交易方向" value={direction} onChange={e=>setDirection(e.target.value)}>
            <option value="">全部方向</option><option value="BUY">买入</option><option value="SELL">卖出</option>
          </select>
        </div>
      </div>
      <div className={styles.scroll}><table>
        <thead><tr>{['账户','日期','股票','方向','股数','成交价','费用','平仓净盈亏','原因'].map(t=><th key={t}>{t}</th>)}</tr></thead>
        <tbody>{trades.map(t=><tr key={t.lane+t.id}>
          <td>{t.lane}</td><td>{t.tradeDate}</td><td>{t.name} {t.code}</td>
          <td className={t.side==='BUY'?'gain':'loss'}>{side(t.side)}</td>
          <td>{t.shares}</td><td>{fmt(t.price)}</td><td>{fmt(t.fees)}</td>
          <td className={color(t.realizedPnl??0)}>{t.realizedPnl==null?'—':fmt(t.realizedPnl)}</td><td>{t.reason}</td>
        </tr>)}</tbody>
      </table></div>
      {!trades.length&&<p className={styles.empty}>{query||direction?'没有符合筛选条件的成交':'暂无成交，信号生成后最早于下一交易日开盘模拟执行。'}</p>}
      {missed.map(o=><p key={o.lane+o.code}>{o.lane} · 今日未成交 · {side(o.side)} {o.name} {o.code} · {o.rejectReason}</p>)}
    </section>
    <section className="panel"><h3>当前持仓 · {positions.length} 项</h3>
      {positions.length?<div className={styles.scroll}><table>
        <thead><tr>{['账户','股票','持股','成本','现价','当日盈亏','浮动盈亏','止损价','交易日'].map(t=><th key={t}>{t}</th>)}</tr></thead>
        <tbody>{positions.map(p=><tr key={p.lane+p.code}><td>{p.lane}</td><td>{p.name} {p.code}</td>
          <td>{p.shares}</td><td>{fmt(p.costPrice)}</td><td>{fmt(p.lastPrice)}</td><td>{fmt(p.dailyPnl)}</td>
          <td>{fmt(p.unrealizedPnl)}</td><td>{fmt(p.stopLoss)}</td><td>{p.holdingDays}</td></tr>)}</tbody>
      </table></div>:<p className={styles.empty}>当前空仓</p>}
    </section>
    <section className="panel"><h3>下一交易日计划 · {selected[0]?.nextPlan?.executeOn??'待生成'}</h3>
      {plans.length?plans.map(o=><article className={styles.plan} key={o.lane+o.code}>
        <b>{o.lane} · {side(o.side)} {o.name} {o.code} · {o.side==='BUY'?'目标仓位 '+pct(o.targetWeight*100):'清仓'}</b>
        <p>{o.reason}</p><p>取消条件：{o.cancelIf}</p>
      </article>):<p className={styles.empty}>{pending?'等待真实收盘信号':'暂无计划订单'}</p>}
    </section>
    {pending&&<details><summary>查看建账前的原始快照</summary>{children}</details>}
  </div>;
}
