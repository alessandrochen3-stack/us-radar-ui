const test=require('node:test');
const assert=require('node:assert/strict');
const {points,bucket,anchor}=require('../daily_spaghetti.js');
const prices=scale=>Array.from({length:150},(_,i)=>i%2?100+scale:100);
const spy=prices(1),asset=prices(2);
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-10, a+' != '+b);

test('Raw rebases to the left close and preserves gaps',()=>{
  assert.deepEqual(points([8,10,null,15],[],1,3,'Raw'),[0,null,.5]);
  assert.deepEqual(points([null,10],[],0,1,'Raw'),[null,null]);
});
test('Vol uses sample sigma of 20 returns with early clamp',()=>{
  const sigma=(.02+2/102)*Math.sqrt(5/19);
  for(const start of [0,20,42]){
    const p=points(asset,spy,start,start+3,'Vol');
    assert.equal(p[0],0);
    close(p[1],.02/(sigma*Math.sqrt(3)));
  }
});
test('β+Vol uses frozen trailing beta against SPY without future prices',()=>{
  const a=asset.slice();
  a[43]=107;
  const sigma=(.02+2/102)*Math.sqrt(5/19);
  const beta=(.02+2/102)/(.01+1/101);
  const p=points(a,spy,42,45,'β+Vol');
  assert.equal(p[0],0);
  close(p[1],(.07-beta*.01)/(sigma*Math.sqrt(3)));
  assert.equal(points(a,Array(150).fill(100),42,45,'β+Vol')[1],null);
  a[40]=null;
  assert.equal(points(a,spy,42,45,'Vol')[1],null);
});
test('bucket agrees with exporter and anchor uses full ISO date',()=>{
  assert.equal(bucket('SPY'),4);
  assert.equal(bucket('QQQ'),3);
  assert.equal(anchor('2026-09-22'),'/anchor 2026-09-22');
});

test('31-bar normalization preserves the curve and scales both endpoints',()=>{
  const sigma=(.02+2/102)*Math.sqrt(5/19);
  const a=asset.slice();
  for(let i=1;i<=31;i++)a[42+i]=100+i;
  const p=points(a,spy,42,73,'Vol');
  for(let i=1;i<=31;i++){
    close(p[i],i/100/(sigma*Math.sqrt(31)));
    assert.ok(p[i]>p[i-1]);
  }
});

test('QQQ beta fit requires 20 returns after its first August 10 close',()=>{
  const {betaMarket}=require('../daily_spaghetti.js');
  const qqq=spy.map((v,i)=>i<57?null:v); // First close on 2026-08-10
  for(const start of [23,56,57,76])assert.equal(betaMarket(spy,qqq,start),spy);
  assert.equal(betaMarket(spy,qqq,77),qqq);
  qqq[70]=null;
  assert.equal(betaMarket(spy,qqq,77),spy);
});

test('giant groups keep both tails by final value and one optional lock',()=>{
  const {extremes}=require('../daily_spaghetti.js');
  const lines=Array.from({length:39},(_,i)=>({name:String(i),points:[-i,i]}));
  const expected=[...lines.slice(-12).reverse(),...lines.slice(0,12).reverse()];
  assert.deepEqual(extremes(lines),expected);
  assert.deepEqual(extremes(lines,'38'),expected);
  assert.deepEqual(extremes(lines,'20'),[...expected,lines[20]]);
  assert.deepEqual(extremes(lines.slice(0,24)),lines.slice(0,24));
});

test('giant groups rank the last finite viewport point through a null tail',()=>{
  const {extremes}=require('../daily_spaghetti.js');
  const lines=Array.from({length:33},(_,i)=>({name:String(i),
    points:[-i,i,...Array(i%5+1).fill(null),NaN,Infinity,-Infinity]}));
  const missing={name:'missing',points:[null,NaN,Infinity]};
  const expected=[...lines.slice(-12).reverse(),...lines.slice(0,12).reverse()];
  assert.deepEqual(extremes([...lines,missing]),expected);
  assert.deepEqual(extremes([...lines,missing],'16'),[...expected,lines[16]]);
  assert.deepEqual(extremes([...lines,missing],'32'),expected);
});

const {autoBenchmark,jumpProfile}=require('../daily_spaghetti.js');
function logPrices(returns){
  let total=0;
  return [100,...returns.map(r=>100*Math.exp(total+=r))];
}

test('group auto selector shares fit dates and requires a 0.05 R² lead',()=>{
  const signs=pattern=>Array.from({length:20},(_,i)=>pattern[i%4]);
  const s=signs([1,-1,1,-1]),q=signs([1,1,-1,-1]);
  const sp=logPrices(s.map(r=>.01*r)),qq=logPrices(q.map(r=>.01*r));
  const dates=Array(21).fill('2026-09-08');
  const pick=(qqqR2,start=20,themes=false)=>autoBenchmark(
    [{prices:logPrices(s.map((r,i)=>.01*(Math.sqrt(1-qqqR2)*r+Math.sqrt(qqqR2)*q[i])))}],
    sp,qq,dates,start,themes);
  assert.equal(pick(.5249).symbol,'SPY');
  assert.equal(pick(.525).symbol,'QQQ');
  assert.equal(pick(.6,20,true).symbol,'SPY');
  assert.equal(pick(.6,19).symbol,'SPY');
  dates[20]='2026-09-04';
  assert.equal(pick(.6).symbol,'SPY');
});

