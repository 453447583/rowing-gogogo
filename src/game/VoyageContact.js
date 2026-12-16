import { Box3, Matrix4, Vector3 } from 'three';

// Store only visible body triangles, in the moving body's local frame.
// The warning decal is a sibling and never enters this mesh.
export function rockSurface(body) {
  body.updateWorldMatrix(true, true);
  const inverse = body.matrixWorld.clone().invert();
  const bounds = new Box3(), triangles = [];
  body.traverseVisible(mesh => {
    if (!mesh.isMesh) return;
    const matrix = new Matrix4().multiplyMatrices(inverse, mesh.matrixWorld);
    const { index, attributes: { position } } = mesh.geometry;
    const vertices = Array.from({length: position.count}, (_, i) => {
      const v = new Vector3().fromBufferAttribute(position, i).applyMatrix4(matrix);
      bounds.expandByPoint(v);
      return v;
    });
    for (let i = 0; i < (index || position).count; i++)
      triangles.push(vertices[index ? index.getX(i) : i]);
  });
  // Reject entire mesh blocks before testing individual triangles. GLB index buffers
  // typically group neighbouring triangles together after meshopt encoding.
  const blocks=[];
  for(let start=0;start<triangles.length;start+=192){
    const box=new Box3(),end=Math.min(start+192,triangles.length);
    for(let i=start;i<end;i++)box.expandByPoint(triangles[i]);
    blocks.push({box,start,end});
  }
  return { bounds, triangles, blocks };
}

const axes = [new Vector3(1,0,0), new Vector3(0,1,0), new Vector3(0,0,1)];
// Continuous separating-axis test. Sweep the hull from waterline to deck
// against the moving surface, keeping the same time interval on every axis.
export function sweepRock(boat, f, surface, old, now) {
  const { bounds, triangles } = surface;
  const waterline = now.waterline || 0;
  const angle = now.roll || 0;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const top = Math.max(bounds.min.x*sin,bounds.max.x*sin)+Math.max(bounds.min.y*cos,bounds.max.y*cos);
  const bottom = Math.min(bounds.min.x*sin,bounds.max.x*sin)+Math.min(bounds.min.y*cos,bounds.max.y*cos);
  if (top + now.lift <= waterline || bottom + now.lift > Math.max(waterline,boat.pos.y-f.y)+.65) return;
  function local(p, state) {
    const x = p.x-f.x, z = p.z-f.z;
    return new Vector3(x*f.dz-z*f.dx-state.side, Math.max(state.waterline||0,p.y-f.y)+.325-state.lift, x*f.dx+z*f.dz);
  }
  const start = local(boat.prevPos || boat.pos, old), end = local(boat.pos, now);
  const half = new Vector3(1.15,.325,1.15);
  const path = new Box3().expandByPoint(start).expandByPoint(end).expandByVector(half);
  if (!angle && !path.intersectsBox(bounds)) return;
  if(angle && (path.max.z<bounds.min.z||path.min.z>bounds.max.z))return;
  const rotated=[new Vector3(),new Vector3(),new Vector3()];
  function rotate(v,k){return rotated[k].set(v.x*cos-v.y*sin,v.x*sin+v.y*cos,v.z)}
  const delta = end.clone().sub(start), edge = new Vector3(), axis = new Vector3();
  let first = Infinity, lo, hi;
  function overlaps(n,a,b,c) {
    const r = half.x*Math.abs(n.x)+half.y*Math.abs(n.y)+half.z*Math.abs(n.z);
    const x=a.dot(n), y=b.dot(n), z=c.dot(n), origin=start.dot(n), speed=delta.dot(n);
    const min=Math.min(x,y,z)-origin-r, max=Math.max(x,y,z)-origin+r;
    if (Math.abs(speed)<1e-10) return min<=0 && max>=0;
    lo=Math.max(lo,(speed>0?min:max)/speed);
    hi=Math.min(hi,(speed>0?max:min)/speed);
    return lo<=hi;
  }
  for(const block of surface.blocks){
   if(!angle&&!block.box.intersectsBox(path))continue;
   faces: for (let i=block.start; i<block.end; i+=3) {
    const a=angle?rotate(triangles[i],0):triangles[i];
    const b=angle?rotate(triangles[i+1],1):triangles[i+1];
    const c=angle?rotate(triangles[i+2],2):triangles[i+2];
    if(Math.max(a.y,b.y,c.y)+now.lift<=waterline)continue;
    if(Math.max(a.z,b.z,c.z)<path.min.z||Math.min(a.z,b.z,c.z)>path.max.z)continue;
    lo=0; hi=Math.min(first,1);
    for (const n of axes) if (!overlaps(n,a,b,c)) continue faces;
    if (!overlaps(axis.subVectors(b,a).cross(edge.subVectors(c,a)),a,b,c)) continue;
    for (let j=0; j<3; j++) {
      edge.subVectors(j===0?a:j===1?b:c,j===0?b:j===1?c:a);
      for (const n of axes) if (!overlaps(axis.crossVectors(edge,n),a,b,c)) continue faces;
    }
    first=lo;
    if (!first) break;
  }
   if(!first)break;
  }
  if (!Number.isFinite(first)) return;
  const p=start.addScaledVector(delta,first);
  const len=Math.hypot(p.x,p.z);
  const nx=len?(p.x*f.dz+p.z*f.dx)/len:-f.dx, nz=len?(p.z*f.dz-p.x*f.dx)/len:-f.dz;
  if (!first && delta.x*p.x+delta.z*p.z>0) return;
  return {nx,nz,x:f.x+(p.x+now.side)*f.dz+p.z*f.dx,z:f.z-(p.x+now.side)*f.dx+p.z*f.dz};
}

