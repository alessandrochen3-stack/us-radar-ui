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