const warmup=Array.from({length:20},(_,i)=>i%2?.01:-.01);
const viewport=(returns,reaction=[])=>{
  const prices=logPrices([...warmup,...returns]);
  const dates=prices.map((_,i)=>String(i));
  return jumpProfile(prices,dates,new Set(reaction),20,prices.length-1);
};

test('jump share and FIP distinguish GAP, catalyst PEAD and smooth fans',()=>{
  const gap=viewport([.08,.005,.005]);
  assert.equal(gap.badge,'GAP');
  close(gap.jumpShare,.08/.09);
  close(gap.fipID,-1);
  const discrete=viewport([.03,.024,.024,-.001,-.001,-.001,-.001]);
  assert.equal(discrete.badge,'GAP');
  assert.ok(discrete.jumpShare<.55&&discrete.fipID>0);
  assert.equal(viewport([.005,.005,.005]).badge,null);
  const pead=viewport([.005,.005,.005],['22']);
  assert.equal(pead.badge,'PEAD');
  assert.deepEqual(pead.jumps,[false,false,true,false]);
});

test('Ex-Gap removes the jump in each mode and preserves continuation and source closes',()=>{
  const prices=Object.freeze(logPrices([...warmup,.08,.005,.007]));
  const market=logPrices([...warmup,.001,.002,.003]);
  const snapshot=[...prices];
  const {adjusted,jumps}=jumpProfile(prices,[],null,20,23);
  assert.deepEqual(jumps,[false,true,false,false]);
  for(const mode of ['Raw','Vol','β+Vol']){
    const base=points(prices,market,20,23,mode);
    const ex=points(prices,market,20,23,mode,adjusted);
    assert.ok(ex[1]<base[1]&&ex[3]>ex[2]);
  }
  close(points(prices,market,20,23,'Raw',adjusted).at(-1),Math.expm1(.012));
  assert.deepEqual(prices,snapshot);
});

test('Lone Outliers preserve exported flags by default and append eligible unconfirmed rows',()=>{
  const {loneOutliers}=require('../daily_spaghetti.js');
  const groups=Array.from({length:11},(_,i)=>({
    industry:String(i+1),group_med_vrs:i===0?0:1,group_count:i===10?4:5
  }));
  const ignition={idio_vrs:.75,rvol:2,ret_1d:0,industry:'1'};
  const rows=[
    {symbol:'ZERO',...ignition}, {symbol:'CONF',lone_outlier:true},
    {symbol:'SMALL',...ignition,industry:'11',rvol:1,ret_1d:6},
    {symbol:'RANK10',...ignition,industry:'10'},
    {symbol:'WEAK',...ignition,idio_vrs:.749},
    {symbol:'QUIET',...ignition,rvol:1.99,ret_1d:5.99},
    {symbol:'UNKNOWN',...ignition,industry:'unknown'},
    {symbol:'PARK',...ignition,parked:true},
    {symbol:'PARKCONF',lone_outlier:true,parked:true},
    {symbol:'CONF2',...ignition,lone_outlier:true}
  ];
  const defaults=loneOutliers(rows,groups);
  assert.deepEqual(defaults.rows,rows.filter(r=>r.lone_outlier===true&&!r.parked));
  assert.equal(defaults.candidateCount,2);
  assert.equal(defaults.parkedCount,2);
  const expanded=loneOutliers(rows,groups,{unconfirmed:true});
  assert.deepEqual(expanded.rows.map(r=>r.symbol),['CONF','CONF2','ZERO','SMALL']);
  assert.deepEqual(expanded.rows.slice(2).map(r=>[r.unconfirmed,r.smallPeerGroup]),[[true,false],[true,true]]);
  const parked=loneOutliers(rows,groups,{unconfirmed:true,parked:true});
  assert.deepEqual(parked.rows.map(r=>r.symbol),['CONF','PARKCONF','CONF2','ZERO','SMALL','PARK']);
  assert.equal(parked.parkedCount,0);
});

const {visibleLines,yDomain,dragY,rank}=require('../radar_canvas.js');

test('auto Y and right-edge rankings exclude hidden tickers and keep benchmarks',()=>{
  const lines=[
    {name:'BIG',points:[-4,9]}, {name:'MID',points:[null,2]},
    {name:'SPY',points:[0,1]}, {name:'QQQ',points:[-1,0]}
  ];
  const visible=visibleLines(lines,new Set(['BIG','SPY','QQQ']));
  assert.deepEqual(rank(visible).map(l=>l.name),['MID','SPY','QQQ']);
  assert.deepEqual(yDomain(visible),{lo:-1,hi:2});
  assert.deepEqual(yDomain(lines),{lo:-4,hi:9});
});

