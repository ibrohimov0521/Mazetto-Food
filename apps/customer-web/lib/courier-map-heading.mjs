/** Direction is derived only from a fresh courier fix and its own verified road geometry.
 * @param {{latitude:number,longitude:number} | null} fix
 * @param {readonly (readonly [number,number])[] | undefined} line
 */
export function customerRouteHeading(fix,line) {
  if (!fix || !Array.isArray(line) || line.length < 2) return null;
  const rad=Math.PI/180;
  const [a,b]=line[0] ?? [];
  if (!Number.isFinite(a)||!Number.isFinite(b)) return null;
  const meters=([lat,lng])=> Math.hypot((lat-fix.latitude)*111195,(lng-fix.longitude)*111195*Math.cos(fix.latitude*rad));
  // Never orient from a road that begins far away from this fix or from this order.
  if (meters([a,b])>110) return null;
  const upcoming=line.slice(1,16).find(point=>Math.hypot(point[0]-a,point[1]-b)>0.00008);
  if (!upcoming) return null;
  const [lat,lng]=upcoming;
  if(!Number.isFinite(lat)||!Number.isFinite(lng)) return null;
  const delta=(lng-b)*rad, from=a*rad, to=lat*rad;
  const y=Math.sin(delta)*Math.cos(to);
  const x=Math.cos(from)*Math.sin(to)-Math.sin(from)*Math.cos(to)*Math.cos(delta);
  return (Math.round(Math.atan2(y,x)/rad)+360)%360;
}