/** Horizontal half extents and vertical bounds in route coordinates (metres). */
export function envelope(h){
  const w=h.radius-.5;
  const [depth,bottom,top]=({
    ship:[1.65,-.65,4],sail:[1.5,-.5,5],raft:[1.35,-.55,2],cart:[1.65,-.4,3.2],
    jelly:[1.8,-1.7,3.6],duck:[1.65,-.45,4],beast:[1.8,-.7,3.2],crab:[1.7,-.4,3],
    gate:[.86,-.35,2.9],hammer:[1.45,-.4,3.3],beam:[.65,-.35,2.4],
    roller:[1.3,-.4,2.45],bar:[1,-.38,1.9],log:[.92,-.42,1.6],
    wheel:[.85,2-w,2+w],ball:[w,1-w,1+w],reef:[2.3,-1.1,4.2],fall:[2.45,-1.3,4.3],
  })[h.type]||[3,-1.8,4];
  return {w,depth,bottom,top,solid:!['jet','vortex','current','wind','gap'].includes(h.type)};
}

// Intersect the relative trajectory with an elliptic cylinder, clipping the same
// time interval on Y so a boat clearing the top does not hit an invisible wall.
export function sweep(boat,f,bounds,old,now,pad=1.15){
  const {w,depth,bottom,top}=bounds, W=w+pad,D=depth+pad;
  function local(p,state){
    const x=p.x-f.x,z=p.z-f.z;
    return [(x*f.dz-z*f.dx-state.side)/W,(x*f.dx+z*f.dz-(state.along||0))/D,p.y-f.y-state.lift];
  }
  const [x,z,y]=local(boat.prevPos||boat.pos,old),[u,v,h]=local(boat.pos,now);
  const dx=u-x,dz=v-z,dy=h-y;
  let lo=0,hi=1;
  const low=bottom-.65,high=top+.32;
  if(Math.abs(dy)<1e-8){
    if(y<low||y>high)return;
  }else{
    const a=(low-y)/dy,b=(high-y)/dy;
    lo=Math.max(lo,Math.min(a,b));hi=Math.min(hi,Math.max(a,b));
  }
  const a=dx*dx+dz*dz,b=x*dx+z*dz,c=x*x+z*z-1;
  if(a<1e-10){if(c>0)return}
  else{
    const disc=b*b-a*c;
    if(disc<0)return;
    lo=Math.max(lo,(-b-Math.sqrt(disc))/a);
    hi=Math.min(hi,(-b+Math.sqrt(disc))/a);
  }
  if(lo>hi)return;
  const inside=u*u+v*v<1;
  if(lo===0&&!inside&&u*x+v*z>0)return;
  const sx=x+lo*dx,sz=z+lo*dz;
  const len=Math.hypot(sx,sz);
  const X=len>1e-6?sx/len:0,Z=len>1e-6?sz/len:-1;
  const lateral=X*W+now.side,along=Z*D;
  const n=Math.hypot(X/W,Z/D);
  const nx=(X*f.dz/W+Z*f.dx/D)/n,nz=(-X*f.dx/W+Z*f.dz/D)/n;
  return {nx,nz,x:f.x+lateral*f.dz+along*f.dx,z:f.z-lateral*f.dx+along*f.dz};
}

export function deflect(boat,hit,f,side,elasticity=.14){
  const {nx,nz,x,z}=hit;
  const dx=boat.pos.x-x,dz=boat.pos.z-z;
  const distance=dx*nx+dz*nz;
  boat.pos.x=x+dx-distance*nx+.012*nx;
  boat.pos.z=z+dz-distance*nz+.012*nz;
  const dot=boat.vel.x*nx+boat.vel.y*nz;
  if(dot<0){
    boat.vel.x-=dot*(1+elasticity)*nx;boat.vel.y-=dot*(1+elasticity)*nz;
    const sign=Math.abs(nx*f.dz-nz*f.dx)>.1?Math.sign(nx*f.dz-nz*f.dx):side<0?1:-1;
    const glide=Math.min(8,-dot*.42)*sign;
    boat.vel.x+=glide*f.dz;boat.vel.y-=glide*f.dx;
  }
}