test('manual zoom preserves midpoint, pan preserves span, and reset recalculates auto Y',()=>{
  const lines=[{name:'ONE',points:[-1,3]}];
  const auto=yDomain(lines);
  const zoomed=dragY(auto,-50,200,false);
  close((zoomed.lo+zoomed.hi)/2,1);
  assert.ok(zoomed.hi-zoomed.lo<4);
  const panned=dragY(zoomed,50,200,true);
  close(panned.hi-panned.lo,zoomed.hi-zoomed.lo);
  assert.ok(panned.lo>zoomed.lo);
  assert.equal(yDomain([],panned),panned);
  assert.deepEqual(yDomain(lines,null),auto);
});

test('65m requests only group shards and caches aligned bars with source and gap metadata',async t=>{
  const {load65,gap65}=require('../daily_spaghetti.js');
  const quote={o:[100,100,100],h:[102,102,102],l:[99,99,99],c:[101,101,101]};
  const feed={ts:[1,2,3],dates:['a','a','a'],spy:quote,qqq:quote};
  const row={c:[101,102],o:[100,101],src:'PERP',gap_pct:3.4,sigma_1d:.02,beta_spy:1.2,beta_qqq:.8};
  const responses={
    './bench_65m.json':feed,
    './hist65/1.json':{ts:[2,3],tickers:{A:row}},
    './hist65/2.json':{ts:[1,3],tickers:{B:{...row,src:'CASH',gap_pct:-.5}}}
  };
  const requests=[];
  t.mock.method(globalThis,'fetch',async path=>{
    requests.push(path);
    return {ok:path in responses,json:async()=>responses[path]};
  });
  assert.equal(bucket('A',4),1);
  assert.equal(bucket('B',4),2);
  assert.equal(bucket('E',4),1);
  const result=await load65(['A','B','E']);
  assert.deepEqual(requests,Object.keys(responses));
  assert.deepEqual(result.series.map(row=>[row.name,row.close,row.src,gap65(row)]),[
    ['A',[null,101,102],'PERP','Gap +3.4%'], ['B',[101,null,102],'CASH','Gap -0.5%']
  ]);
  assert.equal(result.series[0].beta_qqq,.8);
  assert.equal(result.series[0].beta_spy,1.2);
  assert.equal(result.series[0].sigma_1d,.02);
  const cached=await load65(['E']);
  assert.deepEqual(cached.series,[]);
  assert.equal(requests.length,3);
});

test('65m current rankings require a close at the latest benchmark timestamp',async t=>{
  const {load65,viewport65,extremes}=freshDaily();
  const ts=[1798472100,1798476000,1798479900];
  const dates=ts.map(()=>'2026-12-28');
  const quote={o:[100,100,100],h:[100,100,100],l:[100,100,100],c:[100,100,100]};
  const feed={ts,dates,spy:quote,qqq:quote};
  const peers=Array.from({length:24},(_,i)=>'PEER'+(i+1));
  const names=['OLD','MISS',...peers];
  const responses={
    './bench_65m.json':feed,
    './hist65/0.json':{ts:ts.slice(0,2),tickers:{OLD:{c:[100,200]}}},
    './hist65/1.json':{ts,tickers:Object.fromEntries(peers.map((name,i)=>[name,{c:[100,100,101+i]}]))}
  };
  t.mock.method(globalThis,'fetch',async path=>({ok:path in responses,json:async()=>responses[path]}));
  const symbols=Object.fromEntries(names.map(name=>[name,{shard:peers.includes(name)?1:0}]));
  const {series}=await load65(names,symbols);
  const bars=dates.map((session_date,slot)=>({session_date,slot}));
  const candles=ts.map(()=>[100,100,100,100]);
  const {lines}=viewport65(bars,candles,series,{start:0,end:2},false,'Raw','SPY');
  assert.deepEqual(lines.find(line=>line.name==='OLD').points,[0,1,null]);
  for(const locked of [undefined,'OLD','MISS']){
    const ranked=extremes(lines,locked,{requireEndpoint:true});
    assert.deepEqual(ranked.map(line=>line.name),peers);
    ranked.forEach((line,i)=>close(line.points.at(-1),(i+1)/100));
  }
});

test('65m RTH and Total use the selected daily beta and one square-root horizon',()=>{
  const {viewport65}=require('../daily_spaghetti.js');
  const bars=[{slot:4,session_date:'a'},{slot:5,session_date:'a'},
    {slot:0,session_date:'b'},{slot:1,session_date:'b'}];
  const candles=[[100,100,100,100],[100,105,100,105],[120,126,120,126],[126,126,126,126]];
  const row={name:'A',close:[100,110,132,145.2],open:[100,100,120,132],
    beta_spy:1.2,beta_qqq:.8,sigma_1d:.02,src:'CASH',gap_pct:3.4};
  const plot=(rth,mode,symbol)=>viewport65(bars,candles,[row],{start:0,end:3},rth,mode,symbol);
  const sigma=.02*Math.sqrt(3/6);
  for(const [rth,asset,market] of [[true,.331,.1025],[false,.452,.26]]){
    const spy=plot(rth,'β+Vol','SPY').lines[0];
    const qqq=plot(rth,'β+Vol','QQQ').lines[0];
    close(spy.points.at(-1),(asset-1.2*market)/sigma);
    close(qqq.points.at(-1),(asset-.8*market)/sigma);
    close(plot(rth,'Vol','SPY').lines[0].points.at(-1),asset/sigma);
    close(plot(rth,'Raw','SPY').lines[0].points.at(-1),asset);
    assert.deepEqual([spy.src,spy.gap_pct],['CASH',3.4]);
  }
});

