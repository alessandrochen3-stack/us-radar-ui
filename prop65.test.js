const {test}=require('node:test');
const assert=require('node:assert/strict');
const {cumulative,normalized,viewport,hotPreset,loadPropRange}=require('./prop65.js');
const bars=[{slot:5,session_date:'a'},{slot:0,session_date:'b'},{slot:1,session_date:'b',is_partial:true}];
const row={open:[95,200,220],close:[100,220,242],beta_qqq:2,sigma_1d:Math.sqrt(6)*.01};
const feed={bars,qqq_ohlc:bars.map(()=>[10,11,9,10]),symbols:{X:row}};
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-10);
test('RTH strips gap and compounds open to close',()=>{
  const v=cumulative(bars,row.open,row.close,true);
  near(v[0],0);near(v[1],.1);near(v[2],.21);
});
test('Total retains gap',()=>near(cumulative(bars,row.open,row.close,false)[2],1.42));
test('three modes scale daily volatility once',()=>{
  for(const [mode,expected] of Object.entries({Raw:.06,Vol:6,'β+Vol':2}))
    near(normalized(.06,.02,row,mode),expected);
});
test('viewport zeros the opening bar',()=>{
  near(viewport(feed,1,2,false,'Raw').lines[0].points[1],.1);
  near(viewport(feed,1,2,true,'Raw').lines[0].points[0],0);
  near(viewport(feed,2,2,true,'Raw').lines[0].points[0],0);
});
test('missing quotes and factors stay missing, partial bars remain visible',()=>{
  assert.deepEqual(cumulative(bars,row.open,[100,null,242],true),[0,null,null]);
  assert.equal(normalized(.01,null,row,'β+Vol'),null);
  assert.equal(normalized(.01,.02,{sigma_1d:0},'Vol'),null);
  const view=viewport(feed,0,2,true,'Raw');
  assert.equal(view.bars[2].is_partial,true);
  near(view.lines[0].points[2],.21);
});

const {bounds,zoom,preset,spread}=require('./radar_canvas.js');
const history=Array.from({length:90},(_,i)=>({slot:i%6,session_date:String(Math.floor(i/6))}));
const prices=history.map((_,i)=>100+i);
const sample={bars:history,qqq_ohlc:prices.map(p=>[p,p+1,p-1,p]),
  symbols:{X:{...row,open:prices.map(p=>p/1.1),close:prices}}};
for(const rth of [true,false]){
  test('12..42 rebase and three modes '+(rth?'RTH':'Total'),()=>{
    let stock=1,market=1;
    for(let i=13;i<=42;i++){
      const ratio=prices[i]/prices[i-1];
      stock*=rth&&i%6===0?1.1:ratio;
      market*=rth&&i%6===0?1:ratio;
    }
    const raw=stock-1,beta=raw-2*(market-1);
    const scale=100/Math.sqrt(30);
    for(const [mode,expected] of Object.entries({Raw:raw,Vol:raw*scale,'β+Vol':beta*scale})){
      const {points}=viewport(sample,12,42,rth,mode).lines[0];
      assert.equal(points.length,31);
      assert.equal(points[0],0);
      near(points[30],expected);
    }
  });
}
test('preset, pan and cursor zoom stay in bounds',()=>{
  assert.deepEqual(preset(90,89,30),{start:60,end:89});
  assert.deepEqual(preset(90,42,18),{start:25,end:42});
  assert.deepEqual(preset(90,42,90),{start:0,end:89});
  assert.deepEqual(bounds(90,-5,2),{start:0,end:5});
  assert.deepEqual(bounds(90,88,6),{start:84,end:89});
  assert.deepEqual(zoom(90,30,.5,11),{start:25,end:35});
  assert.deepEqual(zoom(90,89,1,1),{start:84,end:89});
  assert.deepEqual(zoom(90,42,.4,100),{start:0,end:89});
});
test('16 coincident gutter labels fit even at edges',()=>{
  for(const y of [10,160,300]){
    const rows=spread(Array(16).fill(y),10,300);
    assert.ok(rows[0]>=10&&rows.at(-1)<=300);
    rows.slice(1).forEach((v,i)=>assert.ok(v-rows[i]>=14));
  }
});

const daily=require('./daily_spaghetti.js');
const hot=require('./prop16_intraday.json');
const index=require('./hist65/index.json');
const hotFirst=hot.bars[0].session_date;
const latest=hot.bars.at(-1).session_date;

function archiveFetches(t){
  const requests=[];
  t.mock.method(globalThis,'fetch',async url=>{
    const path=url.split('?')[0];
    requests.push(path);
    return {ok:true,json:async()=>require(path)};
  });
  return requests;
}

