'use strict';
/* Road Trip Map, part 1 of 3: helpers, map math, trip loading, GPS, navigation, Drive and Day tabs. */
const VERSION = '1.3.0';

/* ============================== helpers ============================== */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const LS = {
  get(k, d){ try{ const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); }catch(e){ return d; } },
  set(k, v){ try{ localStorage.setItem(k, JSON.stringify(v)); return true; }catch(e){ return false; } },
  del(k){ try{ localStorage.removeItem(k); }catch(e){} },
  keys(prefix){ const out=[]; try{ for(let i=0;i<localStorage.length;i++){ const k=localStorage.key(i); if(k.startsWith(prefix)) out.push(k); } }catch(e){} return out; }
};
const clamp = (v,a,b) => Math.max(a, Math.min(b, v));
const pad2 = n => String(n).padStart(2,'0');
const dateKey = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}`;
const keyToDate = k => { const [y,m,d] = k.split('-').map(Number); return new Date(y, m-1, d); };
const fmtTime = ms => new Date(ms).toLocaleTimeString([], {hour:'numeric', minute:'2-digit'});
/* Time in a given zone; adds the zone name only when it differs from the phone's clock */
function fmtTimeZ(ms, zone){
  if(!zone) return fmtTime(ms);
  try{ if(zoneOffsetMin(zone, ms) === -new Date(ms).getTimezoneOffset()) return fmtTime(ms);
    return new Date(ms).toLocaleTimeString([], {hour:'numeric', minute:'2-digit', timeZone: zone, timeZoneName: 'short'}); }catch(e){ return fmtTime(ms); }
}
const fmtMi = mi => mi == null || !isFinite(mi) ? '—' : (mi < 10 ? mi.toFixed(1) : Math.round(mi).toLocaleString());
function fmtDur(h){ if(h == null || !isFinite(h)) return '—'; const m = Math.round(h*60); if(m < 60) return m + ' min'; return Math.floor(m/60) + ' h ' + pad2(m%60) + ' m'; }
function fmtWheel(sec){ const m = Math.round((sec||0)/60); return Math.floor(m/60) + ':' + pad2(m%60); }
function fmtDateShort(k){ return keyToDate(k).toLocaleDateString([], {weekday:'short', month:'short', day:'numeric'}); }
function toast(msg, ms = 2600){ const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(() => t.hidden = true, ms); }
function telHref(p){ const d = String(p).replace(/\D/g,''); return 'tel:+' + (d.length === 10 ? '1' + d : d); }
function dirHref(lat, lon, name){ return `https://maps.apple.com/?daddr=${lat},${lon}&dirflg=d&q=${encodeURIComponent(name||'')}`; }
const CARD = ['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];
const cardinal = deg => CARD[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];

/* ============================== geo math ============================== */
const D2R = Math.PI / 180, R_MI = 3958.8;
function hav(lat1, lon1, lat2, lon2){
  const p1 = lat1*D2R, p2 = lat2*D2R, dp = p2-p1, dl = (lon2-lon1)*D2R;
  const h = Math.sin(dp/2)**2 + Math.cos(p1)*Math.cos(p2)*Math.sin(dl/2)**2;
  return 2 * R_MI * Math.asin(Math.min(1, Math.sqrt(h)));
}
function bearing(lat1, lon1, lat2, lon2){
  const p1 = lat1*D2R, p2 = lat2*D2R, dl = (lon2-lon1)*D2R;
  const y = Math.sin(dl)*Math.cos(p2), x = Math.cos(p1)*Math.sin(p2) - Math.sin(p1)*Math.cos(p2)*Math.cos(dl);
  return (Math.atan2(y, x)/D2R + 360) % 360;
}
function merc(lon, lat){ const s = Math.sin(clamp(lat,-85,85)*D2R); return [(lon+180)/360, 0.5 - Math.log((1+s)/(1-s))/(4*Math.PI)]; }
function unmerc(x, y){ return [x*360 - 180, Math.atan(Math.sinh(Math.PI*(1 - 2*y)))/D2R]; }

/* A polyline with cumulative miles. coords = [[lon,lat],...] */
function makeLine(coords){
  const pts = [];
  for(const c of coords){ if(!c || c.length < 2) continue; const l = pts[pts.length-1]; if(!l || l[0] !== c[0] || l[1] !== c[1]) pts.push([+c[0], +c[1]]); }
  const cum = [0];
  for(let i = 1; i < pts.length; i++) cum.push(cum[i-1] + hav(pts[i-1][1], pts[i-1][0], pts[i][1], pts[i][0]));
  return { pts, cum, total: cum[cum.length-1] || 0, m: pts.map(p => merc(p[0], p[1])) };
}
/* Remove A,B,A out-and-back spikes (town-center detours) unless B is a planned stop. */
function despur(coords, keep){
  const out = [];
  const isKeep = p => keep.some(k => hav(p[1], p[0], k[1], k[0]) < 0.6);
  for(const p of coords){
    out.push(p);
    while(out.length >= 3){
      const a = out[out.length-3], b = out[out.length-2], c = out[out.length-1];
      if(a[0] === c[0] && a[1] === c[1] && !isKeep(b)){ out.pop(); out.pop(); } else break;
    }
  }
  return out;
}
/* Nearest point on a line. hint (miles) keeps progress continuous on out-and-back roads. */
const isLoop = line => line.pts.length > 3 && line.total > 5 && hav(line.pts[0][1], line.pts[0][0], line.pts[line.pts.length-1][1], line.pts[line.pts.length-1][0]) < 1;
function project(line, lat, lon, hint){
  const P = line.pts, n = P.length;
  if(n === 0) return null;
  if(n === 1) return { prog: 0, dist: hav(lat, lon, P[0][1], P[0][0]), i: 0 };
  const kx = Math.cos(lat*D2R) * 69.172, ky = 69.0;
  let best = null;
  for(let i = 0; i < n-1; i++){
    const ax = (P[i][0]-lon)*kx, ay = (P[i][1]-lat)*ky, bx = (P[i+1][0]-lon)*kx, by = (P[i+1][1]-lat)*ky;
    const dx = bx-ax, dy = by-ay, L2 = dx*dx + dy*dy;
    const t = L2 > 0 ? clamp(-(ax*dx + ay*dy)/L2, 0, 1) : 0;
    const dist = Math.hypot(ax + t*dx, ay + t*dy);
    const prog = line.cum[i] + t*(line.cum[i+1] - line.cum[i]);
    let score = dist;
    if(hint != null){ const j = prog - hint; score += j < 0 ? -j*0.06 : j*0.012; }
    if(!best || score < best.score) best = { score, dist, prog, i, t };
  }
  return best;
}
function pointAt(line, prog){
  const P = line.pts, C = line.cum;
  if(P.length < 2) return P[0] ? [P[0][0], P[0][1], 0] : null;
  prog = clamp(prog, 0, line.total);
  let lo = 0, hi = C.length - 1;
  while(hi - lo > 1){ const mid = (lo+hi) >> 1; if(C[mid] <= prog) lo = mid; else hi = mid; }
  const seg = C[hi] - C[lo] || 1, t = (prog - C[lo]) / seg;
  const a = P[lo], b = P[hi];
  return [a[0] + (b[0]-a[0])*t, a[1] + (b[1]-a[1])*t, bearing(a[1], a[0], b[1], b[0])];
}

/* ============================== time zones ============================== */
const TZ = { ET:'America/New_York', EDT:'America/New_York', EST:'America/New_York', CT:'America/Chicago', CDT:'America/Chicago', CST:'America/Chicago',
  MT:'America/Denver', MDT:'America/Denver', AZ:'America/Phoenix', PT:'America/Los_Angeles', PDT:'America/Los_Angeles', PST:'America/Los_Angeles' };
function zoneOffsetMin(zone, utcMs){
  const f = new Intl.DateTimeFormat('en-US', {timeZone: zone, hourCycle:'h23', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit'});
  const p = {}; for(const x of f.formatToParts(new Date(utcMs))) p[x.type] = x.value;
  return Math.round((Date.UTC(+p.year, +p.month-1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(utcMs/1000)*1000) / 60000);
}
function wallToUtc(dKey, h, m, zone){
  const [y, mo, d] = dKey.split('-').map(Number);
  const guess = Date.UTC(y, mo-1, d, h, m);
  let off = zoneOffsetMin(zone, guess), t = guess - off*60000;
  const off2 = zoneOffsetMin(zone, t); if(off2 !== off) t = guess - off2*60000;
  return t;
}
function abbrToZone(abbr, dKey){
  if(!abbr) return null;
  abbr = abbr.toUpperCase();
  if(abbr === 'MST'){ // Arizona in summer-time season, Mountain otherwise
    const t = wallToUtc(dKey, 12, 0, 'America/Denver');
    return zoneOffsetMin('America/Denver', t) === -360 ? 'America/Phoenix' : 'America/Denver';
  }
  return TZ[abbr] || null;
}
/* "6:15 PM MT" -> {h,m,abbr}; "Noon" -> 12:00 */
function parseClock(s){
  if(!s) return null;
  if(/^noon\b/i.test(s.trim())) return { h: 12, m: 0, abbr: null };
  const r = /^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)(?:\s+([A-Z]{2,3}))?/i.exec(s.trim());
  if(!r) return null;
  let h = +r[1] % 12; if(/pm/i.test(r[3])) h += 12;
  return { h, m: +(r[2]||0), abbr: r[4] ? r[4].toUpperCase() : null };
}

/* ============================== road snapping ============================== */
/* Trip files carry rough route lines. With signal, the app asks OpenStreetMap routing (OSRM) for the real
   road path through anchor points taken from the rough line, then keeps the result on the phone for offline use. */
const ROUTERS = ['https://router.project-osrm.org/route/v1/driving/', 'https://routing.openstreetmap.de/routed-car/route/v1/driving/'];
function polyDecode(str, prec = 5){
  const f = 10 ** prec, out = []; let i = 0, lat = 0, lng = 0;
  while(i < str.length){
    for(const which of [0, 1]){
      let b, shift = 0, res = 0;
      do{ b = str.charCodeAt(i++) - 63; res |= (b & 0x1f) << shift; shift += 5; }while(b >= 0x20);
      const dv = (res & 1) ? ~(res >> 1) : (res >> 1);
      if(which === 0) lat += dv; else lng += dv;
    }
    out.push([lng / f, lat / f]);
  }
  return out;
}
function polyEncode(pts, prec = 5){
  const f = 10 ** prec; let out = '', pl = 0, pg = 0;
  const enc = v => { v = v < 0 ? ~(v << 1) : (v << 1); let s = ''; while(v >= 0x20){ s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  for(const [lon, lat] of pts){ const la = Math.round(lat * f), lo = Math.round(lon * f); out += enc(la - pl) + enc(lo - pg); pl = la; pg = lo; }
  return out;
}
/* Douglas-Peucker in miles */
function simplifyLine(pts, tol){
  if(pts.length < 3) return pts;
  const P = pts.map(p => [p[0] * Math.cos(p[1] * D2R) * 69.172, p[1] * 69.0]);
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while(stack.length){
    const [a, b] = stack.pop(); const [ax, ay] = P[a], [bx, by] = P[b], dx = bx - ax, dy = by - ay, L = dx*dx + dy*dy;
    let md = 0, mi = -1;
    for(let i = a + 1; i < b; i++){ const t = L ? clamp(((P[i][0]-ax)*dx + (P[i][1]-ay)*dy) / L, 0, 1) : 0; const d = Math.hypot(P[i][0]-ax-t*dx, P[i][1]-ay-t*dy); if(d > md){ md = d; mi = i; } }
    if(md > tol){ keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
function hashStr(s){ let h = 5381; for(let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
/* How the road line is found: route the fastest way between the day's start, its stops and its end, then check the
   trip file's line. Wherever the route strays more than 4.5 miles from it (12 miles at a waypoint town, so interstate
   bypasses are fine), pin the route to that point, with its direction of travel, and ask again. Few pins = few detours. */
function roadCandidates(rough, d){
  const stops = (d.stops || []).map(s => [s.lon, s.lat]), wps = (d.waypoints || []).map(w => [w.lon, w.lat]);
  const isStop = p => stops.some(s => hav(p[1], p[0], s[1], s[0]) < 0.6);
  const isTown = p => wps.some(w => hav(p[1], p[0], w[1], w[0]) < 0.3);
  const pts = rough.slice();
  for(let changed = true; changed;){   // drop little spikes (a quick detour into a town center and back)
    changed = false;
    for(let i = 1; i < pts.length - 1; i++){
      const a = pts[i-1], p = pts[i], c = pts[i+1];
      if(isStop(p)) continue;
      const lin = hav(a[1], a[0], p[1], p[0]), lout = hav(p[1], p[0], c[1], c[0]);
      const turn = Math.abs(((bearing(p[1], p[0], c[1], c[0]) - bearing(a[1], a[0], p[1], p[0]) + 540) % 360) - 180);
      if(turn > 110 && Math.min(lin, lout) < 3){ pts.splice(i, 1); changed = true; break; }
    }
  }
  return pts.map((p, i) => {
    let b = null;
    if(i > 0 && i < pts.length - 1){ const b1 = bearing(pts[i-1][1], pts[i-1][0], p[1], p[0]) * D2R, b2 = bearing(p[1], p[0], pts[i+1][1], pts[i+1][0]) * D2R;
      b = Math.round((Math.atan2(Math.sin(b1) + Math.sin(b2), Math.cos(b1) + Math.cos(b2)) / D2R + 360) % 360); }
    return { p, i, b, stop: isStop(p), town: isTown(p) };
  });
}
function roadKey(rough, d){
  const f = a => a.map(p => (+p[0]).toFixed(4) + ',' + (+p[1]).toFixed(4)).join(';');
  return hashStr('v2|' + f(rough) + '|' + f((d.stops || []).map(s => [s.lon, s.lat])) + '|' + f((d.waypoints || []).map(w => [w.lon, w.lat])));
}
function distToLine(p, L){
  const kx = Math.cos(p[1] * D2R) * 69.172, ky = 69.0; let best = 1e9;
  for(let i = 0; i < L.length - 1; i++){
    const ax = (L[i][0]-p[0])*kx, ay = (L[i][1]-p[1])*ky, bx = (L[i+1][0]-p[0])*kx, by = (L[i+1][1]-p[1])*ky;
    if((ax > best && bx > best) || (ax < -best && bx < -best) || (ay > best && by > best) || (ay < -best && by < -best)) continue;
    const dx = bx-ax, dy = by-ay, L2 = dx*dx + dy*dy, t = L2 ? clamp(-(ax*dx + ay*dy) / L2, 0, 1) : 0;
    const dd = Math.hypot(ax + t*dx, ay + t*dy); if(dd < best) best = dd;
  }
  return best;
}
const pause = ms => new Promise(res => setTimeout(res, ms));
async function osrmRoute(anch){
  const coords = anch.map(a => a.p[0].toFixed(5) + ',' + a.p[1].toFixed(5)).join(';');
  const pin = (a, k) => k === 0 || k === anch.length - 1 || a.stop || a.b == null;
  const extra = '&bearings=' + anch.map((a, k) => pin(a, k) ? '' : a.b + ',60').join(';') + '&radiuses=' + anch.map((a, k) => pin(a, k) ? '' : '1500').join(';');
  for(const base of ROUTERS){
    for(const useB of [true, false]){
      try{
        const c = new AbortController(), tm = setTimeout(() => c.abort(), 20000);
        const r = await fetch(base + coords + '?overview=full&geometries=polyline6&steps=false' + (useB ? extra : ''), { signal: c.signal }); clearTimeout(tm);
        await pause(1100);   // the public routers ask for one request a second
        if(r.status === 429 || r.status >= 500) break;
        const j = await r.json();
        if(j.code === 'Ok' && j.routes?.[0]) return { pts: polyDecode(j.routes[0].geometry, 6), mi: j.routes[0].distance / 1609.344 };
      }catch(e){ await pause(1100); break; }
    }
  }
  return null;
}
async function snapLine(rough, d){
  const C = roadCandidates(rough, d);
  let anch = C.filter((c, k) => k === 0 || k === C.length - 1 || c.stop), res = null;
  for(let it = 0; it < 6; it++){
    res = await osrmRoute(anch); if(!res) return null;
    const viol = C.filter(c => !anch.includes(c)).map(c => ({ c, x: distToLine(c.p, res.pts) - (c.town ? 12 : 4.5) })).filter(v => v.x > 0).sort((a, b) => b.x - a.x);
    if(!viol.length) break;
    const pick = []; for(const v of viol){ if(pick.length >= 3) break; if(pick.every(q => Math.abs(q.c.i - v.c.i) > 3)) pick.push(v); }
    anch = anch.concat(pick.map(v => v.c)).sort((a, b) => a.i - b.i);
  }
  return res;
}
function roadFor(roads, d, kind){
  const rough = kind === 'route' ? d._roughRoute : d._roughSide;
  if(!rough || rough.length < 2) return null;
  const e = roads[d.day + '-' + kind];
  if(!e || e.h !== roadKey(rough, d)) return null;
  try{ return polyDecode(e.p); }catch(err){ return null; }
}
async function snapRoads(force){
  if(S.snapping || !navigator.onLine || !S.trip || S.trip.snap_roads === false) return;
  const id = S.tripId, t = S.trip;
  if(!force && LS.get('rt.roadsFail.' + id, 0) > Date.now() - 6 * 3600e3) return;
  S.snapping = true; renderSnapStatus();
  const roads = LS.get('rt.roads.' + id, {});
  if(!Object.keys(roads).length || force) toast('Matching route lines to real roads… (about a minute)', 4000);
  let changed = 0, failed = 0;
  for(const d of t.days){
    for(const kind of ['route', 'side']){
      if(S.tripId !== id) { S.snapping = false; return; }
      const rough = kind === 'route' ? d._roughRoute : d._roughSide;
      if(!rough || rough.length < 2) continue;
      const len = rough.reduce((s, p, i) => i ? s + hav(rough[i-1][1], rough[i-1][0], p[1], p[0]) : 0, 0);
      if(len < 0.5) continue;
      const h = roadKey(rough, d), k = d.day + '-' + kind;
      if(!force && roads[k] && roads[k].h === h) continue;
      const res = await snapLine(rough, d);
      if(res){ roads[k] = { h, p: polyEncode(simplifyLine(res.pts, 0.012)), mi: Math.round(res.mi * 10) / 10, at: Date.now() }; changed++; LS.set('rt.roads.' + id, roads); }
      else failed++;
      S.snapProgress = `Day ${d.day}${kind === 'side' ? ' side trip' : ''}`; renderSnapStatus();
    }
  }
  S.snapping = false; S.snapProgress = null;
  if(failed) LS.set('rt.roadsFail.' + id, Date.now()); else LS.del('rt.roadsFail.' + id);
  if(changed && S.tripId === id){
    prepTrip(S.trip);
    const st = S.real; if(st && st.anchor) st.anchor.lineDay = null;   // progress on the old lines no longer applies
    S.geo = null; S.hint = null; if(S.fix) handleGeo(S.fix);
    MAP.setTrip(S.trip); if(!MAP.view.follow){ if(MAP.view.mode === 'loop') MAP.fitLoop(); else MAP.fitDay(curDay()); }
    renderAll(); toast(`Road lines updated (${changed})`);
  }
  renderSnapStatus();
}
function snapCounts(){
  const t = S.trip; let n = 0, ok = 0;
  for(const d of t.days){ if(d._roughRoute && d._roughRoute.length >= 2 && !(d._route.total < 0.5 && !d._snapped.route)){ n++; if(d._snapped.route) ok++; } if(d._roughSide){ n++; if(d._snapped.side) ok++; } }
  return { n, ok };
}
function renderSnapStatus(){
  const el = document.getElementById('snapStatus'); if(!el || !S.trip) return;
  const c = snapCounts();
  if(S.trip.snap_roads === false){ el.textContent = 'Road matching is off for this trip (the trip file says snap_roads: false), so its route points stay on the phone.'; return; }
  el.textContent = S.snapping ? `Matching road lines to real roads… (${S.snapProgress || 'starting'})` : c.ok === c.n ? `All ${c.n} route lines follow real roads.` : `${c.ok} of ${c.n} route lines follow real roads${navigator.onLine ? '' : ' (the rest update next time there\'s signal)'}.`;
}

/* ============================== state ============================== */
const S = {
  settings: Object.assign({ speed:'auto', wake:true, theme:'auto', headingUp:false, big:false, streets:true, radar:false, radarLoop:false }, LS.get('rt.settings', {})),
  index: [], tripId: null, trip: null,
  tab: 'drive', viewDay: null,
  fix: null, geo: null, hint: null, sideMax: {}, lastHdg: null,
  gps: { state: 'off', err: null, watch: null },
  real: null, sim: null,
  wx: {}, wxBusy: {}, wxErr: {},
  ui: { campOpen: false, legPick: null, drvDay: null },
  drvEdits: {},
};
function saveSettings(){ LS.set('rt.settings', S.settings); }
/* During a simulated drive, "now" follows the simulation clock */
const nowMs = () => S.sim ? S.sim.clock : Date.now();
/* Words that depend on the trip: "vehicle": "car" stays in hotels, "cabin" stays in cabins; neither tows a camper */
const isCar = () => S.trip?.vehicle === 'car', isCabin = () => S.trip?.vehicle === 'cabin';
const noTow = () => isCar() || isCabin();
const WORDS = {
  camper: { camp: 'camp', Camp: 'Camp', hookups: 'Hookups', towing: 'towing', Towing: 'Towing', tows: 'tows', side: 'Truck only', sideShort: 'truck' },
  car: { camp: 'hotel', Camp: 'Hotel', hookups: 'Hotel', towing: 'driving', Towing: 'Driving', tows: 'drives', side: 'Side trip', sideShort: 'side trip' },
  cabin: { camp: 'cabin', Camp: 'Cabin', hookups: 'Cabin', towing: 'driving', Towing: 'Driving', tows: 'drives', side: 'Side trip', sideShort: 'side trip' },
};
const W = k => WORDS[isCabin() ? 'cabin' : isCar() ? 'car' : 'camper'][k];

/* ============================== trip loading ============================== */
async function fetchJSON(url, opts){ const r = await fetch(url, opts); if(!r.ok) throw new Error(url + ': HTTP ' + r.status); return r.json(); }

async function loadIndex(){
  let list = [];
  try{ list = (await fetchJSON('trips/index.json', {cache:'no-cache'})).trips || []; }catch(e){ console.warn('index', e); }
  const imported = LS.get('rt.imported', {});
  for(const id of Object.keys(imported)) list.push({ id, name: imported[id].name, start: imported[id].start, end: imported[id].end, imported: true });
  S.index = list;
}
async function getTripData(entry){
  if(entry.imported) return LS.get('rt.trip.' + entry.id, null);
  const base = 'trips/';
  const t = await fetchJSON(base + (entry.file || entry.id + '.trip.json'), {cache:'no-cache'});
  if(t.routes_file && t.days.some(d => !d.route)){
    try{
      const r = await fetchJSON(base + t.routes_file, {cache:'no-cache'});
      for(const d of t.days){ const g = r.days?.[String(d.day)]; if(g){ d.route = d.route || g.route; d.side_trip = d.side_trip || g.side_trip; } }
    }catch(e){ console.warn('routes file', e); }
  }
  return t;
}
function prepTrip(t){
  t.camps = t.camps || {};
  t.days = (t.days || []).slice().sort((a,b) => a.day - b.day);
  const sp = t.towing_speeds_mph || {};
  t._spd = { interstate: sp.interstate || 57, two_lane: sp.two_lane || 45 };
  t._homeZone = t.home_tz || Intl.DateTimeFormat().resolvedOptions().timeZone;
  prepDrivers(t);
  t._total = t.days.length ? (t.days[t.days.length-1].odometer_end || t.days.reduce((s,d) => s + (d.tow_miles||0) + (d.truck_miles||0), 0)) : 0;
  let prevZone = t._homeZone;
  const roads = LS.get('rt.roads.' + S.tripId, {});
  t.days.forEach((d, idx) => {
    const stops = d.stops || [], wps = d.waypoints || [];
    const keep = stops.map(s => [s.lon, s.lat]);
    let r = (d.route && d.route.length >= 2) ? d.route : wps.map(w => [w.lon, w.lat]);
    d._roughRoute = despur(r, keep);
    d._roughSide = (d.side_trip && d.side_trip.length >= 2) ? despur(d.side_trip, keep) : null;
    const sr = roadFor(roads, d, 'route'), ss = roadFor(roads, d, 'side');
    d._route = makeLine(sr || d._roughRoute);
    d._side = d._roughSide ? makeLine(ss || d._roughSide) : null;
    d._snapped = { route: !!sr, side: !!ss };
    const plan = d.tow_miles || 0;
    const sc = d._route.total > 1 && plan > 0 ? plan / d._route.total : 1;
    d._scale = sr ? 1 : (sc > 0.7 && sc < 1.4 ? sc : 1);   // real road miles need no scaling
    d._camp = d.camp ? t.camps[d.camp] : null;
    const endPt = d._route.pts[d._route.pts.length-1];
    const lastWp = wps[wps.length-1];
    d._dest = d._camp ? { name: d._camp.name, lat: d._camp.lat, lon: d._camp.lon }
      : lastWp ? { name: lastWp.name, lat: lastWp.lat, lon: lastWp.lon } : endPt ? { name: d.to || 'Destination', lat: endPt[1], lon: endPt[0] } : null;
    d._planMi = (d.tow_miles || 0) + (d.truck_miles || 0);
    d._speed = d.road === 'two_lane' ? t._spd.two_lane : d.road === 'mixed' ? Math.round((t._spd.interstate + t._spd.two_lane)/2) : t._spd.interstate;
    d._roadLabel = d.road === 'two_lane' ? 'two-lane' : d.road === 'mixed' ? 'mixed roads' : 'interstate';
    // side trip start position on the main route (side trips usually start at camp)
    if(d._side){ const s0 = d._side.pts[0]; const pr = project(d._route, s0[1], s0[0], null); d._sideStartOnRoute = pr ? pr.prog : d._route.total; }
    // schedule times -> absolute
    let zone = prevZone;
    d._sched = (d.schedule || []).map(it => {
      const c = parseClock(it.time); let ms = null;
      if(c){ const z = abbrToZone(c.abbr, d.date); if(z) zone = z; ms = wallToUtc(d.date, c.h, c.m, zone); }
      return Object.assign({}, it, { _ms: ms, _zone: c ? zone : null });
    });
    prevZone = abbrToZone(d.sun?.tzabbr, d.date) || zone;
    d._items = buildItems(d);
    d._legs = buildLegs(d);
    d._idx = idx;
  });
  return t;
}
function shortName(n){ return String(n).split(/ — | \(|, /)[0].trim(); }
function buildItems(d){
  const items = [];
  const near = (a, b) => hav(a.lat, a.lon, b.lat, b.lon) < 0.6;
  const loop = isLoop(d._route); let stopHint = 0;
  for(const s of (d.stops || [])){
    const pr = project(d._route, s.lat, s.lon, loop ? stopHint : null); stopHint = pr.prog;
    const ps = d._side ? project(d._side, s.lat, s.lon, null) : null;
    const onSide = ps && (d._route.total < 0.5 || ps.dist + 0.3 < pr.dist);
    items.push({ name: s.name, short: shortName(s.name), kind: s.kind || 'stop', lat: s.lat, lon: s.lon, line: onSide ? 'side' : 'route', prog: onSide ? ps.prog : pr.prog, off: onSide ? ps.dist : pr.dist, alias: [] });
  }
  const dest = d._dest;
  let hint = 0;
  for(const w of (d.waypoints || []).slice(1)){
    const pr = project(d._route, w.lat, w.lon, hint); if(!pr) continue;
    hint = pr.prog;
    if(dest && near(w, dest)) continue;
    const dup = items.find(i => near(i, w));
    if(dup){ if(!dup.alias.includes(w.name)) dup.alias.push(w.name); continue; }
    items.push({ name: w.name, short: w.name, kind: 'town', lat: w.lat, lon: w.lon, line: 'route', prog: pr.prog, off: pr.dist, alias: [] });
  }
  if(dest) items.push({ name: dest.name, short: shortName(dest.name), kind: d._camp ? 'camp' : 'home', lat: dest.lat, lon: dest.lon, line: 'route', prog: d._route.total, off: 0, alias: [], dest: true });
  // planned times from schedule[].at, or a leading-name match when a trip file has no 'at' tags
  const hasAt = (d.schedule || []).some(x => x.at);
  for(const it of d._sched){
    if(it._ms == null) continue;
    let tgt = null;
    if(it.at){ tgt = it.at === 'camp' ? items.find(i => i.dest) : items.find(i => i.name === it.at || i.alias.includes(it.at) || i.short === it.at); }
    else if(!hasAt){ const lead = it.what.split(/:|\. |, then/)[0]; tgt = items.find(i => new RegExp('^(around |home in )?' + i.short.replace(/[.*+?^${}()|[\]\\]/g,'\\$&') + '\\b', 'i').test(lead)); }
    if(tgt && tgt.plan == null){ tgt.plan = it._ms; tgt.planStr = it.time; tgt.planZone = it._zone; }
  }
  const destIt = items.find(i => i.dest); if(destIt && !destIt.planZone) destIt.planZone = abbrToZone(d.sun?.tzabbr, d.date);
  // coffee stop flag
  if(d.coffee?.town){ const town = shortName(d.coffee.town); const hit = items.find(i => i.name === town || i.alias.includes(town)); if(hit) hit.coffee = d.coffee; }
  items.sort((a, b) => (a.line === b.line ? a.prog - b.prog : a.line === 'route' ? -1 : 1));
  return items;
}

async function openTrip(id){
  const entry = S.index.find(e => e.id === id) || S.index[0];
  if(!entry){ $('#panel').innerHTML = '<div class="card"><h3>No trips found</h3><p class="sub">Add a trip file to <span class="mono">trips/</span> and list it in <span class="mono">trips/index.json</span>, or open one from the menu.</p></div>'; return; }
  let t;
  try{ t = await getTripData(entry); }catch(e){ toast('Could not load ' + entry.name); console.error(e); return; }
  if(!t || !t.days){ toast('That trip file has no days'); return; }
  S.tripId = entry.id; LS.set('rt.trip', S.tripId);
  S.trip = prepTrip(t);
  S.geo = null; S.hint = null; S.sideMax = {}; S.viewDay = null; S._lastLeg = null; S.ui.legPick = null; S.ui.drvDay = null;
  S.drvEdits = LS.get('rt.drv.' + S.tripId, {});
  syncDriverTab();
  loadStore();
  if(S.fix) handleGeo(S.fix);
  MAP.setTrip(S.trip);
  const D = curDay(); MAP.fitDay(D);
  if(S.fix) MAP.follow(true);
  renderAll();
  prefetchWx();
  setTimeout(() => snapRoads(false), 1500);
}

/* ============================== tracking store ============================== */
function loadStore(){
  const id = S.tripId, raw = LS.get(`rt.t.${id}.stats`, {});
  S.real = { days: raw.days || {}, anchor: raw.anchor || null, crumbs: {}, dirty: new Set(), persist: true, saved: 0 };
  const keys = new Set(S.trip.days.map(d => d.date)); keys.add(dateKey());
  for(const k of keys){ const c = LS.get(`rt.t.${id}.c.${k}`, null); if(c) S.real.crumbs[k] = c; }
  if(S.real.anchor && S.real.anchor.side) S.sideMax = S.real.anchor.side;
}
function store(){ return S.sim ? S.sim.store : S.real; }
function saveStore(force){
  const st = S.real; if(!st || !S.tripId) return;
  const now = Date.now(); if(!force && now - st.saved < 10000) return;
  st.saved = now;
  st.anchor && (st.anchor.side = S.sideMax);
  LS.set(`rt.t.${S.tripId}.stats`, { days: st.days, anchor: st.anchor });
  for(const k of st.dirty){ if(!LS.set(`rt.t.${S.tripId}.c.${k}`, st.crumbs[k])) toast('Phone storage is full — breadcrumb not saved'); }
  st.dirty.clear();
}

/* ============================== current day ============================== */
function tripStatus(){
  const t = S.trip, today = dateKey();
  if(!t || !t.days.length) return { status:'none' };
  if(today < t.days[0].date) return { status:'before', days: Math.round((keyToDate(t.days[0].date) - keyToDate(today))/864e5) };
  if(today > t.days[t.days.length-1].date) return { status:'after' };
  return { status:'during' };
}
function curDay(){
  const t = S.trip; if(!t) return null;
  if(S.sim) return t.days.find(d => d.day === S.sim.day) || t.days[0];
  const ov = LS.get('rt.dayOverride', null);
  if(ov && ov.trip === S.tripId && ov.set === dateKey()){ const d = t.days.find(x => x.day === ov.day); if(d) return d; }
  const today = dateKey();
  return t.days.find(d => d.date === today) || (today < t.days[0].date ? t.days[0] : t.days[t.days.length-1]);
}
function setDayOverride(day){
  if(day == null) LS.del('rt.dayOverride'); else LS.set('rt.dayOverride', { trip: S.tripId, day, set: dateKey() });
  S.geo = null; S.hint = null;
  if(S.fix) handleGeo(S.fix);
  MAP.fitDay(curDay()); if(S.fix) MAP.follow(true);
  renderAll(); prefetchWx();
}

/* ============================== GPS ============================== */
function startGPS(){
  if(!('geolocation' in navigator)){ S.gps.state = 'none'; renderPills(); return; }
  if(S.gps.watch != null) return;
  S.gps.state = 'search'; renderPills();
  S.gps.watch = navigator.geolocation.watchPosition(p => {
    if(S.sim) return;
    const c = p.coords;
    onFix({ lat: c.latitude, lon: c.longitude, acc: c.accuracy, spd: c.speed, hdg: c.heading, t: Date.now() });
  }, err => {
    S.gps.err = err; S.gps.state = err.code === 1 ? 'denied' : 'search'; renderPills();
    if(err.code === 1){ navigator.geolocation.clearWatch(S.gps.watch); S.gps.watch = null; renderPanel(); }
  }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 30000 });
  wake();
}
function handleGeo(f){
  const D = curDay(); if(!D) return null;
  const hintR = S.hint && S.hint.day === D.day && S.hint.line === 'route' ? S.hint.prog
    : isLoop(D._route) ? (() => { const a = store().anchor; return a && a.lineDay === D.day && a.line === 'route' && a.key === (S.sim ? S.sim.key : dateKey()) ? a.prog : 0; })() : null;
  const hintS = S.hint && S.hint.day === D.day && S.hint.line === 'side' ? S.hint.prog : null;
  const pr = project(D._route, f.lat, f.lon, hintR);
  const ps = D._side ? project(D._side, f.lat, f.lon, hintS) : null;
  const wasSide = S.geo && S.geo.day === D.day && S.geo.line === 'side';
  const onSide = !!ps && (D._route.total < 0.5 || ps.dist + (wasSide ? -0.5 : 0.3) < pr.dist);
  const g = onSide ? { day: D.day, line: 'side', prog: ps.prog, dist: ps.dist } : { day: D.day, line: 'route', prog: pr.prog, dist: pr.dist };
  if(g.dist < 5){
    S.hint = { day: D.day, line: g.line, prog: g.prog };
    if(onSide){ const k = D.day; S.sideMax[k] = Math.max(S.sideMax[k] || 0, ps.prog); }
  }
  S.geo = g; return g;
}
function onFix(f){
  const st = store();
  const prev = S.fix;
  // heading: use the device course when moving, else bearing from the last spot we moved from
  if(f.hdg == null || isNaN(f.hdg) || (f.spd != null && f.spd < 1)){
    if(st.anchor && hav(st.anchor.lat, st.anchor.lon, f.lat, f.lon) > 0.012) f.hdg = bearing(st.anchor.lat, st.anchor.lon, f.lat, f.lon);
    else f.hdg = S.lastHdg;
  }
  if(f.hdg != null) S.lastHdg = f.hdg;
  S.fix = f;
  if(!f.sim) S.gps.state = 'ok';
  const D = curDay();
  const g = handleGeo(f);
  const lg = legNow(D, g);
  // ---- odometer, wheel time, breadcrumb
  if(f.acc <= 150){
    const key = f.sim && S.sim ? S.sim.key : dateKey(new Date(f.t));
    const day = st.days[key] || (st.days[key] = { mi: 0, mov: 0, vmax: 0 });
    const a = st.anchor;
    let moved = false;
    if(a && a.key === key && f.t > a.t){
      const dt = (f.t - a.t) / 1000;
      const dA = hav(a.lat, a.lon, f.lat, f.lon);
      if(dt <= 120){
        if(dA >= Math.max(0.02, (f.acc || 10) / 1609 * 0.6)){ day.mi += dA; moved = true; creditLeg(day, lg, 0, dA); if(f.spd == null || f.spd < 0) f.spdCalc = dA / ((f.t - (a.mt || a.t)) / 3600000) / 2.237; }
        const mph = f.spd != null && f.spd >= 0 ? f.spd * 2.237 : (moved ? dA / ((f.t - (a.mt || a.t))/36e5 || 1) : 0);
        if(mph > 3){ day.mov += dt; creditLeg(day, lg, dt, 0); }
      } else if(dt < 8*3600){
        const v = dA / (dt/3600);
        if(v > 8 && v < 90){
          let d = dA * 1.15;
          if(g && a.lineDay === D.day && a.line === g.line && g.dist < 3 && a.dist < 3 && g.prog > a.prog) d = (g.prog - a.prog) * (g.line === 'route' ? D._scale : 1);
          day.mi += d; day.mov += dt; moved = true;
          creditGap(day, D, a, g, lg, dt, d);
        }
      }
      if(f.spd != null && f.spd > 0) day.vmax = Math.max(day.vmax || 0, f.spd * 2.237);
    }
    if(!a || a.key !== key || moved){
      st.anchor = { lat: f.lat, lon: f.lon, t: f.t, mt: f.t, key, line: g?.line, prog: g?.prog, dist: g?.dist, lineDay: D?.day };
      const arr = st.crumbs[key] || (st.crumbs[key] = []);
      const n = arr.length;
      // keep the breadcrumb lean: a point every quarter mile on straight road, closer on curves
      let add = n < 3;
      if(!add){ const dc = hav(arr[n-2], arr[n-3], f.lat, f.lon);
        if(dc > 0.25) add = true;
        else if(dc > 0.05 && n >= 6){ const b1 = bearing(arr[n-5], arr[n-6], arr[n-2], arr[n-3]), b2 = bearing(arr[n-2], arr[n-3], f.lat, f.lon); const dd = Math.abs(((b2 - b1 + 540) % 360) - 180); if(dd > 20) add = true; } }
      if(add){ arr.push(+f.lon.toFixed(4), +f.lat.toFixed(4), Math.round(f.t/1000)); st.dirty && st.dirty.add(key); }
    } else { a.t = f.t; }
    if(st.persist) saveStore(false);
  }
  MAP.onFix(f);
  renderPills(); renderHud();
  const now = Date.now();
  if(!S._lastPanel || now - S._lastPanel > 1500){ S._lastPanel = now; renderPanel(); }
  if(!f.sim && navigator.onLine && (!S._wxCheck || now - S._wxCheck > 60000)){ S._wxCheck = now; wxHere(false); }
}

/* ============================== navigation ============================== */
function avgSpeedToday(){
  const st = store(), k = S.sim ? S.sim.key : dateKey(), d = st.days[k];
  return d && d.mov >= 900 && d.mi >= 5 ? d.mi / (d.mov/3600) : null;
}
function speedFor(D){
  const mode = S.settings.speed, avg = avgSpeedToday(), sp = S.trip._spd;
  if(mode === 'interstate') return { v: sp.interstate, label: `at ${sp.interstate} mph interstate` };
  if(mode === 'two_lane') return { v: sp.two_lane, label: `at ${sp.two_lane} mph two-lane` };
  if(mode === 'actual' && avg) return { v: avg, label: `at your ${Math.round(avg)} mph average` };
  if(mode === 'auto' && avg) return { v: avg, label: `at your ${Math.round(avg)} mph average` };
  return { v: D._speed, label: `at ${D._speed} mph ${D._roadLabel}` + (mode === 'actual' ? ' (no average yet)' : '') };
}
function nav(D){
  const now = nowMs(), f = S.fix, g = S.geo && S.geo.day === D.day ? S.geo : null;
  const spd = speedFor(D);
  const items = D._items, routeItems = items.filter(i => i.line === 'route'), sideItems = items.filter(i => i.line === 'side');
  const destItem = items.find(i => i.dest);
  const out = { spd, items, dest: destItem, now };
  const eta = mi => now + mi / spd.v * 36e5;
  if(!f || !g){
    const truckDay = D._route.total < 0.5 && sideItems.length;
    const base = truckDay ? sideItems : routeItems, sc = truckDay ? 1 : D._scale;
    out.noFix = true; out.next = base[0]; out.nextMi = base[0] ? base[0].prog * sc : null; out.nextSide = !!truckDay;
    out.campMi = truckDay ? (D._side.total) : D._route.total * D._scale;
    out.ahead = base.slice(1, 4).map(i => ({ i, mi: i.prog * sc }));
    return out;
  }
  if(g.dist > 25){
    out.offRoute = true; out.off = g.dist;
    out.campMi = destItem ? hav(f.lat, f.lon, destItem.lat, destItem.lon) * 1.2 : null;
    const nx = routeItems.map(i => ({ i, d: hav(f.lat, f.lon, i.lat, i.lon) })).sort((a,b) => a.d - b.d)[0];
    out.next = nx?.i; out.nextMi = nx ? nx.d * 1.2 : null; out.ahead = [];
  } else if(g.line === 'route'){
    const sc = D._scale;
    const ahead = routeItems.filter(i => i.prog > g.prog + 0.25);
    out.campMi = Math.max(0, (D._route.total - g.prog) * sc);
    out.prog = g.prog * sc;
    if(ahead.length){ out.next = ahead[0]; out.nextMi = (ahead[0].prog - g.prog) * sc; out.ahead = ahead.slice(1, 4).map(i => ({ i, mi: (i.prog - g.prog) * sc })); }
    else { out.arrived = true; out.ahead = [];
      const pending = sideItems.filter(i => !(S.sideMax[D.day] >= i.prog - 0.5));
      if(pending.length){ out.next = pending[0]; out.nextMi = pending[0].prog; out.nextSide = true; out.ahead = pending.slice(1,3).map(i => ({ i, mi: i.prog })); } }
  } else {
    const max = S.sideMax[D.day] || 0, returning = g.prog < max - 1.0;
    const back = g.prog + Math.max(0, (D._route.total - (D._sideStartOnRoute ?? D._route.total)) * D._scale);
    out.campMi = back; out.onSide = true; out.returning = returning;
    const ahead = returning ? [] : sideItems.filter(i => i.prog > g.prog + 0.25);
    if(ahead.length){ out.next = ahead[0]; out.nextMi = ahead[0].prog - g.prog; out.ahead = ahead.slice(1, 3).map(i => ({ i, mi: i.prog - g.prog })); }
    else { out.next = destItem; out.nextMi = back; out.ahead = []; }
  }
  out.off = g.dist;
  if(out.nextMi != null) out.nextEta = eta(out.nextMi);
  if(out.campMi != null) out.campEta = eta(out.campMi);
  return out;
}
function deltaChip(eta, plan){
  if(eta == null || plan == null) return '';
  const m = Math.round((eta - plan) / 60000);
  if(Math.abs(m) > 600) return '';
  if(Math.abs(m) <= 5) return `<span class="chip ok">On plan</span>`;
  return m > 0 ? `<span class="chip bad">${fmtDur(m/60)} behind plan</span>` : `<span class="chip ok">${fmtDur(-m/60)} ahead</span>`;
}
const KIND_ICON = { camp:'⛺', home:'🏠', town:'●', view:'◆', nature:'◆', cave:'◆', rock:'◆', food:'◆', water:'◆', stop:'◆' };

/* ============================== rendering: chrome ============================== */
function renderPills(){
  const p = $('#gpsPill'), s = S.gps.state;
  if(S.sim){ p.className = 'pill warn'; p.textContent = 'SIM ×' + S.sim.mult; }
  else if(s === 'ok' && S.fix){ const age = (Date.now() - S.fix.t)/1000; p.className = 'pill ' + (age > 120 ? 'warn' : 'ok'); p.textContent = age > 120 ? 'GPS · ' + Math.round(age/60) + ' min' : 'GPS ±' + Math.round(S.fix.acc) + ' m'; }
  else if(s === 'denied'){ p.className = 'pill bad'; p.textContent = 'GPS blocked'; }
  else if(s === 'search'){ p.className = 'pill warn'; p.textContent = 'GPS…'; }
  else if(s === 'none'){ p.className = 'pill bad'; p.textContent = 'No GPS'; }
  else { p.className = 'pill'; p.textContent = 'GPS off'; }
  const n = $('#netPill'); n.className = 'pill ' + (navigator.onLine ? '' : 'warn'); n.textContent = navigator.onLine ? 'Online' : 'Offline';
}
function renderHeader(){
  const t = S.trip; if(!t) return;
  const D = curDay(), ts = tripStatus();
  $('#tripName').textContent = t.trip;
  let line = `Day ${D.day} of ${t.days.length} · ${D.dow || ''} ${keyToDate(D.date).getMonth()+1}/${keyToDate(D.date).getDate()}`;
  if(!S.sim && ts.status === 'before') line = `${ts.days} days out · Day ${D.day} preview`;
  if(!S.sim && ts.status === 'after' && D.date !== dateKey()) line = `Trip complete · Day ${D.day} view`;
  $('#dayLine').textContent = line;
  $('#simBanner').hidden = !S.sim;
  if(S.sim) $('#simText').textContent = `SIMULATED DRIVE · DAY ${S.sim.day} · ×${S.sim.mult}`;
}
function renderHud(){
  const f = S.fix, h = $('#hud');
  if(!f){ h.innerHTML = ''; }
  else {
    const ms = f.spd != null && f.spd >= 0 ? f.spd : f.spdCalc; const mph = ms != null && isFinite(ms) ? ms * 2.237 : null;
    h.innerHTML = `<div class="hchip"><b>${mph == null ? '—' : Math.round(mph)}</b><span>mph</span></div>` +
      (f.hdg != null ? `<div class="hchip"><b>${cardinal(f.hdg)}</b><span>${Math.round(f.hdg)}°</span></div>` : '');
  }
  const mh = $('#mapHud');
  mh.hidden = !S.settings.big || !S.trip;
  if(!mh.hidden){
    const D = curDay(), n = nav(D);
    mh.innerHTML = `<div class="hc"><div class="lbl">Next</div><div class="nm">${esc(n.next ? n.next.short : '—')}</div><div class="big">${fmtMi(n.nextMi)}<small style="font:500 11px var(--f-m)"> mi</small></div><div class="sub">${n.nextEta && !n.noFix ? fmtTimeZ(n.nextEta, n.next?.planZone) : ''}</div></div>` +
      `<div class="hc"><div class="lbl">${D._camp ? W('Camp') : 'Tonight'}</div><div class="nm">${esc(D._dest ? shortName(D._dest.name) : '—')}</div><div class="big">${fmtMi(n.campMi)}<small style="font:500 11px var(--f-m)"> mi</small></div><div class="sub">${n.campEta && !n.noFix ? fmtTimeZ(n.campEta, n.dest?.planZone) + ' · ' + fmtDur(n.campMi / n.spd.v) : ''}</div></div>`;
  }
}
function renderAll(){ renderHeader(); renderPills(); renderHud(); renderPanel(); syncMapButtons(); }
function renderPanel(){
  if(!S.trip) return;
  const p = $('#panel'), y = p.scrollTop;
  if(S.tab === 'drivers' && !hasDrivers()) S.tab = 'drive';
  const fn = { drive: renderDrive, day: renderDay, wx: renderWx, trip: renderTrip, drivers: renderDrivers }[S.tab];
  p.innerHTML = fn();
  p.scrollTop = y;
  document.querySelectorAll('#tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === S.tab));
  const app = $('#app'); for(const k of ['drive','day','wx','trip','drivers']) app.classList.toggle('tab-' + k, S.tab === k);
}

/* ============================== Drive tab ============================== */
function renderDrive(){
  const t = S.trip, D = curDay(), n = nav(D), ts = tripStatus();
  let h = '';
  if(!S.sim && ts.status === 'before') h += `<div class="card accent"><div class="lbl">Countdown</div><div class="row"><span class="big">${ts.days}</span><span class="sub">days until ${esc(D.dow)} ${esc(keyToDate(t.days[0].date).toLocaleDateString([], {month:'long', day:'numeric'}))}. You're looking at Day ${D.day}; pick any day on the Day tab.</span></div></div>`;
  if(S.gps.state === 'denied' && !S.sim) h += `<div class="warnbox"><b>Location is blocked.</b> On iPhone: Settings → Privacy &amp; Security → Location Services → Safari Websites (or this app) → While Using. Then reopen the app.</div>`;
  // ---- next stop
  const nx = n.next, swap = swapAt(D, nx);
  h += `<div class="card accent"><div class="spread"><div class="lbl">${n.onSide && n.returning ? 'Heading back' : n.arrived && !n.nextSide ? 'Arrived' : 'Next stop'}</div><div class="row">${swap ? `<span class="chip"><i class="dot" style="background:var(--dv${swap.c})"></i>Swap: ${esc(swap.name)}</span>` : ''}${nx?.coffee ? `<span class="chip gold">☕ ${esc(nx.coffee.name)}</span>` : ''}${n.nextSide ? `<span class="chip navy">${W('side')}</span>` : ''}</div></div>`;
  if(n.arrived && !n.nextSide){
    h += `<h2>${esc(D._dest ? D._dest.name : 'Destination')}</h2><div class="sub">You're at the end of today's route.</div>`;
  } else if(nx){
    h += `<h2>${esc(nx.short)}</h2>${nx.name !== nx.short ? `<div class="sub">${esc(nx.name)}</div>` : ''}`;
    h += `<div class="row" style="margin-top:6px"><span class="big">${fmtMi(n.nextMi)}<small>mi</small></span>`;
    if(n.nextEta) h += `<span class="big" style="margin-left:10px">${fmtTimeZ(n.nextEta, nx.planZone).replace(/\s?(AM|PM)(\s\S+)?/, '<small>$1$2</small>')}</span>`;
    h += `</div>`;
    if(n.noFix) h += `<div class="sub">From the start of the day. ETAs show once GPS has a fix.</div>`;
    else h += `<div class="row" style="margin-top:4px"><button class="chip" data-act="speed">${esc(n.spd.label)} ▾</button>${nx.plan ? `<span class="chip">Plan ${fmtTimeZ(nx.plan, nx.planZone)}</span>` + deltaChip(n.nextEta, nx.plan) : ''}</div>`;
    if(n.offRoute) h += `<div class="warnbox">You're about ${fmtMi(n.off)} mi from today's route, so distances are straight-line estimates.</div>`;
    if(n.ahead && n.ahead.length) h += `<div class="then">Then ${n.ahead.map(a => `<b>${esc(a.i.short)}</b> ${fmtMi(a.mi)} mi${n.noFix || !n.spd ? '' : ' · ' + fmtTime(n.now + a.mi / n.spd.v * 36e5)}`).join(' &nbsp;·&nbsp; ')}</div>`;
  } else h += `<div class="empty">No stops listed for today.</div>`;
  h += `</div>`;
  // ---- who's driving
  h += wheelCard(D, false);
  // ---- tonight's camp
  h += campCard(D, n);
  // ---- trip clock (compact)
  h += clockCard(D, n, true);
  // ---- weather mini
  h += wxMini();
  if(D.heads_up) h += `<div class="card rust"><div class="lbl">Heads-up</div><div style="margin-top:4px;font-size:14px">${esc(D.heads_up)}</div></div>`;
  return h;
}
function campCard(D, n){
  const c = D._camp, tStat = tripStatus();
  if(!c){
    return `<div class="card green"><div class="lbl">Tonight</div><h2>${esc(D._dest ? D._dest.name : D.to || 'Home')}</h2>
      <div class="row"><span class="mid">${fmtMi(n.campMi)} mi</span>${n.campEta && !n.noFix ? `<span class="mid" style="margin-left:8px">${fmtTimeZ(n.campEta, n.dest?.planZone)}</span>` : ''}</div>${n.dest?.plan ? `<div class="row" style="margin-top:4px"><span class="chip">Plan ${fmtTimeZ(n.dest.plan, n.dest.planZone)}</span>${n.noFix ? '' : deltaChip(n.campEta, n.dest.plan)}</div>` : ''}</div>`;
  }
  const nl = (c.nights || []).length > 1 ? `nights ${c.nights.join(' & ')}` : `night ${D.day}`;
  const sun = D.sun || {};
  let h = `<div class="card green"><div class="spread"><div class="lbl">Tonight's ${W('camp')} · ${esc(nl)}</div>${c.kind === 'offgrid' ? '<span class="chip bad">Off-grid</span>' : c.kind === 'pool' ? '<span class="chip navy">Pool</span>' : ''}</div>`;
  h += `<h2>${esc(c.name)}${c.state ? ', ' + esc(c.state) : ''}</h2>`;
  h += `<div class="row" style="margin-top:4px"><span class="big">${fmtMi(n.campMi)}<small>mi</small></span>`;
  if(n.campEta && !n.noFix) h += `<span class="big" style="margin-left:10px">${fmtDur(n.campMi / n.spd.v)}</span>`;
  h += `</div>`;
  const cz = n.dest?.planZone;
  if(n.campEta && !n.noFix) h += `<div class="row" style="margin-top:4px"><span class="chip">ETA ${fmtTimeZ(n.campEta, cz)}</span>${n.dest?.plan ? `<span class="chip">Plan ${fmtTimeZ(n.dest.plan, cz)}</span>` + deltaChip(n.campEta, n.dest.plan) : ''}</div>`;
  else if(n.dest?.plan) h += `<div class="row" style="margin-top:4px"><span class="chip">Plan arrival ${esc(n.dest.planStr)}</span></div>`;
  h += `<dl class="kv"><dt>${W('hookups')}</dt><dd>${esc(c.hookups || '—')}</dd>`;
  if(sun.sunset) h += `<dt>Sunset</dt><dd>${esc(sun.sunset)} ${esc(sun.tzabbr || '')}${sun.moon != null ? ' · ' + moonName(sun.moon) : ''}</dd>`;
  if(c.low != null) h += `<dt>Typical</dt><dd>Low ${c.low}° · High ${c.high}°${c.elev ? ` · ${c.elev.toLocaleString()} ft` : ''}</dd>`;
  if(c.phone) h += `<dt>Phone</dt><dd><a href="${telHref(c.phone)}">${esc(c.phone)}</a>${c.phone_note ? ` <span class="sub">${esc(c.phone_note)}</span>` : ''}</dd>`;
  if(c.fee) h += `<dt>Fee</dt><dd>${esc(c.fee)}</dd>`;
  h += `</dl>`;
  h += `<div class="btns">${c.phone ? `<a class="btn" href="${telHref(c.phone)}">Call ${W('camp')}</a>` : ''}<a class="btn ghost" href="${dirHref(c.lat, c.lon, c.name)}" target="_blank" rel="noopener">Directions</a></div>`;
  h += `<details ${S.ui.campOpen ? 'open' : ''} data-act="campdet"><summary>Booking &amp; notes ▾</summary>${c.book ? `<div class="note"><b>Booking:</b> ${esc(c.book)}</div>` : ''}${c.notes ? `<div style="font-size:14px;margin-top:8px">${esc(c.notes)}</div>` : ''}</details>`;
  return h + `</div>`;
}
function moonName(age){
  const n = [[1.8,'new moon'],[5.5,'waxing crescent'],[9.2,'first quarter'],[12.9,'waxing gibbous'],[16.6,'full moon'],[20.3,'waning gibbous'],[24,'last quarter'],[27.7,'waning crescent'],[30,'new moon']];
  return (n.find(x => age < x[0]) || n[0])[1];
}

/* ============================== trip clock ============================== */
function clockData(D){
  const t = S.trip, st = store(), k = S.sim ? S.sim.key : dateKey();
  const today = st.days[k] || { mi: 0, mov: 0 };
  let tripMi = 0, tripMov = 0, est = 0, gpsDays = 0;
  const tripKeys = new Set(t.days.map(d => d.date));
  for(const [key, v] of Object.entries(st.days)) if(tripKeys.has(key) || S.sim) { tripMi += v.mi; tripMov += v.mov; }
  // best estimate of miles done: each earlier day's GPS miles if the app ran most of that day, otherwise its planned miles
  for(const d of t.days.slice(0, D._idx)){ const g = st.days[d.date]?.mi || 0; if(g >= 0.5 * d._planMi && g > 0){ est += g; gpsDays++; } else est += d._planMi; }
  const prev = t.days[D._idx - 1];
  const planBefore = prev ? (prev.odometer_end || 0) : 0;
  const planEnd = D.odometer_end || planBefore + D._planMi;
  const planHoursToDate = t.days.slice(0, D._idx + 1).reduce((s, d) => s + (d.drive_hours || 0), 0);
  return { today, tripMi, tripMov, planBefore, planEnd, planHoursToDate, total: t._total, est, gpsDays };
}
function clockCard(D, n, compact){
  const c = clockData(D), t = S.trip;
  const hasData = c.tripMi > 0.5 || c.today.mi > 0.5;
  const doneToday = c.today.mi > 0.5 ? c.today.mi : (n.prog || 0);
  const done = c.est + doneToday;
  const pct = c.total ? clamp(done / c.total * 100, 0, 100) : 0;
  const pctPlan = c.total ? clamp(c.planEnd / c.total * 100, 0, 100) : 0;
  let h = `<div class="card"><div class="spread"><div class="lbl">Trip clock</div><span class="chip">Day ${D.day} of ${t.days.length}</span></div>`;
  const basis = !hasData ? 'planned through here' : c.gpsDays === D._idx ? 'driven (GPS)' : c.gpsDays ? `done (GPS ${c.gpsDays + 1} days, plan for the rest)` : 'done (GPS today, plan before)';
  h += `<div class="row" style="margin-top:6px"><span class="big">${fmtMi(done)}</span><span class="sub">of ${c.total.toLocaleString()} mi ${basis}</span></div>`;
  h += `<div class="bar"><i class="plan" style="width:${pctPlan}%"></i><i style="width:${pct}%"></i></div>`;
  let cmp = '';
  if(c.today.mi > 0.5 && n.prog != null){ const dm = c.today.mi - n.prog; cmp = Math.abs(dm) < 3 ? `<span class="chip ok">Today matches the route</span>` : `<span class="chip ${dm > 0 ? 'gold' : 'navy'}">Today ${dm > 0 ? '+' : '−'}${fmtMi(Math.abs(dm))} mi vs route</span>`; }
  h += `<div class="row" style="margin-top:6px"><span class="sub">Plan by tonight: ${c.planEnd.toLocaleString()} mi</span>${cmp}</div>`;
  h += `<div class="stats">
    <div class="stat"><b>${fmtMi(c.today.mi)}<small>/ ${D._planMi}</small></b><span>Miles today</span></div>
    <div class="stat"><b>${fmtWheel(c.today.mov)}<small>/ ${fmtWheel((D.drive_hours||0)*3600)}</small></b><span>Wheel today</span></div>
    <div class="stat"><b>${fmtWheel(c.tripMov)}<small>/ ${fmtWheel(c.planHoursToDate*3600)}</small></b><span>Wheel trip</span></div>
    ${compact ? '' : `<div class="stat"><b>${avgSpeedToday() ? Math.round(avgSpeedToday()) : '—'}</b><span>Avg mph today</span></div><div class="stat"><b>${c.today.vmax ? Math.round(c.today.vmax) : '—'}</b><span>Top mph today</span></div>`}
  </div></div>`;
  return h;
}

/* ============================== Day tab ============================== */
function renderDay(){
  const t = S.trip, cur = curDay();
  const D = t.days.find(d => d.day === S.viewDay) || cur;
  const today = S.sim ? cur.date : dateKey(), tNow = nowMs();
  let h = `<div class="daypick" id="daypick">` + t.days.map(d => `<button data-day="${d.day}" aria-current="${d.day === D.day}" class="${d.date === today ? 'today' : ''}"><b>${d.day}</b><span>${esc(d.dow || '')} ${keyToDate(d.date).getDate()}</span></button>`).join('') + `</div>`;
  h += `<div class="card accent"><div class="lbl">Day ${D.day} · ${esc(fmtDateShort(D.date))}${D.phase ? ' · ' + esc({out:'Heading out', sw:'Southwest', home:'Heading home'}[D.phase] || D.phase) : ''}</div><h2>${esc(D.title)}</h2><div class="sub">${esc(D.from)} → ${esc(D.to)}</div>
    <div class="row" style="margin-top:8px;gap:6px">${D.tow_miles ? `<span class="chip">${D.tow_miles} mi ${W('towing')}</span>` : ''}${D.truck_miles ? `<span class="chip navy">${D.truck_miles} mi ${W('sideShort')}${noTow() ? '' : ' only'}</span>` : ''}<span class="chip">${fmtDur(D.drive_hours)} driving</span>${D.clock_change ? `<span class="chip gold">${esc(D.clock_change)}</span>` : ''}<span class="chip">${esc(D._roadLabel)} · ${D._speed} mph</span></div>
    ${hasDrivers() && D._legs.length ? `<button class="drvline" data-act="drvday" data-dd="${D.day}"><span class="lbl" style="margin-right:2px">Drivers</span>${D._legs.map(l => { const d = drv(legDriver(l)); return `<span class="dname"><i class="dot" style="background:var(--dv${d.c})"></i>${esc(d.name)}</span>`; }).join('<span class="sub">→</span>')}</button>` : ''}
    ${D.day !== cur.day ? `<div class="btns"><button class="btn ghost" data-act="useday" data-day="${D.day}">Drive this day now</button></div>` : (LS.get('rt.dayOverride', null)?.set === dateKey() && !S.sim ? `<div class="btns"><button class="btn ghost" data-act="clearday">Back to today's date</button></div>` : '')}</div>`;
  if(D.heads_up) h += `<div class="card rust"><div class="lbl">Heads-up</div><div style="margin-top:4px;font-size:14px">${esc(D.heads_up)}</div></div>`;
  // schedule
  const isToday = D.date === today;
  let nowPlaced = false;
  h += `<div class="card"><div class="lbl">Schedule</div><ul class="sched">` + D._sched.map(it => {
    let cls = '';
    if(isToday && it._ms != null){ if(it._ms < tNow) cls = 'done'; else if(!nowPlaced){ nowPlaced = true; cls = 'nowline'; } }
    return `<li class="${cls}"><span class="t">${esc(it.time)}</span><span>${esc(it.what)}</span></li>`;
  }).join('') + `</ul></div>`;
  // stops
  const items = D._items.filter(i => !i.dest);
  if(items.length) h += `<div class="card"><div class="lbl">Along the way</div><ul class="stoplist">` + items.map(i => `<li><span>${KIND_ICON[i.kind] || '◆'}</span><span>${esc(i.name)}${i.alias.length ? ` <span class="sub">(${esc(i.alias.join(', '))})</span>` : ''}${i.line === 'side' ? ` <span class="chip navy">${W('sideShort')}</span>` : ''}${i.coffee ? ' ☕' : ''}</span><span class="m">${i.line === 'side' ? '+' + fmtMi(i.prog) : fmtMi(i.prog * D._scale)} mi${i.planStr ? ' · ' + esc(i.planStr) : ''}</span></li>`).join('') + `</ul></div>`;
  // meals + coffee
  const m = D.meals || {};
  h += `<div class="card"><div class="lbl">Meals</div><div class="meals">${['breakfast','lunch','dinner'].filter(k => m[k]).map(k => `<div><div class="lbl">${k}</div>${esc(m[k])}</div>`).join('')}</div>`;
  if(D.coffee) h += `<div class="note">☕ <b>${esc(D.coffee.name)}</b>, ${esc(D.coffee.town)}${D.coffee.note ? ' — ' + esc(D.coffee.note) : ''}</div>`;
  h += `</div>`;
  const sun = D.sun || {};
  if(sun.sunset || sun.moon != null) h += `<div class="card"><div class="lbl">Sun &amp; moon</div><div class="row" style="margin-top:6px;gap:6px">${sun.sunset ? `<span class="chip gold">Sunset ${esc(sun.sunset)}${sun.tzabbr ? ' ' + esc(sun.tzabbr) : ''}</span>` : ''}${sun.sunrise_next ? `<span class="chip">Sunrise ${esc(sun.sunrise_next)}</span>` : ''}${sun.moon != null ? `<span class="chip navy">${moonName(sun.moon)}</span>` : ''}</div></div>`;
  if(D._camp) h += `<div class="card green"><div class="lbl">${W('Camp')}</div><h3>${esc(D._camp.name)}</h3><div class="sub">${esc(D._camp.hookups || '')}</div>${D._camp.phone ? `<div class="btns"><a class="btn" href="${telHref(D._camp.phone)}">Call ${esc(D._camp.phone)}</a></div>` : ''}</div>`;
  if(t.itinerary_url) h += `<div class="sub" style="text-align:center">Full itinerary: <a href="${esc(t.itinerary_url)}" target="_blank" rel="noopener">open the itinerary page</a></div>`;
  return h;
}