test('65m chart can zoom to two bars while other charts retain their default minimum',()=>{
  const {zoom,preset}=require('../radar_canvas.js');
  assert.deepEqual(zoom(90,40,0,2,2),{start:40,end:41});
  assert.deepEqual(preset(90,89,2,2),{start:88,end:89});
  assert.deepEqual(preset(90,89,2),{start:84,end:89});
});

test('65m removes the Dec 24 all-null tail from benchmark candles and spaghetti together',()=>{
  const {compact65,viewport65}=require('../daily_spaghetti.js');
  const dec24='2026-12-24',dec28='2026-12-28';
  const times=['09:30','10:35','11:40','12:45','13:50','14:55','09:30','10:35'];
  const dates=times.map((_,i)=>i<6?dec24:dec28);
  const ts=times.map((time,i)=>Date.parse(dates[i]+'T'+time+':00-05:00')/1000);
  const c=[100,null,102,103,null,null,106,null];
  const quote={o:c,h:c,l:c,c};
  const close=[10,null,12,13,null,null,16,17];
  const {feed,series}=compact65({feed:{ts,dates,spy:quote,qqq:quote},
    series:[{name:'A',close,open:close}]});
  const retained=[0,1,2,3,6,7];
  assert.deepEqual(feed.ts,retained.map(i=>ts[i]));
  const bars=feed.ts.map(time=>({session_date:dates[ts.indexOf(time)],slot:ts.indexOf(time)%6}));
  for(const [name,benchmark] of [['SPY',feed.spy],['QQQ',feed.qqq]]){
    const candles=benchmark.c.map(value=>[value,value,value,value]);
    const view=viewport65(bars,candles,series,{start:0,end:bars.length-1},false,'Raw',name);
    assert.deepEqual(view.bars.map(bar=>bar.session_date),[dec24,dec24,dec24,dec24,dec28,dec28]);
    assert.deepEqual(view.candles.map(bar=>bar[3]),retained.map(i=>c[i]));
    assert.deepEqual(view.lines[0].points,retained.map(i=>close[i]===null?null:close[i]/10-1));
  }
});

const indexFixture={
  version:1,updated_utc:'2026-12-22T22:34:59Z',hot_sessions:15,archive_months:[],
  symbols:Object.fromEntries(['A','B','C','D','E'].map((symbol,i)=>[symbol,{
    src:i?'CASH':'PERP',shard:i%4,industry:'Tools',sector:'Industrial',group65:'Industrial (Rollup)'
  }])),
  groups65:[
    {name:'Industrial (Rollup)',kind:'rollup',count:5,perp:1,cash:4,members:['A','B','C','D','E','STALE']},
    {name:'Empty',kind:'industry',count:5,perp:0,cash:5,members:['STALE']},
    {name:'Thin',kind:'industry',count:2,perp:0,cash:2,members:['B','C']}
  ]
};
function freshDaily(){
  const path=require.resolve('../daily_spaghetti.js');
  delete require.cache[path];
  return require(path);
}

test('index loads once on demand with cache busting and fails open on bad or unavailable data',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',async()=>({ok:true,json:async()=>indexFixture}));
  const {load65Index,parse65Index}=freshDaily();
  assert.equal(fetch.mock.callCount(),0);
  const pending=load65Index();
  assert.equal(load65Index(),pending);
  assert.equal(await pending,indexFixture);
  assert.equal(fetch.mock.callCount(),1);
  const [url,options]=fetch.mock.calls[0].arguments;
  assert.match(url,/^\.\/hist65\/index\.json\?t=\d+$/);
  assert.deepEqual(options,{cache:'no-store'});
  assert.equal(parse65Index({...indexFixture,groups65:[null]}),null);
  for(const response of [
    async()=>({ok:false}),async()=>{throw Error('offline')},
    async()=>({ok:true,json:async()=>{throw Error('invalid JSON')}})
  ]){
    fetch.mock.mockImplementation(response);
    assert.equal(await freshDaily().load65Index(),null);
  }
  assert.ok(fetch.mock.calls.slice(1).every(call=>call.arguments[0].includes('/index.json?')));
  const retry=freshDaily();
  fetch.mock.mockImplementation(async()=>({ok:false}));
  assert.equal(await retry.load65Index(),null);
  fetch.mock.mockImplementation(async()=>({ok:true,json:async()=>indexFixture}));
  assert.equal(await retry.load65Index(),indexFixture);
});

