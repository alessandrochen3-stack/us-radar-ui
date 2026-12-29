'use strict';

const Daily = (() => {
  const periods = {'1M':21,'3M':63,'6M':126};
  const bucket = (symbol,count=8) => [...symbol].reduce((sum,c)=>sum+c.charCodeAt(0),0)%count;
  const intradayReturns=typeof module==='undefined'?cumulative:require('./prop65.js').cumulative;
  const intradayRequests=new Map();
  const anchor = date => '/anchor '+date;
  const change = (a,b) => a>0 && b>0 ? b/a-1 : null;

  function loneOutliers(rows,peerGroups,{unconfirmed=false,parked=false}={}){
    const peers=new Map((peerGroups??[]).map((group,i)=>[group.industry,{group,rank:i+1}]));
    const confirmed=[],candidates=[];
    let parkedCount=0;
    for(const row of rows){
      const flagged=row.lone_outlier===true;
      const peer=peers.get(row.industry);
      if(!flagged&&!(
        !row.lone_outlier&&row.idio_vrs>=.75&&(row.rvol>=2||row.ret_1d>=6)&&peer&&
        ((Number.isFinite(peer.group.group_med_vrs)&&peer.group.group_med_vrs<=0)||peer.rank>10)
      ))continue;
      if(row.parked&&!parked){parkedCount++;continue}
      if(flagged)confirmed.push(row);
      else candidates.push({...row,unconfirmed:true,smallPeerGroup:peer.group.group_count<5});
    }
    return {rows:unconfirmed?confirmed.concat(candidates):confirmed,candidateCount:candidates.length,parkedCount};
  }

  function stats(prices,market,start){
    const end=Math.max(20,start);
    const returns=series=>Array.from({length:20},(_,i)=>{
      const j=end-20+i;
      return change(series[j],series[j+1]);
    });
    const asset=returns(prices),spy=returns(market);
    if(!asset.every(Number.isFinite))return {};
    const centered=xs=>{
      const mean=xs.reduce((a,b)=>a+b,0)/xs.length;
      return xs.map(x=>x-mean);
    };
    const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
    const x=centered(asset),y=centered(spy);
    const sigma=Math.sqrt(dot(x,x)/19);
    const beta=spy.every(Number.isFinite)&&dot(y,y)>0 ? dot(x,y)/dot(y,y) : null;
    return {sigma,beta};
  }

  function points(prices,market,start,end,mode,visible=prices.slice(start,end+1)){
    const {sigma,beta}=mode==='Raw'?{}:stats(prices,market,start);
    const scale=sigma*Math.sqrt(Math.max(1,end-start));
    return visible.map((price,i)=>{
      const raw=change(prices[start],price);
      if(raw===null||mode==='Raw')return raw;
      if(!(sigma>0))return null;
      if(mode==='Vol')return raw/scale;
      const spy=change(market[start],market[start+i]);
      return spy===null||!Number.isFinite(beta)?null:(raw-beta*spy)/scale;
    });
  }

  const logReturn=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&a>0&&b>0
    ? Math.log(b/a) : null;

  function rSquared(xs,ys){
    const mean=values=>values.reduce((sum,v)=>sum+v,0)/values.length;
    const mx=mean(xs),my=mean(ys);
    let xx=0,yy=0,xy=0;
    for(let i=0;i<xs.length;i++){
      const x=xs[i]-mx,y=ys[i]-my;
      xx+=x*x;
      yy+=y*y;
      xy+=x*y;
    }
    return xx>0&&yy>0 ? Math.min(1,xy*xy/(xx*yy)) : null;
  }

  function autoBenchmark(series,spy,qqq,dates,start,themes){
    if(themes)return {symbol:'SPY',reason:'Auto SPY · Themes default'};
    const fallback={symbol:'SPY',reason:'Auto SPY · Insufficient aligned history'};
    if(start<0||dates[start]<'2026-09-08'||betaMarket(spy,qqq,start)!==qqq)return fallback;
    const group=[],sp=[],qq=[];
    for(let i=start;i>Math.max(0,start-60);i--){
      const s=logReturn(spy[i-1],spy[i]),q=logReturn(qqq[i-1],qqq[i]);
      const members=series.map(({prices})=>logReturn(prices[i-1],prices[i])).filter(Number.isFinite);
      if(s===null||q===null||!members.length)break;
      group.push(members.reduce((sum,r)=>sum+r,0)/members.length);
      sp.push(s);
      qq.push(q);
    }
    if(group.length<20)return fallback;
    const spyR2=rSquared(group,sp),qqqR2=rSquared(group,qq);
    if(spyR2===null||qqqR2===null)return fallback;
    const symbol=qqqR2-spyR2>=.05-1e-12?'QQQ':'SPY';
    const scores=symbol==='QQQ'?[qqqR2,spyR2]:[spyR2,qqqR2];
    return {symbol,reason:'Auto '+symbol+' · R² '+scores.map(r=>r.toFixed(2)).join(' vs ')};
  }

  function jumpProfile(prices,dates,reactions,start,end){
    const history=start<20?[]:prices.slice(start-19,start+1)
      .map((price,i)=>logReturn(prices[start-20+i],price));
    let sigma=0;
    if(history.length===20&&history.every(Number.isFinite)){
      const mean=history.reduce((sum,r)=>sum+r,0)/20;
      sigma=Math.sqrt(history.reduce((sum,r)=>sum+(r-mean)**2,0)/19);
    }
    let sum=0,max=0,pos=0,neg=0,count=0,removed=0,catalyst=false;
    const jumps=[];
    const adjusted=prices.slice(start,end+1).map((price,i)=>{
      const t=start+i, reaction=reactions?.has(dates[t])??false;
      catalyst ||= reaction;
      const r=i>0?logReturn(prices[t-1],price):null;
      const jump=reaction||(r!==null&&sigma>0&&Math.abs(r)>=2.5*sigma);
      jumps.push(jump);
      if(r!==null){
        sum+=r;
        max=Math.max(max,Math.abs(r));
        pos+=Number(r>0);
        neg+=Number(r<0);
        count++;
        if(jump)removed+=r;
      }
      return removed===0||!(price>0)?price:price*Math.exp(-removed);
    });
    const jumpShare=count>=2?max/Math.max(Math.abs(sum),1e-9):null;
    const fipID=count>=2?Math.sign(sum)*(neg-pos)/count:null;
    const badge=catalyst?'PEAD':jumpShare!==null&&jumps.some(Boolean)&&(jumpShare>=.55||fipID>0)?'GAP':null;
    return {jumps,adjusted,jumpShare,fipID,badge};
  }

  function betaMarket(spy,qqq,start){
    // stats needs 20 consecutive returns, including the preceding close.
    const end=Math.max(start,20);
    const window=qqq.slice(end-20,end+1);
    return window.length===21 && window.every(v=>Number.isFinite(v)&&v>0)
      && new Set(window).size>1 ? qqq : spy;
  }

  function extremes(lines,locked,{requireEndpoint=false}={}){
    if(requireEndpoint)lines=lines.filter(line=>Number.isFinite(line.points.at(-1)));
    if(lines.length<=24)return lines;
    const ranked=lines.map(line=>({line,value:line.points.findLast(Number.isFinite)}))
      .filter(({value})=>Number.isFinite(value))
      .sort((a,b)=>b.value-a.value).map(({line})=>line);
    const visible=ranked.length<=24?ranked:ranked.slice(0,12).concat(ranked.slice(-12));
    const extra=lines.find(l=>l.name===locked);
    if(extra&&!visible.includes(extra))visible.push(extra);
    return visible;
  }

  let benchmark;
  function benchmark65(daily,themes){
    const dates=daily?.feed.dates??[];
    const spy=daily?.feed.spy_ohlc.map(c=>c?.[3])??[];
    const qqq=daily?.feed.qqq_ohlc?.map(c=>c?.[3])??[];
    return date=>{
      const start=dates.findLastIndex(day=>day<=date);
      return autoBenchmark(daily?.series??[],spy,qqq,dates,start,themes);
    };
  }

  async function loadDailyBenchmark(data){
    const key=data.trade_date+'-'+data.source_commit;
    if(benchmark?.key!==key){
      benchmark={key,request:fetch('./bench_daily.json?t='+encodeURIComponent(key),{cache:'no-store'})
        .then(r=>r.ok?r.json():null)};
    }
    const feed=await benchmark.request;
    if(feed?.trade_date!==data.trade_date||feed.source_commit!==data.source_commit||
       feed.dates.length!==150||feed.dates.at(-1)!==data.trade_date||feed.spy_ohlc.length!==150)
      throw Error('Benchmark unavailable');
    return feed;
  }

  async function load(names,data,loadExtended,allowMissing=false){
    const [feed,...shards]=await Promise.all([loadDailyBenchmark(data),...names.map(loadExtended)]);
    const series=names.flatMap((name,i)=>{
      const shard=shards[i];
      if(allowMissing&&!shard?.tickers?.[name]?.c)return [];
      if(!shard||shard.dates.length!==150||!shard.dates.every((d,j)=>d===feed.dates[j]))
        throw Error('Daily history unavailable');
      const prices=shard.tickers[name]?.c;
      if(prices?.length!==150)throw Error('Missing daily closes');
      return [{name,prices}];
    });
    return {feed,series};
  }

  const sessionDate65=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'});

  function anchor65(ts){
    if(!Number.isSafeInteger(ts)||ts<=0||ts>253402300799)return null;
    return {ts,from:sessionDate65.format(ts*1000)};
  }

  function deepLink65(search,startParam){
    const params=new URLSearchParams(search);
    const queryFrom=params.get('from')??'';
    const query=params.get('tf')==='65m'&&/^\d+$/.test(queryFrom)
      ? anchor65(Number(queryFrom)):null;
    const start=[params.get('startapp'),startParam]
      .map(value=>typeof value==='string'&&/^65m_(\d+)$/.exec(value))
      .find(match=>match&&anchor65(Number(match[1])));
    const range=query||(start&&anchor65(Number(start[1])));
    return range?{...range,group:params.get('group')}:null;
  }

  function mountAnchor65(parent,index,onApply){
    const range=anchor65(index?.active_anchor_ts);
    if(!range)return;
    const button=document.createElement('button');
    button.type='button';
    button.className='range65-trigger range65-anchor';
    button.textContent='Anchor ('+range.from.slice(5)+')';
    button.onclick=()=>onApply(range);
    parent.append(button);
  }

  function parse65Index(index){
    const symbols=index?.symbols,groups=index?.groups65;
    if(index?.version==null||typeof index.updated_utc!=='string'||
       index.hot_sessions==null||!Array.isArray(index.archive_months)||
       !symbols||typeof symbols!=='object'||Array.isArray(symbols)||!Array.isArray(groups)||
       !Object.values(symbols).every(row=>['PERP','CASH'].includes(row?.src)&&
         Number.isInteger(row.shard)&&row.shard>=0&&row.shard<4)||
       !groups.every(g=>typeof g?.name==='string'&&typeof g.kind==='string'&&
         [g.count,g.perp,g.cash].every(n=>Number.isInteger(n)&&n>=0)&&
         Array.isArray(g.members)&&g.members.every(symbol=>typeof symbol==='string')))return null;
    return index;
  }

  let indexRequest;
  function load65Index(){
    indexRequest??=fetch('./hist65/index.json?t='+Date.now(),{cache:'no-store'})
      .then(response=>response.ok?response.json():null)
      .then(parse65Index).catch(()=>null).then(index=>{
        if(!index)indexRequest=null;
        return index;
      });
    return indexRequest;
  }

  function coverage65(rows,total,index){
    const covered=rows.filter(row=>Object.hasOwn(index.symbols,row.symbol)).length;
    return covered?covered+'/'+total+' · 65m':'';
  }

  function dense65(index,rows,query='',theme=''){
    const daily=new Map(rows.map(row=>[row.symbol,row]));
    return (index?.groups65??[]).filter(group=>group.count>=5).map(group=>({
      ...group,
      rows:group.members.filter(symbol=>Object.hasOwn(index.symbols,symbol)&&
        symbol.includes(query)&&(!theme||daily.get(symbol)?.theme===theme))
        .map(symbol=>daily.get(symbol)??{symbol})
    })).filter(group=>group.rows.length)
      .sort((a,b)=>Number(b.kind==='industry')-Number(a.kind==='industry'));
  }

  function fetch65(path){
    if(!intradayRequests.has(path)){
      const request=fetch(path,{cache:'no-store'}).then(response=>{
        if(!response.ok)throw Error('65m history unavailable');
        return response.json();
      }).catch(error=>{
        intradayRequests.delete(path);
        throw error;
      });
      intradayRequests.set(path,request);
    }
    return intradayRequests.get(path);
  }

  function align65(symbols,feed,shards,shardFor){
    const series=[];
    for(const name of symbols){
      const shard=shards.get(shardFor(name)),row=shard?.tickers?.[name];
      if(!row)continue;
      const indexes=shard.indexes;
      const align=values=>feed.ts.map(ts=>values?.[indexes.get(ts)]??null);
      const close=align(row.c);
      if(close.some(value=>value>0)){
        const {src,gap_pct,sigma_1d,beta_spy,beta_qqq}=row;
        series.push({name,close,open:align(row.o),src,gap_pct,sigma_1d,beta_spy,beta_qqq});
      }
    }
    return series;
  }

  async function load65(names,symbols){
    const shardFor=name=>symbols?.[name]?.shard??bucket(name,4);
    const buckets=[...new Set(names.map(shardFor))];
    const [feed,...shards]=await Promise.all([
      fetch65('./bench_65m.json'),...buckets.map(id=>fetch65('./hist65/'+id+'.json'))
    ]);
    if(!feed.ts?.length||feed.dates?.length!==feed.ts.length||!feed.spy||!feed.qqq)
      throw Error('65m benchmark unavailable');
    const byBucket=new Map(shards.map((shard,i)=>[buckets[i],{
      tickers:shard.tickers,indexes:new Map(shard.ts.map((ts,i)=>[ts,i]))
    }]));
    return {feed,series:align65(names,feed,byBucket,shardFor)};
  }

  function archiveMonths65(index,{from,to},hotFirst){
    if(hotFirst&&from>=hotFirst)return [];
    return [...new Set(index?.archive_months??[])].filter(month=>{
      if(!/^\d{4}-\d{2}$/.test(month)||month<from.slice(0,7)||month>to.slice(0,7)||
         (hotFirst&&month>hotFirst.slice(0,7)))return false;
      const meta=index.archive_meta?.[month];
      return (!meta?.first_date||(meta.first_date<=to&&(!hotFirst||meta.first_date<hotFirst)))&&
        (!meta?.last_date||meta.last_date>=from);
    }).sort();
  }

  function archiveStart65(index){
    const meta=index?.archive_meta??{};
    const dates=[meta.first_date,...Object.entries(meta)
      .filter(([month])=>/^\d{4}-\d{2}$/.test(month))
      .map(([,entry])=>entry?.first_date)];
    for(const month of index?.archive_months??[]){
      if(/^\d{4}-\d{2}$/.test(month))dates.push(month+'-01');
    }
    return dates.filter(date=>typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)).sort()[0]??null;
  }

  function factor65(row,date){
    const factors=row.factorHistory?.findLast(entry=>entry.date<=date);
    if(factors)return factors;
    if(row.hotFirst&&date<row.hotFirst)return {};
    return row;
  }

  function stitch65(hot,archives,names,{from,to,fromTs},symbols){
    const frames=new Map(),assets=new Map(names.map(name=>[name,{bars:new Map(),factors:new Map()}]));
    const columns=['o','h','l','c'];
    function addFeed(feed){
      feed.ts.forEach((ts,i)=>{
        const date=feed.dates[i];
        if(date>=from&&date<=to&&(fromTs==null||ts>=fromTs))frames.set(ts,{date,feed,i});
      });
    }
    for(const {stocks,bench} of archives){
      addFeed(bench);
      for(const [name,asset] of assets){
        const row=stocks.series[name];
        if(!row)continue;
        stocks.ts.forEach((ts,i)=>{
          const date=stocks.dates[i];
          if(date<from||date>to)return;
          const o1=row.o1?.[date]??null,gaps=row.gaps?.[date]??null;
          asset.bars.set(ts,{close:row.c?.[i]??null,open:o1,o1,gaps});
        });
        stocks.factor_dates.forEach((date,i)=>{
          const quote=row.factors?.[i];
          if(Array.isArray(quote))asset.factors.set(date,{
            date,sigma_1d:quote[0],beta_spy:quote[1],beta_qqq:quote[2]
          });
        });
      }
    }
    addFeed(hot.feed);
    const hotRows=new Map(hot.series.map(row=>[row.name,row]));
    const hotIndexes=new Map(hot.feed.ts.map((ts,i)=>[ts,i]));
    const ts=[...frames.keys()].sort((a,b)=>a-b);
    const dates=ts.map(time=>frames.get(time).date);
    function quote(symbol){
      return Object.fromEntries(columns.map(key=>[key,ts.map(time=>{
        const {feed,i}=frames.get(time),row=feed[symbol]??feed[symbol.toUpperCase()];
        return row?.[key]?.[i]??null;
      })]));
    }
    const series=[];
    for(const [name,asset] of assets){
      const live=hotRows.get(name);
      const aligned=ts.map(time=>{
        const i=hotIndexes.get(time);
        if(live&&i!==undefined)return {close:live.close[i],open:live.open[i],o1:live.o1?.[i],gaps:live.gaps?.[i]};
        return asset.bars.get(time);
      });
      const close=aligned.map(bar=>bar?.close??null);
      if(!close.some(value=>value>0))continue;
      series.push({...live,name,close,open:aligned.map(bar=>bar?.open??null),
        o1:aligned.map(bar=>bar?.o1??null),gaps:aligned.map(bar=>bar?.gaps??null),
        src:live?.src??symbols?.[name]?.src,hotFirst:hot.feed.dates[0],
        factorHistory:[...asset.factors.values()].sort((a,b)=>a.date.localeCompare(b.date))
      });
    }
    return {feed:{ts,dates,spy:quote('spy'),qqq:quote('qqq')},series};
  }

  async function load65Range(hot,names,index,window){
    const months=archiveMonths65(index,window,hot.feed.dates[0])
      .filter(month=>!window.anchorMonthOnly||month===window.from.slice(0,7));
    const archives=await Promise.all(months.map(async month=>{
      const [stocks,bench]=await Promise.all([
        fetch65('./hist65_arch/'+month+'.json'),fetch65('./bench_65m_arch/'+month+'.json')
      ]);
      if(!Array.isArray(stocks.ts)||stocks.dates?.length!==stocks.ts.length||!stocks.series||
         !Array.isArray(stocks.factor_dates)||!Array.isArray(bench.ts)||
         bench.dates?.length!==bench.ts.length||!bench.SPY||!bench.QQQ)
        throw Error('65m archive unavailable');
      return {stocks,bench};
    }));
    return stitch65(hot,archives,names,window,index?.symbols);
  }

  function compact65(result){
    const {feed,series}=result;
    const {ts,dates,spy,qqq}=feed;
    const hasQuote=(quote,i)=>['o','h','l','c'].some(key=>Number.isFinite(quote[key][i]));
    // Keep interior gaps. Discard only the empty tail of each ET session.
    let tail=true;
    const indexes=[];
    for(let i=ts.length-1;i>=0;i--){
      if(dates[i]!==dates[i+1])tail=true;
      if(tail)tail=!hasQuote(spy,i)&&!hasQuote(qqq,i)&&!series.some(row=>Number.isFinite(row.close[i]));
      if(!tail)indexes.push(i);
    }
    if(indexes.length===ts.length)return result;
    indexes.reverse();
    const pick=values=>indexes.map(i=>values[i]);
    const quote=row=>Object.fromEntries(['o','h','l','c'].map(key=>[key,pick(row[key])]));
    return {
      feed:{...feed,ts:pick(ts),dates:pick(dates),spy:quote(spy),qqq:quote(qqq)},
      series:series.map(row=>{
        const aligned={...row,open:pick(row.open),close:pick(row.close)};
        for(const key of ['o1','gaps'])if(row[key])aligned[key]=pick(row[key]);
        return aligned;
      })
    };
  }

  function styleLegend(button,name,color,locked,focus){
    const subdued=Boolean(focus&&focus!==name);
    button.classList.toggle('subdued',subdued);
    button.style.color=subdued?'':name===locked?'#91f5ff':color?.startsWith('#')?color:'#9daac0';
  }
  function viewport65(bars,candles,series,{start,end},rth,mode,symbol){
    const window=bars.slice(start,end+1),quotes=candles.slice(start,end+1);
    const horizon=Math.sqrt(Math.max(1,end-start)/6);
    const markets=new Map();
    const lines=series.map(row=>{
      const close=row.close.slice(start,end+1),first=close.findIndex(value=>value>0);
      if(first<0)return {...row,points:close.map(()=>null)};
      const usable=window.slice(first),quotesFromFirst=quotes.slice(first);
      const returns=intradayReturns(usable,row.open.slice(start+first,end+1),close.slice(first),rth);
      if(mode==='β+Vol'&&!markets.has(first)){
        markets.set(first,intradayReturns(usable,quotesFromFirst.map(c=>c?.[0]),quotesFromFirst.map(c=>c?.[3]),rth));
      }
      const factors=factor65(row,window[0].session_date);
      const beta=symbol==='QQQ'?factors.beta_qqq:factors.beta_spy;
      const points=returns.map((value,i)=>{
        if(!Number.isFinite(value)||mode==='Raw')return value;
        if(!(factors.sigma_1d>0))return null;
        if(mode==='β+Vol'){
          const market=markets.get(first)[i];
          if(!Number.isFinite(market)||!Number.isFinite(beta))return null;
          value-=beta*market;
        }
        return value/(factors.sigma_1d*horizon);
      });
      return {...row,points:Array(first).fill(null).concat(points)};
    });
    return {bars:window,candles:quotes,lines};
  }

  const gap65=row=>Number.isFinite(row.gap_pct)
    ? 'Gap '+(row.gap_pct>0?'+':'')+row.gap_pct.toFixed(1)+'%' : '';
  const intradayTime=new Intl.DateTimeFormat('en-GB',{
    timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
  });

  const hotPresets={'3D':18,'5D':30,'10D':60,'15D':90};
  const max65Sessions=45;

  function range65(dates,{from,to},inspect=false){
    const sessions=[...new Set(dates.filter(date=>date>=from&&date<=to))];
    if(sessions.length<=max65Sessions)return {from,to,mode:'65m'};
    if(inspect)return {from:sessions.at(-max65Sessions),to,mode:'65m',clamped:true};
    return {from,to,mode:'Daily'};
  }

  function shiftMonth(month,step){
    const [year,number]=month.split('-').map(Number);
    return new Date(Date.UTC(year,number-1+step,1)).toISOString().slice(0,7);
  }

  function monthsBack(date,months){
    const month=shiftMonth(date.slice(0,7),-months);
    const [year,number]=month.split('-').map(Number);
    const last=new Date(Date.UTC(year,number,0)).getUTCDate();
    return month+'-'+String(Math.min(last,Number(date.slice(8)))).padStart(2,'0');
  }

  function datePicker65(parent,bounds,prepare,onApply,onReset,{
    resetLabel='15D',maxSessions,countSessions
  }={}){
    const trigger=document.createElement('button'),calendar=document.createElement('dialog');
    trigger.className='range65-trigger';
    trigger.setAttribute('aria-haspopup','dialog');
    trigger.setAttribute('aria-label','65m date range');
    calendar.className='range65-calendar';
    calendar.setAttribute('aria-label','65m date range (ET)');
    parent.append(trigger,calendar);
    let current,from,to,month,edge;
    function button(parent,text,click){
      const b=document.createElement('button');
      b.type='button';
      b.textContent=text;
      b.onclick=click;
      parent.append(b);
      return b;
    }
    function draw(focusDate){
      calendar.replaceChildren();
      const boundsNow=bounds();
      const edges=document.createElement('div'),navigation=document.createElement('div');
      edges.className=navigation.className='flex';
      calendar.append(edges,navigation);
      for(const field of ['From','To']){
        const selected=field==='From'?from:to;
        const b=button(edges,field+' '+selected,()=>{edge=field;month=selected.slice(0,7);draw()});
        b.setAttribute('aria-pressed',String(edge===field));
      }
      const prev=button(navigation,'‹',()=>{month=shiftMonth(month,-1);draw()});
      prev.setAttribute('aria-label','Previous month');
      prev.disabled=month<=boundsNow.from.slice(0,7);
      const caption=document.createElement('strong');
      caption.textContent=new Intl.DateTimeFormat('en-US',{month:'long',year:'numeric',timeZone:'UTC'})
        .format(new Date(month+'-01T00:00:00Z'));
      navigation.append(caption);
      const next=button(navigation,'›',()=>{month=shiftMonth(month,1);draw()});
      next.setAttribute('aria-label','Next month');
      next.disabled=month>=boundsNow.to.slice(0,7);
      const grid=document.createElement('div');
      grid.className='range65-grid';
      calendar.append(grid);
      for(const label of ['Su','Mo','Tu','We','Th','Fr','Sa']){
        const day=document.createElement('span');
        day.className='small';
        day.textContent=label;
        grid.append(day);
      }
      const first=new Date(month+'-01T00:00:00Z');
      for(let i=0;i<first.getUTCDay();i++)grid.append(document.createElement('span'));
      const days=new Date(shiftMonth(month,1)+'-01T00:00:00Z');
      days.setUTCDate(0);
      for(let day=1;day<=days.getUTCDate();day++){
        const date=month+'-'+String(day).padStart(2,'0');
        const b=button(grid,day,()=>{
          if(edge==='From'){from=date;if(from>to)to=from;edge='To'}
          else{to=date;if(to<from)from=to}
          draw(date);
        });
        b.dataset.date=date;
        b.setAttribute('aria-label',date);
        if(date>=from&&date<=to)b.dataset.inRange='';
        b.setAttribute('aria-pressed',String(date===from||date===to));
        b.disabled=date<boundsNow.from||date>boundsNow.to;
      }
      const actions=document.createElement('div');
      actions.className='flex range65-actions';
      calendar.append(actions);
      const notice=document.createElement('output');
      notice.className='small';
      notice.setAttribute('role','status');
      notice.hidden=true;
      actions.before(notice);
      button(actions,'Reset ('+resetLabel+')',()=>{calendar.close();onReset()});
      button(actions,'Apply',()=>{
        if(maxSessions!=null&&countSessions?.({from,to})>maxSessions){
          notice.textContent='Select '+maxSessions+' sessions or fewer.';
          notice.hidden=false;
          return;
        }
        calendar.close();
        onApply({from,to});
      });
      if(focusDate)grid.querySelector('[data-date="'+focusDate+'"]')?.focus({preventScroll:true});
    }
    function position(){
      const rect=trigger.getBoundingClientRect();
      const bottom=Math.max(8,Math.min(innerHeight-9,Math.ceil(innerHeight-rect.top+6)));
      calendar.style.bottom=bottom+'px';
      calendar.style.maxHeight=Math.max(1,innerHeight-bottom-8)+'px';
      calendar.style.left=Math.max(8,Math.min(rect.left,innerWidth-calendar.offsetWidth-8))+'px';
    }
    trigger.onclick=async()=>{
      if(!current||trigger.disabled)return;
      trigger.disabled=true;
      try{await prepare()}finally{trigger.disabled=false}
      if(!trigger.isConnected)return;
      ({from,to}=current);
      edge='From';
      month=from.slice(0,7);
      draw();
      const rect=trigger.getBoundingClientRect();
      if(rect.top<360||rect.bottom>innerHeight-8)trigger.scrollIntoView({block:'end',behavior:'instant'});
      calendar.showModal();
      position();
    };
    calendar.onclick=e=>{
      if(e.target!==calendar)return;
      const rect=calendar.getBoundingClientRect();
      if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)calendar.close();
    };
    return range=>{
      current=range;
      trigger.textContent=range.from+' – '+range.to;
    };
  }

  function plot65(panel,controls,title,initial,benchmarkAt,dates,themes){
    const {chart,dateBar,legend}=RadarCanvas.chartRows(panel);
    let engine,view,key,fit,symbol='SPY',rth=true,mode='β+Vol',manual=false;
    let bars,quotes,history,series;
    const returns=segment(controls,['RTH-Only','Total'],value=>{rth=value==='RTH-Only';engine.resetY()});
    const modes=segment(controls,['Raw','Vol','β+Vol'],value=>{mode=value;engine.resetY()});
    const zoom=segment(dateBar,[...Object.keys(hotPresets),...(dates.archive?['1M','3M']:[])],dates.preset);
    const setDates=datePicker65(dateBar,dates.bounds,dates.prepare,dates.apply,()=>dates.preset('15D'));
    mountAnchor65(dateBar,dates.index,dates.anchor);
    const choose=themes?()=>{}:segment(controls,['SPY','QQQ'],value=>{
      symbol=value;
      manual=true;
      engine.resetY();
    });

    function setSeries({feed,series:rows}){
      key=null;
      series=rows;
      bars=feed.ts.map((ts,i)=>{
        const time=intradayTime.format(ts*1000),session_date=feed.dates[i];
        const [hour,minute]=time.split(':').map(Number);
        return {ts:session_date+' '+time,session_date,slot:Math.floor((hour*60+minute-570)/65)};
      });
      quotes=Object.fromEntries(['SPY','QQQ'].map(name=>{
        const {o,h,l,c}=feed[name.toLowerCase()];
        return [name,bars.map((_,i)=>[o[i],h[i],l[i],c[i]])];
      }));
      history=Object.fromEntries(Object.entries(quotes).map(([name,values])=>[name,values.map(c=>c[3])]));
      legend.replaceChildren();
      for(const row of series){
        const button=document.createElement('button'),source=document.createElement('span');
        button.dataset.ticker=row.name;
        source.className='jump-warning';
        source.textContent=row.src??'';
        source.hidden=!row.src;
        const gap=gap65(row);
        button.append(row.name,source,...(gap?[' · '+gap]:[]));
        button.onclick=()=>engine.select(row.name);
        button.onpointerenter=e=>{if(e.pointerType==='mouse')engine.preview(row.name)};
        button.onpointerleave=()=>engine.preview(null);
        legend.append(button);
      }
    }

    function model(range,locked,hidden){
      const date=bars[range.start].session_date;
      if(!manual&&fit?.date!==date){
        fit={date,...benchmarkAt(date)};
        symbol=fit.symbol;
      }
      const next=[range.start,range.end,rth,mode,symbol,locked,...hidden].join('/');
      if(next!==key){
        const result=viewport65(bars,quotes[symbol],series.filter(row=>!hidden.has(row.name)),range,rth,mode,symbol);
        // Keep the full time axis. Each canvas label uses its line's last plotted point.
        const lines=extremes(result.lines,locked,{requireEndpoint:range.end===bars.length-1}).map(line=>{
          const length=line.points.findLastIndex(Number.isFinite)+1;
          return length===line.points.length?line:{...line,points:line.points.slice(0,length)};
        });
        view={...result,lines,benchmark:symbol,
          history:history[symbol],unit:mode==='Raw'?'%':'σ'};
        key=next;
      }
      return view;
    }
    function header(line,i){
      if(!line)return [title+' · 65m · '+(rth?'RTH-Only':'Total')];
      const p=line.points[i],value=!Number.isFinite(p)?'—'
        : mode==='Raw'?(p*100).toFixed(2)+'%':p.toFixed(2)+'σ';
      return [[line.name,value,gap65(line)].filter(Boolean).join(' · '),line.src];
    }
    function update({start,end},locked,focus,colors,hidden){
      const count=end-start+1;
      returns(rth?'RTH-Only':'Total');
      modes(mode);
      zoom(start===0&&end===bars.length-1&&dates.selected || Object.keys(hotPresets)
        .find(p=>Math.min(hotPresets[p],bars.length)===count));
      setDates({from:bars[start].session_date,to:bars[end].session_date});
      choose(symbol,manual?'Manual '+symbol:fit.reason);
      const ranks=[...colors.keys()];
      const shown=new Set(view.lines.map(row=>row.name));
      for(const button of legend.children){
        const name=button.dataset.ticker,color=colors.get(name);
        button.hidden=hidden.has(name)||!shown.has(name);
        button.title=button.textContent+(count<3?' · N<3 open-vol':'');
        button.style.order=colors.has(name)?ranks.indexOf(name):ranks.length;
        styleLegend(button,name,color,locked,focus);
        button.setAttribute('aria-pressed',String(name===locked));
      }
    }
    setSeries(initial);
    engine=RadarCanvas.mount(chart,{length:bars.length,model,update,header,
      history:history[symbol],benchmark:symbol,minimum:2,initial:hotPresets['15D'],controls,dateBar});
    return {...engine,showRange(result,start,end,resetModes=false){
      if(resetModes){rth=true;mode='β+Vol'}
      setSeries(result);
      engine.setRange(start,end,bars.length);
    }};
  }

  function segment(parent,labels,choose){
    const group=document.createElement('div');
    group.className='stock-views';
    for(const label of labels){
      const b=document.createElement('button');
      b.textContent=label;
      b.onclick=()=>choose(label);
      group.append(b);
    }
    parent.append(group);
    return (active,reason)=>{
      for(const b of group.children){
        b.setAttribute('aria-pressed',String(b.textContent===active));
        if(reason)b.title=reason;
      }
    };
  }

  function mount(root,title,rows,data,loadExtended,themes=false,index65=null,dense=false,benchmarkNames=null,initialAnchor=null){
    const table=document.createElement('div'),tools=document.createElement('div');
    const panel=document.createElement('div'),controls=document.createElement('div');
    table.append(...root.childNodes);
    tools.className='daily-tools';
    panel.hidden=controls.hidden=true;
    root.append(tools,panel,table);
    const label=themes?'Spaghetti':'Chart';
    const names=rows.map(r=>r.symbol);
    const intraday=document.createElement('div'),intradayControls=document.createElement('div');
    intraday.hidden=intradayControls.hidden=true;
    intradayControls.className='daily-controls';
    const covered=names.filter(name=>Object.hasOwn(index65?.symbols??{},name));
    const intradayNames=index65&&covered.length?covered:names;
    const archive=Boolean(index65?.archive_months?.length);
    const status=document.createElement('small');
    status.className='range65-status';
    status.hidden=true;
    let show=false,resolution=dense?'65m':'Daily',dailyRequest,dailyEngine,intradayRequest,intradayEngine,hot;
    let selectResolution,coverage,button65,pendingRange=0;
    function notice(text=''){
      status.textContent=text;
      status.hidden=!show||!text;
    }
    function bounds65(){
      const archiveFirst=archiveStart65(index65);
      const from=hot.feed.dates[0];
      return {from:archiveFirst&&archiveFirst<from?archiveFirst:from,to:hot.feed.dates.at(-1)};
    }
    const dates={
      archive,index:index65,bounds:bounds65,selected:null,apply:window=>requestRange(window),
      anchor:range=>requestAnchor(range),
      async prepare(){index65??=await load65Index()},
      preset(label){
        if(hotPresets[label]){
          pendingRange++;
          notice();
          dates.selected=label;
          intradayEngine.showRange(hot,Math.max(0,hot.feed.ts.length-hotPresets[label]),hot.feed.ts.length-1);
        }else{
          const {from,to}=bounds65();
          requestRange({from:[from,monthsBack(to,label==='1M'?1:3)].sort().at(-1),to},{label});
        }
      }
    };
    const inspect=covered.length?{
      overlaps({from,to},dailyDates){
        const archiveFirst=archiveStart65(index65);
        const first=hot?.feed.dates[0]??dailyDates.at(-(index65?.hot_sessions||15));
        const latest=hot?.feed.dates.at(-1)??dailyDates.at(-1);
        return (from<=latest&&to>=first)||(archiveFirst&&to>=archiveFirst&&
          archiveMonths65(index65,{from,to}).length>0);
      },
      open(window,dailyDates){return requestRange(window,{inspect:true,dailyDates})}
    }:null;
    function views(){
      const daily=resolution==='Daily';
      panel.hidden=controls.hidden=!show||!daily;
      intraday.hidden=intradayControls.hidden=!show||daily;
      selectResolution?.(resolution);
    }
    function loadDaily(){
      dailyRequest??=load(names,data,loadExtended,dense).catch(error=>{
        benchmark=null;
        dailyRequest=null;
        throw error;
      });
      return dailyRequest;
    }
    const select=segment(tools,['Table',label],selectView);
    async function selectView(value){
      select(value);
      show=value===label;
      tools.classList.toggle('chart-mode',show);
      if(resolutionGroup)resolutionGroup.hidden=!show;
      if(coverage)coverage.hidden=!show||!coverage.textContent;
      views();
      if(!show){pendingRange++;notice();dailyEngine?.resetY();intradayEngine?.resetY();return}
      if(resolution==='65m')return loadIntraday();
      await showDaily();
    }
    async function showDaily(){
      if(dailyEngine)return;
      panel.textContent='Loading daily bars…';
      try{
        const result=await loadDaily();
        if(root.isConnected&&!dailyEngine)dailyEngine=plot(panel,controls,title,result,themes,data.catalysts,inspect);
      }catch{
        panel.textContent='Daily history unavailable. Select '+label+' to retry.';
      }
    }
    select('Table');
    let resolutionGroup;
    if(!themes){
      root.insertBefore(intraday,table);
      selectResolution=segment(tools,['Daily','65m'],value=>{
        if(!show)return;
        pendingRange++;
        notice();
        if(resolution!==value){
          dailyEngine?.resetY();
          intradayEngine?.resetY();
        }
        resolution=value;
        views();
        if(value==='65m')return loadIntraday();
        return showDaily();
      });
      resolutionGroup=tools.lastElementChild;
      resolutionGroup.classList.add('daily-resolution');
      resolutionGroup.hidden=true;
      button65=resolutionGroup.lastElementChild;
      coverage=document.createElement('small');
      coverage.className='intraday-coverage';
      coverage.hidden=true;
      tools.append(coverage,status);
      selectResolution(resolution);
    }
    function loadIntraday(){
      intradayRequest??=buildIntraday().finally(()=>{
        if(!intradayEngine)intradayRequest=null;
      });
      return intradayRequest;
    }
    async function buildIntraday(){
      intraday.textContent='Loading 65m bars…';
      try{
        const [result,daily]=await Promise.all([
          load65(intradayNames,index65?.symbols),
          (benchmarkNames?load(benchmarkNames,data,loadExtended,true):loadDaily()).catch(()=>null)
        ]);
        if(!root.isConnected)return;
        coverage.textContent='65m · '+result.series.length+'/'+names.length;
        coverage.hidden=!show;
        if(!result.series.length){
          button65.disabled=true;
          button65.title='No 65m coverage';
          coverage.title=button65.title;
          resolution='Daily';
          views();
          if(show)return showDaily();
          return;
        }
        hot=compact65(result);
        intradayEngine=plot65(intraday,intradayControls,title,hot,benchmark65(daily,themes),dates,themes);
      }catch{
        intraday.textContent='65m history unavailable. Select 65m to retry.';
      }
    }

    async function requestAnchor({ts,from},anchorMonthOnly=false){
      const request=++pendingRange;
      notice('Loading 65m range…');
      const current=()=>request===pendingRange&&root.isConnected&&show&&resolution==='65m';
      try{
        await loadIntraday();
        if(!current())return;
        const to=hot.feed.dates.at(-1);
        const result=compact65(await load65Range(hot,intradayNames,index65,{from,to,fromTs:ts,anchorMonthOnly}));
        if(!current())return;
        if(!result.series.length||result.feed.dates[0]!==from)throw Error('Missing 65m anchor bars');
        dates.selected=null;
        intradayEngine.showRange(result,0,result.feed.ts.length-1);
        notice();
      }catch{
        if(current())notice('65m anchor unavailable');
      }
    }

    async function requestRange(window,options={}){
      const request=++pendingRange;
      notice('Loading 65m range…');
      const current=()=>request===pendingRange&&root.isConnected&&show;
      try{
        await loadIntraday();
        if(!current())return;
        if(!hot)throw Error('Missing 65m history');
        const requested=options.inspect?range65(options.dailyDates,window,true):window;
        const elapsed=Date.parse(requested.to)-Date.parse(requested.from);
        const daily=elapsed>=max65Sessions*86400000&&!options.inspect
          ? await loadDailyBenchmark(data).catch(()=>null):null;
        if(!current())return;
        const knownDates=[...(daily?.dates??[]),...hot.feed.dates];
        const dailyRange=range65(knownDates,requested);
        const result=dailyRange?.mode==='Daily'?null:compact65(await load65Range(hot,intradayNames,index65,requested));
        if(!current())return;
        const range=result
          ? range65(options.inspect?result.feed.dates:knownDates.concat(result.feed.dates),requested,options.inspect)
          : dailyRange;
        if(range.mode==='Daily'){
          await showDaily();
          if(!current())return;
          if(!dailyEngine?.showDates(range))throw Error('Daily range unavailable');
          resolution='Daily';
          views();
          notice('>45d → Daily');
          return;
        }
        const start=result.feed.dates.findIndex(date=>date>=range.from);
        const end=result.feed.dates.length-1;
        if(start<0||!result.series.length)throw Error('Empty range');
        resolution='65m';
        dates.selected=options.label??null;
        intradayEngine.showRange(result,start,end,options.inspect);
        views();
        const sessions=new Set(result.feed.dates.slice(start)).size;
        notice(requested.clamped||range.clamped
          ? 'Trailing 45 sessions'+(sessions<45?' · '+sessions+' available':''):'');
      }catch{
        if(current())notice('65m range unavailable');
      }
    }
    controls.className='daily-controls';
    tools.append(controls,intradayControls);
    if(initialAnchor){
      selectView(label);
      requestAnchor(initialAnchor,true);
    }
  }

  function plot(panel,controls,title,{feed,series},themes,catalysts,inspect){
    const spy=feed.spy_ohlc.map(c=>c?.[3]);
    const qqq=(feed.qqq_ohlc??[]).map(c=>c?.[3]);
    const giant=!themes&&series.length>24;
    const reactions=new Map();
    for(const {symbol,kind,reaction} of catalysts??[]){
      if(kind!=='PEAD'&&kind!=='8K')continue;
      if(!reactions.has(symbol))reactions.set(symbol,new Set());
      reactions.get(symbol).add(reaction);
    }
    let override,auto;
    const {chart,dateBar,legend}=RadarCanvas.chartRows(panel);
    let engine,mode='Raw',pane=true,exGap=false,command,timer,cache;
    const modes=segment(controls,['Raw','Vol','β+Vol'],v=>{if(mode!==v){mode=v;engine.resetY()}});
    const exclude=segment(controls,['Ex-Gap'],()=>{exGap=!exGap;engine.resetY()});
    const zoom=segment(dateBar,Object.keys(periods),v=>engine.preset(periods[v]));
    const choose=segment(controls,['SPY','QQQ'],v=>{if(override!==v){override=v;engine.resetY()}});
    const candles=segment(controls,['Candles'],()=>{pane=!pane;engine.pane(pane)});
    const fallback=document.createElement('small');
    fallback.textContent='SPY (QQQ '+qqq.filter(Number.isFinite).length+'d)';
    fallback.hidden=true;
    controls.append(fallback);
    let picker;
    if(giant){
      const badge=document.createElement('small');
      badge.textContent='Top/Bot 12 of '+series.length;
      picker=document.createElement('select');
      picker.setAttribute('aria-label','Lock ticker');
      picker.add(new Option('Ticker',''));
      for(const name of series.map(s=>s.name).sort())picker.add(new Option(name,name));
      picker.onchange=()=>engine.select(picker.value||null);
      controls.append(badge,picker);
    }
    const copy=document.createElement('button'),toast=document.createElement('output');
    copy.onclick=async()=>{
      try{await navigator.clipboard.writeText(command);toast.textContent='Copied'}
      catch{toast.textContent='Copy failed'}
      clearTimeout(timer);
      timer=setTimeout(()=>toast.textContent='',1600);
    };
    dateBar.append(copy,toast);
    let inspectButton,visibleDates;
    if(inspect){
      inspectButton=document.createElement('button');
      inspectButton.textContent='Inspect 65m';
      inspectButton.hidden=true;
      inspectButton.onclick=()=>inspect.open(visibleDates,feed.dates);
      dateBar.append(inspectButton);
    }
    for(const {name} of series){
      const b=document.createElement('button');
      b.textContent=name;
      b.dataset.ticker=name;
      const warning=document.createElement('span');
      warning.className='jump-warning';
      warning.hidden=true;
      b.append(warning);
      b.onclick=()=>engine.select(name);
      b.onpointerenter=e=>{if(e.pointerType==='mouse')engine.preview(name)};
      b.onpointerleave=()=>engine.preview(null);
      legend.append(b);
    }
    function model({start,end},locked,hidden){
      if(auto?.start!==start){
        auto={start,...autoBenchmark(series,spy,qqq,feed.dates,start,themes)};
      }
      const symbol=override??auto.symbol;
      const key=[mode,symbol,start,end,locked,exGap,...hidden].join('/');
      if(cache?.key!==key){
        const isQQQ=symbol==='QQQ';
        const market=isQQQ&&mode==='β+Vol'?betaMarket(spy,qqq,start):spy;
        fallback.hidden=!(isQQQ&&mode==='β+Vol'&&market===spy);
        const lines=series.filter(({name})=>!hidden.has(name)).map(({name,prices})=>{
          const {jumps,adjusted,jumpShare,badge}=jumpProfile(prices,feed.dates,reactions.get(name),start,end);
          return {name,jumps,jumpShare,badge,points:points(prices,market,start,end,mode,exGap?adjusted:undefined)};
        });
        cache={key,benchmark:symbol,history:isQQQ?qqq:spy,unit:mode==='Raw'?'%':'σ',
          bars:feed.dates.slice(start,end+1).map((session_date,i)=>({session_date,slot:i%5})),
          candles:(isQQQ?(feed.qqq_ohlc??[]):feed.spy_ohlc).slice(start,end+1),
          lines:giant?extremes(lines,locked):lines};
      }
      return cache;
    }
    function header(line,i){
      if(!line)return [title+' · Daily · '+mode];
      const v=line.points[i];
      const text=!Number.isFinite(v)?'—':mode==='Raw'?(100*v).toFixed(2)+'%':v.toFixed(2)+'σ';
      const share=line.jumpShare===null?'':' '+Math.round(line.jumpShare*100)+'%';
      return [line.name+' · '+cache.bars[i].session_date+' · '+text,line.badge?line.badge+share:null];
    }
    function update({start,end},locked,focus,colors,hidden){
      modes(mode);
      zoom(Object.keys(periods).find(k=>periods[k]===end-start+1));
      choose(cache.benchmark,override?'Manual '+override+' · '+auto.reason:auto.reason);
      exclude(exGap?'Ex-Gap':null);
      candles(pane?'Candles':null);
      if(picker){
        picker.value=locked||'';
        for(const option of picker.options)option.disabled=hidden.has(option.value);
      }
      if(inspectButton){
        visibleDates={from:feed.dates[start],to:feed.dates[end]};
        inspectButton.hidden=!inspect.overlaps(visibleDates,feed.dates);
      }
      command=anchor(feed.dates[start]);
      copy.textContent='Copy '+command;
      const ranks=[...colors.keys()];
      const lines=new Map(cache.lines.map(line=>[line.name,line]));
      for(const b of legend.children){
        const name=b.dataset.ticker,color=colors.get(name),line=lines.get(name);
        const warning=b.lastElementChild;
        warning.hidden=!line?.badge;
        warning.textContent=line?.badge??'';
        b.title=line?.badge&&line.jumpShare!==null
          ? line.badge+' · Jump share '+Math.round(line.jumpShare*100)+'%' : line?.badge??'';
        b.hidden=hidden.has(name)||(giant&&!colors.has(name)&&name!==locked);
        b.style.order=colors.has(name)?ranks.indexOf(name):ranks.length;
        styleLegend(b,name,color,locked,focus);
        b.setAttribute('aria-pressed',String(name===locked));
      }
    }
    engine=RadarCanvas.mount(chart,{length:spy.length,history:spy,benchmark:'SPY',
      initial:periods['3M'],minimum:10,model,header,update,controls,dateBar});
    return {...engine,benchmarkFit:()=>auto,showDates({from,to}){
      const start=feed.dates.findIndex(date=>date>=from);
      const end=feed.dates.findLastIndex(date=>date<=to);
      if(start<0||end<start)return false;
      engine.setRange(start,end);
      return true;
    }};
  }
  return {mount,points,bucket,anchor,autoBenchmark,betaMarket,extremes,jumpProfile,loneOutliers,load65Index,parse65Index,coverage65,dense65,load65,load65Range,datePicker65,archiveMonths65,archiveStart65,benchmark65,stitch65,compact65,factor65,range65,viewport65,gap65,deepLink65,mountAnchor65,monthsBack};
})();
if(typeof module!=='undefined')module.exports=Daily;