test('cold 5D reset and all hot presets use only the PROP feed',async t=>{
  const requests=archiveFetches(t);
  assert.deepEqual(hotPreset(hot),hotPreset(hot,'5D'));
  const dates=[...new Set(hot.bars.map(bar=>bar.session_date))];
  for(const [label,count] of Object.entries({'3D':3,'5D':5,'10D':10,'15D':15})){
    const {feed,start,end}=hotPreset(hot,label);
    assert.equal(feed,hot);
    assert.equal(end,hot.bars.length-1);
    const expected=dates.slice(-count);
    assert.deepEqual(feed.bars.slice(start,end+1),hot.bars.filter(bar=>expected.includes(bar.session_date)));
  }
  assert.equal((await loadPropRange(hot,{from:hotFirst,to:latest},daily)).feed,hot);
  assert.deepEqual(requests,[]);
});

test('PROP 3D keeps every bar on exactly three ET dates across the Dec 24 half-day',()=>{
  const dates=['2026-12-22','2026-12-23','2026-12-24','2026-12-28'];
  const bars=dates.flatMap(session_date=>Array.from({length:session_date===dates[2]?4:6},
    (_,slot)=>({session_date,slot})));
  const {start,end}=hotPreset({bars},'3D');
  const visible=bars.slice(start,end+1);
  assert.deepEqual([...new Set(visible.map(bar=>bar.session_date))],dates.slice(1));
  assert.deepEqual(visible,bars.slice(6));
  assert.equal(visible.length,16);
});

test('PROP stitches Jul/Aug QQQ and all 16 symbols with SKHY gaps and PIT factors',async t=>{
  const requests=archiveFetches(t);
  const {feed,start,end}=await loadPropRange(hot,{from:'2026-07-01',to:'2026-08-31'},daily,index);
  assert.deepEqual(requests.sort(),['bench_65m_arch','hist65_arch'].flatMap(dir=>
    ['2026-07','2026-08'].map(month=>'./'+dir+'/'+month+'.json')));
  assert.deepEqual(Object.keys(feed.symbols),Object.keys(hot.symbols));
  assert.equal(Object.keys(feed.symbols).length,16);
  assert.deepEqual(feed.bars[start],{ts:'2026-07-01 09:30',session_date:'2026-07-01',slot:0});
  assert.equal(feed.bars[end].session_date,'2026-08-31');
  const qqq=require('./bench_65m_arch/2026-07.json').QQQ;
  assert.deepEqual(feed.qqq_ohlc[start],[qqq.o[0],qqq.h[0],qqq.l[0],qqq.c[0]]);
  const skhy=feed.symbols.SKHY;
  assert.equal(skhy.open[start],null);
  assert.equal(skhy.close[start],null);
  assert.ok(skhy.factorHistory.length>0);
  for(const mode of ['Raw','Vol','β+Vol']){
    const {lines,candles}=viewport(feed,start,end,true,mode);
    assert.equal(lines.find(line=>line.name==='SKHY').points[0],null);
    assert.ok(lines.every(line=>line.points.some(Number.isFinite)));
    if(mode!=='Raw'){
      const points=lines.find(line=>line.name==='SKHY').points;
      assert.equal(feed.bars[points.findIndex(Number.isFinite)].session_date,'2026-08-17');
    }
    assert.ok([...lines.flatMap(line=>line.points),...candles.flat()]
      .every(value=>value===null||Number.isFinite(value)));
  }
});

test('PROP retains hot bars, QQQ and quotes on archive overlap',async t=>{
  const requests=archiveFetches(t);
  const {feed}=await loadPropRange(hot,{from:'2026-12-01',to:latest},daily,index);
  const first=feed.bars.findIndex(bar=>bar.session_date===hotFirst);
  assert.ok(first>0);
  assert.deepEqual(feed.bars.slice(first),hot.bars);
  assert.deepEqual(feed.qqq_ohlc.slice(first),hot.qqq_ohlc);
  for(const [name,row] of Object.entries(feed.symbols)){
    assert.deepEqual(row.open.slice(first),hot.symbols[name].open);
    assert.deepEqual(row.close.slice(first),hot.symbols[name].close);
  }
  assert.deepEqual(requests,['./hist65_arch/2026-12.json','./bench_65m_arch/2026-12.json']);
});

test('PROP rejects >45 sessions before fetching full history or after counting partial shards',async t=>{
  const requests=archiveFetches(t);
  const limit=/45 sessions or fewer/;
  await assert.rejects(loadPropRange(hot,{from:'2026-07-01',to:latest},daily,index),limit);
  assert.deepEqual(requests,[]);
  await assert.rejects(loadPropRange(hot,{from:'2026-07-02',to:'2026-09-10'},daily,index),limit);
  assert.ok(requests.length>0&&requests.length<=6);
  const {feed}=await loadPropRange(hot,{from:'2026-07-01',to:'2026-09-02'},daily,index);
  assert.equal(new Set(feed.bars.map(bar=>bar.session_date)).size,45);
});

test('RTH compounds across a missing close within the same session',()=>{
  const session=[0,1,2,3].map(slot=>({slot,session_date:'2026-12-28'}));
  for(const gap of [null,NaN]){
    const returns=cumulative(session, [100,100,100,120], [100,gap,120,132], true);
    assert.equal(returns[1],null);
    near(returns[2],.20);
    near(returns[3],.32);
  }
});