test('July calendar floor survives a December top-level archive minimum',()=>{
  const {archiveStart65,range65}=freshDaily();
  const index={archive_months:['2026-07','2026-12'],archive_meta:{
    first_date:'2026-12-01','2026-08':{first_date:'2026-08-03'}
  }};
  assert.equal(archiveStart65(index),'2026-07-01');
  assert.equal(archiveStart65({...index,archive_months:['2026-12']}),'2026-08-03');
  assert.equal(archiveStart65({...index,archive_meta:{first_date:'2026-06-30'}}),'2026-06-30');
  assert.equal(archiveStart65(null),null);
  const sessions=Array.from({length:46},(_,i)=>new Date(Date.UTC(2026,6,i+1)).toISOString().slice(0,10));
  assert.equal(range65(sessions,{from:sessions[0],to:sessions[44]}).mode,'65m');
  assert.equal(range65(sessions,{from:sessions[0],to:'2026-11-30'}).mode,'Daily');
});

test('65m fit follows the viewport session and protects the September cutoff',()=>{
  const {benchmark65}=freshDaily();
  const prices=logPrices(Array.from({length:22},(_,i)=>i%2?.01:-.01));
  const other=logPrices(Array.from({length:22},(_,i)=>i%4<2?.01:-.01));
  const dates=Array.from({length:23},(_,i)=>new Date(Date.UTC(2026,8,i-12)).toISOString().slice(0,10));
  const ohlc=values=>values.map(price=>[price,price,price,price]);
  const feed={dates,spy_ohlc:ohlc(other),qqq_ohlc:ohlc(prices)};
  const select=benchmark65({feed,series:[{prices}]},false);
  assert.equal(select('2026-09-10').symbol,'QQQ');
  assert.equal(select('2026-09-07').symbol,'SPY');
  assert.equal(benchmark65({feed,series:[{prices:other}]},false)('2026-09-10').symbol,'SPY');
  assert.equal(benchmark65({feed,series:[{prices}]},true)('2026-09-10').symbol,'SPY');
});

test('native coverage uses group totals and dense rollups keep union members with missing daily metrics',()=>{
  const {coverage65,dense65}=require('../daily_spaghetti.js');
  const row={symbol:'A',theme:'Industrial',vrs:1.6,idio_vrs:.8,rvol:2};
  assert.equal(coverage65([row,{symbol:'OTHER'}],9,indexFixture),'1/9 · 65m');
  assert.equal(coverage65([{symbol:'OTHER'}],1,indexFixture),'');
  const groups=dense65(indexFixture,[row]);
  assert.deepEqual(groups.map(g=>[g.name,g.kind,g.count,g.perp,g.cash]),
    [['Industrial (Rollup)','rollup',5,1,4]]);
  assert.deepEqual(groups[0].rows,[row,...['B','C','D','E'].map(symbol=>({symbol}))]);
  assert.deepEqual(dense65(indexFixture,[row],'B')[0].rows,[{symbol:'B'}]);
  assert.deepEqual(dense65(indexFixture,[row],'','Industrial')[0].rows,[row]);
  assert.deepEqual(dense65(indexFixture,[row],'OTHER'),[]);
});

test('65m Only puts industry groups first and preserves order within each tier',()=>{
  const {dense65}=require('../daily_spaghetti.js');
  const [rollup]=indexFixture.groups65;
  const groups65=[
    {...rollup,count:33},
    {...rollup,name:'Semiconductors',kind:'industry',count:18},
    {...rollup,name:'Technology (Rollup)',count:15},
    {...rollup,name:'Software - Infrastructure',kind:'industry',count:15},
    {...rollup,name:'Banks',kind:'industry',count:15}
  ];
  assert.deepEqual(dense65({...indexFixture,groups65},[]).map(g=>g.name),[
    'Semiconductors','Software - Infrastructure','Banks','Industrial (Rollup)','Technology (Rollup)'
  ]);
});

test('group mounts request no intraday history until Chart opens in the 65m view',async t=>{
  function element(){
    return {
      children:[],attributes:{},isConnected:true,classList:{toggle(){},add(){}},
      append(...children){this.children.push(...children)},
      insertBefore(child,reference){this.children.splice(this.children.indexOf(reference),0,child)},
      get childNodes(){return this.children},
      get lastElementChild(){return this.children.at(-1)},
      setAttribute(key,value){this.attributes[key]=value}
    };
  }
  const oldDocument=globalThis.document;
  globalThis.document={createElement:element};
  t.after(()=>{globalThis.document=oldDocument});
  const fetch=t.mock.method(globalThis,'fetch',async()=>({ok:false}));
  const {mount}=freshDaily();
  const native=element(),dense=element(),names=[{symbol:'A'}];
  const dailyPaths=[];
  const dailyHistory=async name=>{dailyPaths.push(name);return null};
  const data={trade_date:'2026-12-22',source_commit:'fixture'};
  mount(element(),'Themes',names,data,dailyHistory,true);
  mount(native,'Tools',names,data,dailyHistory);
  mount(dense,'Industrial (Rollup)',names,data,dailyHistory,false,indexFixture,true,['A','B']);
  assert.equal(fetch.mock.callCount(),0);
  await native.children[0].children[0].lastElementChild.onclick();
  assert.deepEqual(dailyPaths,['A']);
  assert.ok(fetch.mock.calls.every(call=>!call.arguments[0].includes('65')));
  const tools=dense.children[0],resolution=tools.children[1];
  assert.equal(resolution.hidden,true);
  await tools.children[0].lastElementChild.onclick();
  assert.equal(resolution.hidden,false);
  assert.equal(resolution.lastElementChild.attributes['aria-pressed'],'true');
  assert.deepEqual(fetch.mock.calls.slice(1).map(call=>call.arguments[0]),
    ['./bench_65m.json','./hist65/0.json','./bench_daily.json?t=2026-12-22-fixture']);
  assert.deepEqual(dailyPaths,['A','A','B']);
});

