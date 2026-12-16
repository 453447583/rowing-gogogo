import assert from 'node:assert/strict';
import { riverGates as g, riverHeights as y, currents, floats } from '../src/data/mirrorRiver.js';
assert.equal(g.length,y.length);
assert.equal(Math.max(...y),172);
assert.equal(y.at(-1),0);
let length=0;
for(let i=0;i<g.length;i++){
  const j=(i+1)%g.length;
  const distance=Math.hypot(g[i][0]-g[j][0],g[i][1]-g[j][1]);
  length+=distance;
  assert.ok(distance>8 && distance<33, 'gate spacing '+i);
  assert.ok(Math.abs(y[i]-y[j])/distance<.85,'grade '+i);
  for(let k=i+4;k<g.length && g.length-k+i>=4;k++)
    assert.ok(Math.hypot(g[i][0]-g[k][0],g[i][1]-g[k][1])>25,'overlap '+i+' '+k);
}
for(const [i,side] of currents){
  assert.ok(Math.abs(side)+3.2<11);
  assert.ok(floats.every(j=>Math.abs(i-j)>1));
}
console.log('Mirror River passed',g.length,Math.round(length));
