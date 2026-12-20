const {test}=require('node:test');
const assert=require('node:assert/strict');
const {cumulative,normalized,viewport}=require('./prop65.js');
const bars=[{slot:5,session_date:'a'},{slot:0,session_date:'b'},{slot:1,session_date:'b',is_partial:true}];
const row={open:[95,200,220],close:[100,220,242],beta_qqq:2,sigma_1d:Math.sqrt(6)*.01};
const feed={bars,qqq_ohlc:bars.map(()=>[10,11,9,10]),symbols:{X:row}};
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-10);
test('RTH strips gap and compounds open to close',()=>{
  const v=cumulative(bars,row.open,row.close,true);
  near(v[0],0);near(v[1],.1);near(v[2],.21);
});
test('Total retains gap',()=>near(cumulative(bars,row.open,row.close,false)[2],1.42));
test('four modes scale daily volatility once',()=>{
  for(const [mode,expected] of Object.entries({Raw:.06,Beta:.02,Vol:6,'β+Vol':2}))
    near(normalized(.06,.02,row,mode),expected);
});
test('viewport zeros the opening bar',()=>{
  near(viewport(feed,1,2,false,'Raw').lines[0].points[1],.1);
  near(viewport(feed,1,2,true,'Raw').lines[0].points[0],0);
  near(viewport(feed,2,2,true,'Raw').lines[0].points[0],0);
});
test('missing quotes and factors stay missing, partial bars remain visible',()=>{
  assert.deepEqual(cumulative(bars,row.open,[100,null,242],true),[0,null,null]);
  assert.equal(normalized(.01,null,row,'Beta'),null);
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
  test('12..42 rebase and four modes '+(rth?'RTH':'Total'),()=>{
    let stock=1,market=1;
    for(let i=13;i<=42;i++){
      const ratio=prices[i]/prices[i-1];
      stock*=rth&&i%6===0?1.1:ratio;
      market*=rth&&i%6===0?1:ratio;
    }
    const raw=stock-1,beta=raw-2*(market-1);
    for(const [mode,expected] of Object.entries({Raw:raw,Beta:beta,Vol:raw*100,'β+Vol':beta*100})){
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