test('65m query links keep the exact bar and resolve the ET date',()=>{
  const {deepLink65}=require('../daily_spaghetti.js');
  const ts=Date.parse('2026-12-10T01:00:00Z')/1000;
  assert.deepEqual(deepLink65('?tab=spaghetti&tf=65m&from='+ts+'&group=Semis+%26+Tools'),
    {ts,from:'2026-12-09',group:'Semis & Tools'});
  assert.equal(deepLink65('?tf=65m&from='+ts+'.5'),null);
  assert.equal(deepLink65('?from='+ts),null);
  assert.equal(deepLink65(''),null);
});

test('65m Telegram startapp accepts the URL and WebApp forms',()=>{
  const {deepLink65}=require('../daily_spaghetti.js');
  const ts=Date.parse('2026-12-10T15:40:00Z')/1000;
  const expected={ts,from:'2026-12-10',group:null};
  assert.deepEqual(deepLink65('?startapp=65m_'+ts),expected);
  assert.deepEqual(deepLink65('?startapp=invalid','65m_'+ts),expected);
  assert.equal(deepLink65('?startapp=65m_'+ts+'junk'),null);
});

test('65m anchor pill appears for a valid timestamp and applies the exact bar',t=>{
  const {mountAnchor65}=require('../daily_spaghetti.js');
  const buttons=[],applied=[];
  const row={append:button=>buttons.push(button)};
  t.mock.method(globalThis,'fetch',()=>{throw Error('Anchor rendering must not fetch')});
  const previousDocument=globalThis.document;
  globalThis.document={createElement:()=>({})};
  t.after(()=>{globalThis.document=previousDocument});
  for(const index of [{},{active_anchor_ts:null},{active_anchor_ts:'1796917200'}]){
    mountAnchor65(row,index,range=>applied.push(range));
  }
  assert.equal(buttons.length,0);
  const ts=Date.parse('2026-12-10T15:40:00Z')/1000;
  mountAnchor65(row,{active_anchor_ts:ts},range=>applied.push(range));
  assert.equal(buttons.length,1);
  assert.equal(buttons[0].textContent,'Anchor (12-10)');
  buttons[0].onclick();
  assert.deepEqual(applied,[{ts,from:'2026-12-10'}]);
});

test('Spaghetti renders native coverage and dense rollups, including blank metrics and source pills',()=>{
  const {readFileSync}=require('node:fs');
  const vm=require('node:vm');
  const html=readFileSync(require.resolve('../index.html'),'utf8');
  const script=html.split('<script>').at(-1).split('</script>')[0].replace(/\nload\(\);\s*$/,'');
  const container={querySelectorAll:()=>[]};
  const nodes={'#count':{},'#results':container,'#board-toggle':{},'#lone-controls':{},
    '#copy':{},'#close':{},'#drawer':{},main:{},nav:{}};
  const snapshot={
    spaghetti:[{symbol:'A',industry:'Tools',vrs:1.6},{symbol:'OTHER',industry:'Other'}],
    peer_groups:[{industry:'Tools',group_count:9},{industry:'Other',group_count:5}],
    confluence:{A:['spaghetti','svr']}
  };
  const ctx=vm.createContext({
    Daily:require('../daily_spaghetti.js'),snapshot,indexFixture,
    window:{addEventListener(){}},location:{hash:'',href:''},
    document:{querySelector:selector=>nodes[selector]??null}
  });
  vm.runInContext(script+'\ndata=snapshot;index65=indexFixture;active="spaghetti";results();',ctx);
  assert.match(container.innerHTML,/Tools <span class="pill coverage65">1\/9 · 65m<\/span>/);
  assert.match(container.innerHTML,/<div>Other<\/div><span>vRS/);
  assert.match(container.innerHTML,/title="PERP">65m<\/span>/);
  vm.runInContext('state.only65=true;index65=undefined;results();',ctx);
  assert.match(container.innerHTML,/No matching tickers/);
  vm.runInContext('index65=indexFixture;results();',ctx);
  assert.equal((container.innerHTML.match(/class="daily-group"/g)??[]).length,1);
  assert.match(container.innerHTML,/Industrial \(Rollup\).*?>Rollup<\/span>.*?5 · 1 PERP \/ 4 CASH/);
  const missingRow=container.innerHTML.match(/<tr data-symbol="B">.*?<\/tr>/)[0];
  assert.match(missingRow,/title="CASH">65m<\/span>/);
  assert.equal((missingRow.match(/—/g)??[]).length,5);
  assert.match(container.innerHTML,/data-symbol="A".*?>2x<\/span>/);
  assert.doesNotMatch(container.innerHTML,/data-symbol="OTHER"/);
  vm.runInContext('state.stockView="flat";results();',ctx);
  assert.match(container.innerHTML,/data-symbol="A"/);
  assert.doesNotMatch(container.innerHTML,/data-symbol="(?:B|OTHER)"/);
  vm.runInContext('state.stockView="group";state.only65=false;results();',ctx);
  assert.match(container.innerHTML,/<div>Other<\/div>/);
});

