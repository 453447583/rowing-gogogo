// Each reach spans six gates. The same samples drive rendering, race progress and buoyancy.
const knots = [
 [0,0],[0,-110],[-63,-196],[-22,-285],[100,-300],[192,-375],
 [147,-475],[40,-549],[62,-664],[188,-705],[310,-636],[421,-702],
 [540,-660],[558,-535],[460,-452],[362,-360],[332,-225],[392,-110],
 [526,-124],[641,-191],[750,-126],[761,8],[665,77],[547,42],
 [447,92],[441,208],[332,270],[225,219],[206,113],[133,60],
 [61,122],[0,106]
];
const heights = [[0,0],[24,0],[32,10],[46,80],[66,161],[76,172],[81,172],[85,157],[96,25],[100,4],[104,0],[192,0]];
export const riverGates = [], riverHeights = [];
for(let i=0;i<knots.length*6;i++){
  const k=Math.floor(i/6), t=i/6-k;
  riverGates.push([0,1].map(axis=>{
    const [a,b,c,d]=[-1,0,1,2].map(off=>knots[(k+off+knots.length)%knots.length][axis]);
    return b+.5*t*(c-a+t*(2*a-5*b+4*c-d+t*(3*(b-c)+d-a)));
  }));
  const j=heights.findIndex(([gate])=>gate>i);
  const [s,y]=heights[j-1], [e,h]=heights[j];
  riverHeights.push(y+(h-y)*(i-s)/(e-s));
}
export const currents = [[3,0],[17,-4],[28,3],[39,-3],[52,4],[64,-3],[79,0],[108,4],[122,-4],[141,3],[159,-3],[177,3]];
export const floats = [11,21,58,72,114,130,149,166,182];