const archiveIndex={
  ...indexFixture,
  archive_months:['2026-09','2026-10','2026-11','2026-12'],
  archive_meta:{
    first_date:'2026-09-01',
    '2026-09':{first_date:'2026-09-01',last_date:'2026-09-30'},
    '2026-10':{first_date:'2026-10-01',last_date:'2026-10-30'},
    '2026-11':{first_date:'2026-11-02',last_date:'2026-11-30'},
    '2026-12':{first_date:'2026-12-01',last_date:'2026-12-04'}
  }
};
const october={from:'2026-10-28',to:'2026-12-08'};

test('archive month selection matches overlapping ET dates and skips hot-only ranges',()=>{
  const {archiveMonths65}=require('../daily_spaghetti.js');
  assert.deepEqual(archiveMonths65(archiveIndex,october,'2026-12-04'),['2026-10','2026-11','2026-12']);
  assert.deepEqual(archiveMonths65(archiveIndex,{from:'2026-10-31',to:'2026-11-01'}),[]);
  assert.deepEqual(archiveMonths65(archiveIndex,{from:'2026-12-05',to:'2026-12-08'},'2026-12-04'),[]);
  assert.deepEqual(archiveMonths65(indexFixture,october),[]);
});

function rangeFixture(){
  const dates=['2026-11-30','2026-12-01','2026-12-04','2026-12-05'];
  const quote=c=>({o:c.map(v=>v-1),h:c,l:c,c});
  const bench=(ts,dates,values)=>({ts,dates,spy:quote(values),qqq:quote(values)});
  const archiveBench=bench([1,2,3],dates.slice(0,3),[100,101,102]);
  const archive={stocks:{ts:[1,2,3],dates:dates.slice(0,3),
    factor_dates:['2026-11-01','2026-11-30','2026-12-02'],
    series:{A:{c:[10,21,30],o1:{[dates[0]]:9,[dates[1]]:20,[dates[2]]:29},
      gaps:{[dates[0]]:-1,[dates[1]]:2,[dates[2]]:3},
      factors:[[.01,1,1.1],[.02,2,2.1],[.03,3,3.1]]
    }}},bench:{ts:archiveBench.ts,dates:archiveBench.dates,SPY:archiveBench.spy,QQQ:archiveBench.qqq}};
  const hot={feed:bench([3,4],dates.slice(2),[104,105]),series:[{
    name:'A',src:'PERP',close:[32,33],open:[31,32],sigma_1d:.50,beta_spy:10,beta_qqq:11
  }]};
  return {dates,archive,hot};
}

test('archive and hot stitch in time order, slice by ET date, and hot wins overlaps',()=>{
  const {stitch65}=require('../daily_spaghetti.js');
  const {dates,archive,hot}=rangeFixture();
  const result=stitch65(hot,[archive],['A'],{from:dates[1],to:dates[2]});
  assert.deepEqual(result.feed.ts,[2,3]);
  assert.deepEqual(result.feed.dates,dates.slice(1,3));
  assert.deepEqual(result.feed.spy.c,[101,104]);
  assert.deepEqual(result.series[0].close,[21,32]);
  assert.deepEqual(result.series[0].open,[20,31]);
  assert.deepEqual(result.series[0].o1,[20,null]);
  assert.deepEqual(result.series[0].gaps,[2,null]);
  assert.equal(result.series[0].src,'PERP');
});

test('factor locking uses the latest prior record at the visible left edge with no future leak',()=>{
  const {factor65,stitch65,viewport65}=require('../daily_spaghetti.js');
  const {dates,archive,hot}=rangeFixture();
  const [row]=stitch65(hot,[archive],['A'],{from:dates[0],to:dates[3]}).series;
  assert.deepEqual(factor65(row,dates[1]),{date:'2026-11-30',sigma_1d:.02,beta_spy:2,beta_qqq:2.1});
  assert.deepEqual(factor65(row,'2026-10-28'),{});
  assert.equal(factor65({...row,factorHistory:[]},dates[2]).sigma_1d,.50);
  const bars=dates.map(session_date=>({session_date,slot:0}));
  const candles=[[99,100,99,100],[100,101,100,101],[101,104,101,104],[104,105,104,105]];
  const result=viewport65(bars,candles,[row],{start:1,end:2},false,'Vol','SPY').lines[0].points;
  close(result[1],(32/21-1)/(.02*Math.sqrt(1/6)));
});

test('exactly 45 sessions stay in 65m, longer calendar ranges fall back and Inspect clamps the same handoff',()=>{
  const {range65}=require('../daily_spaghetti.js');
  const dates=Array.from({length:47},(_,i)=>new Date(Date.UTC(2026,8,i+1)).toISOString().slice(0,10));
  const window={from:dates[0],to:dates.at(-1)};
  const bars=dates.flatMap(date=>Array(6).fill(date));
  assert.deepEqual(range65(bars,window),{...window,mode:'Daily'});
  const dailyDates=dates.slice(0,44),hotDates=dates.slice(42);
  assert.deepEqual(range65(dailyDates,window),{...window,mode:'65m'});
  assert.deepEqual(range65(dailyDates.concat(hotDates),window),{...window,mode:'Daily'});
  assert.deepEqual(range65(dates,window,true),{from:dates[2],to:window.to,mode:'65m',clamped:true});
  assert.deepEqual(range65(bars,{...window,from:dates[2]}),{...window,from:dates[2],mode:'65m'});
});

test('hot ranges issue no monthly requests and overlapping archive pairs are cached',async t=>{
  const {load65Range}=freshDaily();
  const {dates,archive,hot}=rangeFixture();
  const fetch=t.mock.method(globalThis,'fetch',async path=>({
    ok:true,json:async()=>path.includes('/bench_65m_arch/')?archive.bench:archive.stocks
  }));
  await load65Range(hot,['A'],archiveIndex,{from:dates[2],to:dates[3]});
  assert.equal(fetch.mock.callCount(),0);
  const window={from:dates[1],to:dates[3]};
  const [a,b]=await Promise.all([
    load65Range(hot,['A'],archiveIndex,window),load65Range(hot,['A'],archiveIndex,window)
  ]);
  assert.deepEqual(a,b);
  assert.deepEqual(fetch.mock.calls.map(call=>call.arguments[0]),[
    './hist65_arch/2026-12.json','./bench_65m_arch/2026-12.json'
  ]);
});

test('shared chart mounts keep mode controls, dual panes, range bar and tickers in DOM order',t=>{
  function element(tagName){
    return {
      tagName,children:[],attributes:{},
      append(...nodes){this.children.push(...nodes)},
      prepend(node){this.children.unshift(node)},
      replaceChildren(...nodes){this.children=nodes},
      insertBefore(node,reference){
        const index=this.children.indexOf(reference);
        this.children.splice(index<0?this.children.length:index,0,node);
      },
      setAttribute(key,value){this.attributes[key]=value},
      addEventListener(){}
    };
  }
  for(const [name,value] of Object.entries({
    document:{createElement:element},
    ResizeObserver:class{observe(){}},
    requestAnimationFrame:()=>1
  })){
    const original=globalThis[name];
    globalThis[name]=value;
    t.after(()=>{globalThis[name]=original});
  }
  const renderer=require('../radar_canvas.js');
  const root=element('section'),toolbar=element('div'),panel=element('div');
  root.append(toolbar,panel);
  const {chart,dateBar,legend}=renderer.chartRows(panel);
  const preset=element('button'),ticker=element('button');
  dateBar.append(preset);
  legend.append(ticker);
  renderer.mount(chart,{length:30,benchmark:'SPY',controls:toolbar,dateBar});
  assert.deepEqual(root.children,[toolbar,panel]);
  assert.deepEqual(toolbar.children.map(node=>node.className),['canvas-tools']);
  assert.deepEqual(panel.children,[chart,dateBar,legend]);
  assert.deepEqual(chart.children.filter(node=>node.tagName==='canvas')
    .map(node=>node.attributes['aria-label']),['Performance','SPY']);
  assert.equal(dateBar.children[0].attributes['aria-label'],'Visible range');
  assert.equal(dateBar.children[1],preset);
  assert.deepEqual(legend.children,[ticker]);
});

test('old deep-link ranges fetch only the anchor month and cut bars at the timestamp',async t=>{
  const {load65Range}=freshDaily();
  const {dates,archive,hot}=rangeFixture();
  const fetch=t.mock.method(globalThis,'fetch',async path=>({
    ok:true,json:async()=>path.includes('/bench_65m_arch/')?archive.bench:archive.stocks
  }));
  const result=await load65Range(hot,['A'],archiveIndex,
    {from:dates[0],to:dates[3],fromTs:1,anchorMonthOnly:true});
  assert.deepEqual(fetch.mock.calls.map(call=>call.arguments[0]),[
    './hist65_arch/2026-11.json','./bench_65m_arch/2026-11.json'
  ]);
  assert.equal(result.feed.ts[0],1);
  const hotOnly=await load65Range(hot,['A'],archiveIndex,
    {from:dates[2],to:dates[3],fromTs:hot.feed.ts.at(-1),anchorMonthOnly:true});
  assert.deepEqual(hotOnly.feed.ts,[hot.feed.ts.at(-1)]);
  assert.equal(fetch.mock.callCount(),2);
});
