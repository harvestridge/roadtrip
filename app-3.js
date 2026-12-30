'use strict';
/* Road Trip Map, part 3 of 3: map, simulation, menu, events, boot. */
/* ============================== map ============================== */
const MAP = (() => {
  const cv = $('#map'), ctx = cv.getContext('2d');
  let W = 0, H = 0, DPR = 1;
  const v = { cx: 0.25, cy: 0.38, z: 3000, rot: 0, follow: false, mode: 'day' };
  let states = null, dirty = true, pal = null, trip = null;
  const ptrs = new Map(); let lastTap = 0, gest = null;

  /* ---- raster tiles (street map, radar): only drawn with signal; the vector map underneath always works */
  const tileCache = new Map();
  function tile(url){
    let e = tileCache.get(url);
    if(e){ e.t = performance.now(); return e; }
    e = { img: new Image(), ok: false, t: performance.now() };
    e.img.decoding = 'async';
    e.img.onload = () => { e.ok = true; dirty = true; };
    e.img.onerror = () => { setTimeout(() => { if(tileCache.get(url) === e) tileCache.delete(url); }, 60000); };
    e.img.src = url;
    tileCache.set(url, e);
    if(tileCache.size > 600){ const old = [...tileCache.entries()].sort((a, b) => a[1].t - b[1].t).slice(0, 200); for(const [k] of old) tileCache.delete(k); }
    return e;
  }
  function drawTiles(urlFn, minZ, maxZ, vb, prefetchOnly){
    const tz = clamp(Math.round(Math.log2(v.z / 256)), minZ, maxZ), n = 2 ** tz, size = v.z / n;
    const x0 = Math.floor(vb[0] * n), x1 = Math.floor(vb[2] * n), y0 = Math.max(0, Math.floor(vb[1] * n)), y1 = Math.min(n - 1, Math.floor(vb[3] * n));
    if((x1 - x0 + 1) * (y1 - y0 + 1) > 120) return;
    for(let x = x0; x <= x1; x++) for(let y = y0; y <= y1; y++){
      const xx = ((x % n) + n) % n, e = tile(urlFn(tz, xx, y));
      if(prefetchOnly) continue;
      let img = null, sx = 0, sy = 0, sw = 256;
      if(e.ok) img = e.img;
      else if(tz > minZ){ const pe = tileCache.get(urlFn(tz - 1, xx >> 1, y >> 1)); if(pe && pe.ok){ img = pe.img; sx = (xx & 1) * 128; sy = (y & 1) * 128; sw = 128; } }
      if(!img) continue;
      const sc = toS(x / n, y / n);
      ctx.save(); ctx.translate(sc[0], sc[1]); if(v.rot) ctx.rotate(v.rot);
      ctx.drawImage(img, sx, sy, sw, sw, 0, 0, size + 0.6, size + 0.6);
      ctx.restore();
    }
  }
  const streetUrl = (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
  const RADAR_FRAMES = [50, 40, 30, 20, 10, 0];
  const radarUrl = mins => (z, x, y) => `https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913${mins ? '-m' + String(mins).padStart(2, '0') + 'm' : ''}/${z}/${x}/${y}.png?v=${Math.floor(Date.now() / 300000)}`;
  const isDark = () => { const th = document.documentElement.dataset.theme; return th === 'dark' || (!th && matchMedia('(prefers-color-scheme: dark)').matches); };

  function palette(){
    const cs = getComputedStyle(document.documentElement), g = n => cs.getPropertyValue(n).trim();
    pal = { bg: g('--map-bg'), land: g('--map-land'), border: g('--map-border'), label: g('--map-label'), loop: g('--map-loop'), done: g('--map-done'),
      green: g('--green'), gold: g('--gold'), rust: g('--rust'), navy: g('--navy'), ink: g('--ink'), card: g('--card'), gps: g('--gps') };
  }
  function resize(){
    const r = cv.getBoundingClientRect(); DPR = Math.min(window.devicePixelRatio || 1, 3);
    W = Math.max(1, r.width); H = Math.max(1, r.height);
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    dirty = true;
    if(trip && !v.follow){ if(v.mode === 'day') fitDay(curDay()); else if(v.mode === 'loop') fitLoop(); }
  }
  const anchor = () => v.follow ? [W/2, H * 0.62] : [W/2, H/2];
  function toS(mx, my){
    const [ax, ay] = anchor(); let dx = (mx - v.cx) * v.z, dy = (my - v.cy) * v.z;
    if(v.rot){ const c = Math.cos(v.rot), s = Math.sin(v.rot); const x = dx*c - dy*s; dy = dx*s + dy*c; dx = x; }
    return [ax + dx, ay + dy];
  }
  function toW(sx, sy){
    const [ax, ay] = anchor(); let dx = sx - ax, dy = sy - ay;
    if(v.rot){ const c = Math.cos(-v.rot), s = Math.sin(-v.rot); const x = dx*c - dy*s; dy = dx*s + dy*c; dx = x; }
    return [v.cx + dx / v.z, v.cy + dy / v.z];
  }
  const ZMIN = 600, ZMAX = 4e6;
  function milesPerPx(){ const lat = unmerc(v.cx, v.cy)[1]; return 24901.5 * Math.cos(lat * D2R) / v.z; }
  function fit(minX, minY, maxX, maxY, padPx = 36){
    const w = Math.max(maxX - minX, 1e-5), h = Math.max(maxY - minY, 1e-5);
    v.follow = false; v.rot = 0;
    const pl = padPx, pr = padPx + 56, pt = padPx, pb = padPx + (S.settings.big && S.tab === 'drive' ? 90 : 10);
    v.z = clamp(Math.min((W - pl - pr) / w, (H - pt - pb) / h), ZMIN, 250000);
    // shift the center so the fitted box sits in the free area left of the buttons
    v.cx = (minX + maxX)/2 + (pr - pl) / 2 / v.z; v.cy = (minY + maxY)/2 + (pb - pt) / 2 / v.z; dirty = true;
  }
  function bboxOf(lines){
    let a = [Infinity, Infinity, -Infinity, -Infinity];
    for(const L of lines) for(const p of L.m){ a[0] = Math.min(a[0], p[0]); a[1] = Math.min(a[1], p[1]); a[2] = Math.max(a[2], p[0]); a[3] = Math.max(a[3], p[1]); }
    return a;
  }
  function fitDay(D){ if(!D) return; const L = [D._route]; if(D._side) L.push(D._side); const b = bboxOf(L); if(isFinite(b[0])){ fit(b[0], b[1], b[2], b[3], 44); v.mode = 'day'; } syncMapButtons(); }
  function fitLoop(){ if(!trip) return; const L = []; trip.days.forEach(d => { L.push(d._route); if(d._side) L.push(d._side); }); const b = bboxOf(L); if(isFinite(b[0])){ fit(b[0], b[1], b[2], b[3], 24); v.mode = 'loop'; } syncMapButtons(); }
  function follow(on){
    v.follow = on; v.mode = on ? 'follow' : 'free';
    if(on){ if(v.z < 60000) v.z = 160000; if(S.fix){ const m = merc(S.fix.lon, S.fix.lat); v.cx = m[0]; v.cy = m[1]; } }
    applyRot(); dirty = true; syncMapButtons();
  }
  function applyRot(){ v.rot = v.follow && S.settings.headingUp && S.fix && S.fix.hdg != null ? -S.fix.hdg * D2R : 0; }
  function onFix(f){
    if(v.follow){ const m = merc(f.lon, f.lat); v.cx = m[0]; v.cy = m[1]; applyRot(); }
    else if(!S._autoFollowed && !S.sim){ S._autoFollowed = true; follow(true); }
    dirty = true;
  }
  async function loadStates(){ try{ const j = await (await fetch('basemap-us-states.json')).json(); states = j.states.map(s => {
      const rings = s.r.map(r => { const a = new Float64Array(r.length); let b = [9,9,-9,-9]; for(let i = 0; i < r.length; i += 2){ const m = merc(r[i], r[i+1]); a[i] = m[0]; a[i+1] = m[1]; b = [Math.min(b[0], m[0]), Math.min(b[1], m[1]), Math.max(b[2], m[0]), Math.max(b[3], m[1])]; } return { a, b }; });
      return { a: s.a, c: s.c ? merc(s.c[0], s.c[1]) : null, rings }; }); dirty = true; }catch(e){ console.warn('basemap', e); } }
  function pathLine(L, from, to){
    const P = L.m; if(P.length < 2) return false;
    ctx.beginPath(); let started = false;
    if(from == null){ for(let i = 0; i < P.length; i++){ const s = toS(P[i][0], P[i][1]); if(i) ctx.lineTo(s[0], s[1]); else ctx.moveTo(s[0], s[1]); } return true; }
    // partial between progress 'from' and 'to' miles
    const C = L.cum;
    const pt = prog => { const q = pointAt(L, prog); return toS(...merc(q[0], q[1])); };
    let s = pt(from); ctx.moveTo(s[0], s[1]); started = true;
    for(let i = 0; i < P.length; i++){ if(C[i] > from && C[i] < to){ s = toS(P[i][0], P[i][1]); ctx.lineTo(s[0], s[1]); } }
    s = pt(to); ctx.lineTo(s[0], s[1]);
    return started;
  }
  function stroke(color, w, dash, alpha = 1, cap = 'round'){ ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = w; ctx.setLineDash(dash || []); ctx.lineCap = cap; ctx.lineJoin = 'round'; ctx.stroke(); ctx.globalAlpha = 1; ctx.setLineDash([]); }
  const placed = [];
  function label(text, x, y, opts = {}){
    const size = opts.size || 11.5, weight = opts.weight || 600;
    ctx.font = `${weight} ${size}px "IBM Plex Sans", system-ui, sans-serif`;
    const w = ctx.measureText(text).width, h = size + 2;
    let lx = x + (opts.dx ?? 8), ly = y + (opts.dy ?? 4);
    if(opts.center){ lx = x - w/2; }
    const box = [lx - 3, ly - h + 2, lx + w + 3, ly + 4];
    if(box[2] < 0 || box[0] > W || box[3] < 0 || box[1] > H) return false;
    if(!opts.force && placed.some(b => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]))) return false;
    placed.push(box);
    ctx.lineWidth = 3.5; ctx.strokeStyle = pal.land; ctx.lineJoin = 'round'; ctx.strokeText(text, lx, ly);
    ctx.fillStyle = opts.color || pal.ink; ctx.fillText(text, lx, ly);
    return true;
  }
  function tent(x, y, r, fill, strokeC){ ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r*1.05, y + r*0.75); ctx.lineTo(x - r*1.05, y + r*0.75); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = strokeC; ctx.stroke(); }
  function diamond(x, y, r, fill, strokeC){ ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = strokeC; ctx.stroke(); }
  function draw(){
    if(!dirty) return; dirty = false;
    if(!pal) palette();
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = pal.bg; ctx.fillRect(0, 0, W, H);
    placed.length = 0;
    const [w0x, w0y] = toW(0, 0), [w1x, w1y] = toW(W, H), [w2x, w2y] = toW(W, 0), [w3x, w3y] = toW(0, H);
    const vb = [Math.min(w0x, w1x, w2x, w3x), Math.min(w0y, w1y, w2y, w3y), Math.max(w0x, w1x, w2x, w3x), Math.max(w0y, w1y, w2y, w3y)];
    // states
    if(states){
      ctx.beginPath();
      for(const s of states) for(const r of s.rings){
        if(r.b[2] < vb[0] || r.b[0] > vb[2] || r.b[3] < vb[1] || r.b[1] > vb[3]) continue;
        const a = r.a; for(let i = 0; i < a.length; i += 2){ const p = toS(a[i], a[i+1]); if(i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); } ctx.closePath();
      }
      ctx.fillStyle = pal.land; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = pal.border; ctx.stroke();
    }
    const online = navigator.onLine, streets = S.settings.streets && online;
    if(streets){
      if(isDark()){
        if(typeof ctx.filter === 'string'){ ctx.filter = 'invert(1) hue-rotate(180deg) brightness(0.8) contrast(0.85) saturate(0.5)'; drawTiles(streetUrl, 3, 17, vb); ctx.filter = 'none'; }
        else { ctx.globalAlpha = 0.4; drawTiles(streetUrl, 3, 17, vb); ctx.globalAlpha = 1; }
      } else drawTiles(streetUrl, 3, 17, vb);
    }
    if(S.settings.radar && online){
      ctx.globalAlpha = 0.72; drawTiles(radarUrl(RADAR_FRAMES[S.radarFrame ?? RADAR_FRAMES.length - 1]), 3, 8, vb); ctx.globalAlpha = 1;
      if(S.settings.radarLoop) for(const m of RADAR_FRAMES) drawTiles(radarUrl(m), 3, 8, vb, true);
    }
    if(states && !streets){
      if(v.z < 40000){ ctx.font = '600 11px "IBM Plex Mono", monospace'; ctx.fillStyle = pal.label; ctx.textAlign = 'center';
        for(const s of states){ if(!s.c) continue; const p = toS(s.c[0], s.c[1]); if(p[0] > 0 && p[0] < W && p[1] > 0 && p[1] < H) ctx.fillText(s.a, p[0], p[1]); }
        ctx.textAlign = 'left'; }
    }
    if(!trip) return;
    const D = curDay(), g = S.geo && S.geo.day === D.day ? S.geo : null;
    // whole loop
    for(const d of trip.days){ if(d === D) continue; if(pathLine(d._route)) stroke(pal.loop, 3, null, d._idx < D._idx ? 0.95 : 0.6); if(d._side && pathLine(d._side)) stroke(pal.loop, 2, [4, 5], 0.6); }
    // breadcrumb (all stored days)
    const st = store();
    for(const arr of Object.values(st.crumbs)){
      if(!arr || arr.length < 6) continue;
      ctx.beginPath(); let last = null;
      for(let i = 0; i < arr.length; i += 3){ const m = merc(arr[i], arr[i+1]); const p = toS(m[0], m[1]); if(last && (arr[i+2] - arr[i-1]) > 3600*2){ ctx.moveTo(p[0], p[1]); } else if(i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); last = p; }
      stroke(pal.rust, 3, [1, 6], 0.95);
    }
    // today's side trip + route
    if(D._side && pathLine(D._side)){ stroke(pal.card, 6, null, 0.9); stroke(pal.navy, 3, [7, 6]); }
    if(pathLine(D._route)){ stroke(pal.green, 9); stroke(pal.gold, 4.5); }
    if(g && g.line === 'route' && g.prog > 0.2 && pathLine(D._route, 0, g.prog)){ stroke(pal.green, 9); stroke(pal.done, 4.5); }
    // camps (all)
    const tonight = D._camp;
    for(const [k, c] of Object.entries(trip.camps)){
      const p = toS(...merc(c.lon, c.lat)); if(p[0] < -20 || p[0] > W+20 || p[1] < -20 || p[1] > H+20) continue;
      if(c === tonight) continue;
      tent(p[0], p[1], 6, pal.green, pal.card);
      if(v.z > 6000) label('N' + (c.nights || []).join('–'), p[0], p[1], { size: 10, color: pal.green, dx: 8, dy: 4 });
    }
    if(trip.home){ const p = toS(...merc(trip.home.lon, trip.home.lat)); ctx.beginPath(); ctx.arc(p[0], p[1], 6, 0, 7); ctx.fillStyle = pal.rust; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = pal.card; ctx.stroke(); label('Home', p[0], p[1], { size: 11, color: pal.rust, dx: 13 }); }
    // today's items
    const n = nav(D);
    const items = D._items;
    // destination first so its label wins
    const dest = items.find(i => i.dest);
    if(dest){ const p = toS(...merc(dest.lon, dest.lat)); if(tonight) tent(p[0], p[1], 10, pal.gold, pal.green); else { ctx.beginPath(); ctx.arc(p[0], p[1], 8, 0, 7); ctx.fillStyle = pal.gold; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = pal.green; ctx.stroke(); }
      label(shortName(dest.name), p[0], p[1], { size: 13, weight: 600, dx: 13, dy: 5, force: true }); }
    const nx = n.next;
    if(nx && !nx.dest){ const p = toS(...merc(nx.lon, nx.lat)); ctx.beginPath(); ctx.arc(p[0], p[1], 13, 0, 7); ctx.lineWidth = 3; ctx.strokeStyle = pal.gold; ctx.globalAlpha = .9; ctx.stroke(); ctx.globalAlpha = 1; }
    for(const i of items){
      if(i.dest) continue;
      const p = toS(...merc(i.lon, i.lat)); if(p[0] < -30 || p[0] > W+30 || p[1] < -30 || p[1] > H+30) continue;
      if(i.kind === 'town' && i !== nx && v.z < 9000) continue;
      if(i.kind === 'town'){ ctx.beginPath(); ctx.arc(p[0], p[1], 4, 0, 7); ctx.fillStyle = pal.card; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = pal.ink; ctx.stroke(); }
      else diamond(p[0], p[1], 7, i.line === 'side' ? pal.navy : pal.rust, pal.card);
      if(i === nx || v.z > 9000 || i.kind !== 'town') label(i.short + (i.coffee ? ' ☕' : ''), p[0], p[1], { size: i === nx ? 12.5 : 11.5, weight: i === nx ? 600 : 500 });
    }
    // GPS
    const f = S.fix;
    if(f){
      const m = merc(f.lon, f.lat), p = toS(m[0], m[1]);
      const accPx = (f.acc || 0) / 1609 / milesPerPx();
      if(accPx > 10 && accPx < Math.max(W, H)){ ctx.beginPath(); ctx.arc(p[0], p[1], accPx, 0, 7); ctx.fillStyle = pal.gps; ctx.globalAlpha = 0.12; ctx.fill(); ctx.globalAlpha = 1; }
      const moving = f.spd == null ? true : f.spd > 1;
      if(f.hdg != null && moving){
        const a = f.hdg * D2R + v.rot;
        ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(a);
        ctx.beginPath(); ctx.moveTo(0, -15); ctx.lineTo(10, 11); ctx.lineTo(0, 5); ctx.lineTo(-10, 11); ctx.closePath();
        ctx.fillStyle = pal.gps; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke(); ctx.restore();
      } else {
        ctx.beginPath(); ctx.arc(p[0], p[1], 9, 0, 7); ctx.fillStyle = pal.gps; ctx.fill(); ctx.lineWidth = 3.5; ctx.strokeStyle = '#fff'; ctx.stroke();
      }
    }
    // scale bar
    const mpp = milesPerPx(), nice = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
    const len = nice.filter(x => x / mpp <= 110).pop() || 0.1, px = len / mpp;
    const sx = 12, sy = H - 14;
    if(!S.settings.big){
      ctx.beginPath(); ctx.moveTo(sx, sy - 5); ctx.lineTo(sx, sy); ctx.lineTo(sx + px, sy); ctx.lineTo(sx + px, sy - 5);
      ctx.lineWidth = 4; ctx.strokeStyle = pal.land; ctx.stroke(); ctx.lineWidth = 1.6; ctx.strokeStyle = pal.ink; ctx.stroke();
      ctx.font = '600 10.5px "IBM Plex Mono", monospace'; ctx.lineWidth = 3; ctx.strokeStyle = pal.land; const tx = `${len} mi`; ctx.strokeText(tx, sx + px + 6, sy); ctx.fillStyle = pal.ink; ctx.fillText(tx, sx + px + 6, sy);
    }
    if(streets || (S.settings.radar && online)){
      const credit = [streets ? '© OpenStreetMap contributors' : '', S.settings.radar && online ? 'Radar: NWS via IEM' : ''].filter(Boolean).join(' · ');
      ctx.font = '500 9.5px "IBM Plex Sans", sans-serif'; const tw = ctx.measureText(credit).width;
      const cy = S.settings.big && S.tab === 'drive' ? H - 104 : H - 5;
      ctx.globalAlpha = 0.85; ctx.fillStyle = pal.card; ctx.fillRect(W - tw - 8, cy - 11, tw + 8, 14); ctx.globalAlpha = 1;
      ctx.fillStyle = pal.ink; ctx.fillText(credit, W - tw - 4, cy);
    }
    if(v.rot){ // north arrow
      ctx.save(); ctx.translate(W - 70, 22); ctx.rotate(v.rot); ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(6, 7); ctx.lineTo(0, 3); ctx.lineTo(-6, 7); ctx.closePath(); ctx.fillStyle = pal.rust; ctx.fill(); ctx.restore();
      ctx.font = '600 10px "IBM Plex Mono"'; ctx.fillStyle = pal.ink; ctx.fillText('N', W - 74, 46);
    }
  }
  function loop(){ draw(); requestAnimationFrame(loop); }
  // ---- gestures
  function zoomAt(sx, sy, k){
    const w = toW(sx, sy); v.z = clamp(v.z * k, ZMIN, ZMAX);
    if(!v.follow){ const w2 = toW(sx, sy); v.cx += w[0] - w2[0]; v.cy += w[1] - w2[1]; }
    dirty = true;
  }
  cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.offsetX, y: e.offsetY, x0: e.offsetX, y0: e.offsetY, t0: performance.now() }); gest = null; });
  cv.addEventListener('pointermove', e => {
    const p = ptrs.get(e.pointerId); if(!p) return;
    if(ptrs.size === 1){
      const dx = e.offsetX - p.x, dy = e.offsetY - p.y;
      if(Math.hypot(e.offsetX - p.x0, e.offsetY - p.y0) > 6){
        if(v.follow){ v.follow = false; v.mode = 'free'; syncMapButtons(); }
        let wx = dx, wy = dy; if(v.rot){ const c = Math.cos(-v.rot), s = Math.sin(-v.rot); const x = wx*c - wy*s; wy = wx*s + wy*c; wx = x; }
        v.cx -= wx / v.z; v.cy -= wy / v.z; dirty = true;
        if(v.mode !== 'free'){ v.mode = 'free'; syncMapButtons(); }
      }
      p.x = e.offsetX; p.y = e.offsetY;
    } else if(ptrs.size === 2){
      const [a, b] = [...ptrs.values()];
      const before = Math.hypot(a.x - b.x, a.y - b.y);
      p.x = e.offsetX; p.y = e.offsetY;
      const after = Math.hypot(a.x - b.x, a.y - b.y);
      if(before > 0) zoomAt((a.x + b.x)/2, (a.y + b.y)/2, after / before);
      gest = 'pinch';
    }
  });
  const up = e => {
    const p = ptrs.get(e.pointerId); ptrs.delete(e.pointerId);
    if(p && !gest && ptrs.size === 0 && performance.now() - p.t0 < 250 && Math.hypot(e.offsetX - p.x0, e.offsetY - p.y0) < 8){
      const now = performance.now(); if(now - lastTap < 320){ zoomAt(e.offsetX, e.offsetY, 2); lastTap = 0; } else lastTap = now;
    }
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', e => { e.preventDefault(); zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
  new ResizeObserver(resize).observe(cv);
  resize(); loadStates(); requestAnimationFrame(loop);
  function zoomToMiles(mi){ const lat = unmerc(v.cx, v.cy)[1]; v.z = clamp(W / (mi / (24901.5 * Math.cos(lat * D2R))), ZMIN, ZMAX); dirty = true; }
  function spanMiles(){ return W * milesPerPx(); }
  return { setTrip(t){ trip = t; dirty = true; }, fitDay, fitLoop, follow, onFix, zoomToMiles, spanMiles, redraw(){ dirty = true; }, repalette(){ palette(); dirty = true; }, get view(){ return v; } };
})();
function syncMapButtons(){
  const v = MAP.view;
  $('#bFollow').setAttribute('aria-pressed', v.follow);
  $('#bToday').setAttribute('aria-pressed', !v.follow && v.mode === 'day');
  $('#bLoop').setAttribute('aria-pressed', !v.follow && v.mode === 'loop');
  $('#bRadar').setAttribute('aria-pressed', !!S.settings.radar);
  document.querySelectorAll('#layerPop [data-tog]').forEach(i => i.checked = !!S.settings[i.dataset.tog]);
  $('#app').classList.toggle('big', !!S.settings.big);
  $('#bBig').setAttribute('aria-pressed', !!S.settings.big);
}

/* ============================== simulation ============================== */
function startSim(dayNum, mult){
  const D = S.trip.days.find(d => d.day === dayNum) || curDay();
  const line = D._route.total > 0.5 ? D._route : D._side;
  if(!line) return toast('That day has no route to simulate');
  stopSim(true);
  const dep = D._sched.find(x => x._ms != null);
  const clock = dep ? dep._ms : wallToUtc(D.date, 8, 0, S.trip._homeZone);
  S.sim = { day: D.day, mult, prog: 0, line, key: D.date, store: { days: {}, crumbs: {}, anchor: null, persist: false }, clock };
  S.geo = null; S.hint = null; S._autoFollowed = true;
  MAP.follow(true);
  S.sim.timer = setInterval(simTick, 1000);
  simTick(); closeSheet(); renderAll();
}
function simTick(){
  const s = S.sim; if(!s) return;
  const D = S.trip.days.find(d => d.day === s.day);
  const mph = (D._speed + 3) , dt = 1 * s.mult;
  s.clock += dt * 1000;
  s.prog = Math.min(s.line.total, s.prog + mph * dt / 3600);
  const p = pointAt(s.line, s.prog);
  const jitter = () => (Math.random() - 0.5) * 0.00008;
  onFix({ lat: p[1] + jitter(), lon: p[0] + jitter(), acc: 8, spd: s.prog >= s.line.total ? 0 : mph / 2.237, hdg: p[2], t: s.clock, sim: true });
  if(s.prog >= s.line.total){ clearInterval(s.timer); toast('Simulation reached the end of the day'); }
}
function stopSim(silent){
  if(!S.sim) return;
  clearInterval(S.sim.timer); S.sim = null; S.fix = null; S.geo = null; S.hint = null; S.sideMax = {};
  if(!silent){ S._autoFollowed = false; MAP.fitDay(curDay()); renderAll(); toast('Simulation stopped'); }
}

/* ============================== menu ============================== */
function openSheet(html){ $('#sheetIn').innerHTML = html; $('#sheet').hidden = false; }
function closeSheet(){ $('#sheet').hidden = true; }
function renderMenu(){
  const s = S.settings, D = curDay();
  const seg = (name, opts) => `<div class="seg">${opts.map(([v, l]) => `<button data-set="${name}" data-val="${v}" aria-pressed="${s[name] === v}">${l}</button>`).join('')}</div>`;
  openSheet(`
    <div class="spread"><h2 style="margin:0">Road Trip Map</h2><button class="chip" data-act="close">Close ✕</button></div>
    <div class="card"><div class="lbl">Trip</div><div class="trips">${S.index.map(e => `<button data-trip="${esc(e.id)}" aria-current="${e.id === S.tripId}"><b>${esc(e.name)}</b><div class="sub">${e.start ? esc(fmtDateShort(e.start)) + ' – ' + esc(fmtDateShort(e.end)) : ''}${e.imported ? ' · on this phone' : ''}</div></button>`).join('')}</div>
      <div class="btns"><button class="btn ghost" data-act="import">Open a trip file…</button>${S.index.find(e => e.id === S.tripId)?.imported ? `<button class="btn ghost" data-act="rmtrip">Remove this trip</button>` : ''}</div></div>
    <div class="card"><div class="lbl">ETA speed</div>${seg('speed', [['auto','Auto'],['interstate', S.trip._spd.interstate + ' mph'],['two_lane', S.trip._spd.two_lane + ' mph'],['actual','My avg']])}
      <div class="sub" style="margin-top:6px">Auto uses each day's road type (${S.trip._spd.interstate} interstate, ${S.trip._spd.two_lane} two-lane) until you've driven 15 minutes, then your actual average.</div></div>
    <div class="card"><div class="lbl">Map</div>
      <label class="tog"><span>Street map when there's signal</span><input type="checkbox" data-tog="streets" ${s.streets ? 'checked' : ''}></label>
      <label class="tog"><span>Weather radar</span><input type="checkbox" data-tog="radar" ${s.radar ? 'checked' : ''}></label>
      <div class="sub" id="snapStatus" style="margin-top:6px"></div>
      <div class="sub" style="margin-top:4px">Road lines come from OpenStreetMap routing (OSRM) and are saved on the phone, so they work offline. Radar is the National Weather Service NEXRAD mosaic via Iowa State's Mesonet.</div>
      <div class="btns"><button class="btn ghost" data-act="resnap">Redo road lines</button></div></div>
    <div class="card"><div class="lbl">Display</div>
      <label class="tog"><span>Keep the screen on while the app is open</span><input type="checkbox" data-tog="wake" ${s.wake ? 'checked' : ''}></label>
      <label class="tog"><span>Heading-up map when following</span><input type="checkbox" data-tog="headingUp" ${s.headingUp ? 'checked' : ''}></label>
      <div class="lbl" style="margin-top:6px">Theme</div>${seg('theme', [['auto','Auto'],['light','Day'],['dark','Night']])}</div>
    <div class="card"><div class="lbl">Simulate a drive</div><div class="sub" style="margin-top:4px">Plays a fake GPS along a day's route so you can try the app at home. Nothing it records is saved.</div>
      <div class="row" style="margin-top:8px;gap:8px"><select id="simDay" style="font:inherit;padding:8px;border-radius:8px;border:1.5px solid var(--border);background:var(--card);color:var(--ink)">${S.trip.days.map(d => `<option value="${d.day}" ${d.day === D.day ? 'selected' : ''}>Day ${d.day}: ${esc(shortName(d.to))}</option>`).join('')}</select>
      <select id="simMult" style="font:inherit;padding:8px;border-radius:8px;border:1.5px solid var(--border);background:var(--card);color:var(--ink)"><option value="10">×10</option><option value="30" selected>×30</option><option value="120">×120</option></select></div>
      <div class="btns">${S.sim ? `<button class="btn rust" data-act="simstop">Stop simulation</button>` : `<button class="btn" data-act="simstart">Start</button>`}</div></div>
    <div class="card"><div class="lbl">Tracking data</div><div class="sub" style="margin-top:4px">Miles, wheel time and the breadcrumb are stored on this phone for each trip.</div>
      <div class="btns"><button class="btn ghost" data-act="gpx">Export GPX</button><button class="btn ghost" data-act="reset" id="resetBtn">Reset this trip's tracking</button></div></div>
    <div class="card"><div class="lbl">About</div><div class="sub" style="margin-top:4px">Version ${VERSION}. The map, trip files and the last weather forecast work with no signal. GPS and the trip clock update only while the app is open on screen.</div>
      <div class="btns"><button class="btn ghost" data-act="update">Check for update</button><button class="btn ghost" data-act="help">Adding a trip</button></div></div>`);
  renderSnapStatus();
}
function helpSheet(){
  openSheet(`<div class="spread"><h2 style="margin:0">Adding a trip</h2><button class="chip" data-act="menu">Back</button></div>
  <div class="card" style="font-size:14px"><p>Each trip is one file. To add one for everyone, put <span class="mono">my-trip.trip.json</span> in the app's <span class="mono">trips/</span> folder on GitHub and add a line for it to <span class="mono">trips/index.json</span>. It shows up in this menu the next time the app opens with signal.</p>
  <p style="margin-top:8px">To try one on this phone only, use <b>Open a trip file…</b> and pick the .json from Files.</p>
  <p style="margin-top:8px">The file needs <span class="mono">trip</span>, <span class="mono">start</span>, <span class="mono">end</span>, <span class="mono">camps{}</span> and <span class="mono">days[]</span>. Each day can carry <span class="mono">route</span> and <span class="mono">side_trip</span> lines as [lon, lat] pairs; if it doesn't, the map connects the waypoints. Optional extras: <span class="mono">road</span> per day, <span class="mono">phone</span> per camp, and <span class="mono">at</span> on schedule items to tie a time to a stop.</p>
  <p style="margin-top:8px">For a driving rotation, list <span class="mono">drivers</span> (id, name, and <span class="mono">"role": "adult"</span> for grown-ups) and give each day <span class="mono">legs</span>: <span class="mono">{"to": "Fort Wayne", "driver": "logan"}</span>, ending with <span class="mono">"to": "camp"</span>. The Drivers tab works out each leg's miles and hours.</p></div>`);
}

/* ============================== events ============================== */
document.addEventListener('click', async e => {
  const t = e.target.closest('[data-act],[data-tab],[data-day],[data-set],[data-trip]'); if(!t) return;
  if(t.dataset.tab){ S.tab = t.dataset.tab; if(S.tab === 'day') S.viewDay = curDay().day; if(S.tab === 'drivers'){ S.ui.drvDay = null; S.ui.legPick = null; } renderPanel(); $('#panel').scrollTop = 0; if(S.tab === 'day') setTimeout(() => $('#daypick [aria-current=true]')?.scrollIntoView({inline:'center', block:'nearest'}), 0); return; }
  if(t.dataset.day && !t.dataset.act){ S.viewDay = +t.dataset.day; renderPanel(); return; }
  if(t.dataset.set){ S.settings[t.dataset.set] = t.dataset.val; saveSettings(); if(t.dataset.set === 'theme') applyTheme(); renderMenu(); renderPanel(); renderHud(); return; }
  if(t.dataset.trip){ closeSheet(); stopSim(true); await openTrip(t.dataset.trip); return; }
  const a = t.dataset.act;
  if(a === 'speed'){ const order = ['auto','interstate','two_lane','actual']; S.settings.speed = order[(order.indexOf(S.settings.speed) + 1) % order.length]; saveSettings(); renderPanel(); renderHud(); toast('ETA speed: ' + speedFor(curDay()).label.replace(/^at /, '')); }
  else if(a === 'close') closeSheet();
  else if(a === 'rloop'){ S.settings.radarLoop = !S.settings.radarLoop; saveSettings(); radarAnimate(); renderRadarChip(); syncMapButtons(); MAP.redraw(); }
  else if(a === 'resnap'){ LS.del('rt.roadsFail.' + S.tripId); if(!navigator.onLine) toast('Needs signal'); else { toast('Matching route lines to real roads…'); snapRoads(true); } }
  else if(a === 'menu') renderMenu();
  else if(a === 'help') helpSheet();
  else if(a === 'gowx'){ S.tab = 'wx'; renderPanel(); $('#panel').scrollTop = 0; }
  else if(a === 'godrv'){ S.tab = 'drivers'; S.ui.drvDay = curDay().day; renderPanel(); $('#panel').scrollTop = 0; }
  else if(a === 'drvday'){ const was = S.tab; S.ui.drvDay = +t.dataset.dd; S.ui.legPick = null; S.tab = 'drivers'; renderPanel(); if(was !== 'drivers') $('#panel').scrollTop = 0; else $('#dayLegs')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  else if(a === 'legpick'){ S.ui.legPick = S.ui.legPick === t.dataset.k ? null : t.dataset.k; renderPanel(); }
  else if(a === 'legset'){ setLegDriver(t.dataset.k, t.dataset.drv); S.ui.legPick = null; renderPanel(); toast(`${drv(t.dataset.drv).name} has that leg`); }
  else if(a === 'drvreset'){ const pre = t.dataset.dd + '|'; for(const k of Object.keys(S.drvEdits)) if(k.startsWith(pre)) delete S.drvEdits[k]; LS.set('rt.drv.' + S.tripId, S.drvEdits); renderPanel(); toast('Day ' + t.dataset.dd + ' is back to the plan'); }
  else if(a === 'wxrefresh'){ const k = t.dataset.key; (k === 'camp' ? wxCamp(true) : wxHere(true)); renderPanel(); }
  else if(a === 'useday') setDayOverride(+t.dataset.day);
  else if(a === 'clearday') setDayOverride(null);
  else if(a === 'simstart') startSim(+$('#simDay').value, +$('#simMult').value);
  else if(a === 'simstop'){ stopSim(); closeSheet(); }
  else if(a === 'import') $('#fileIn').click();
  else if(a === 'rmtrip'){ const imp = LS.get('rt.imported', {}); delete imp[S.tripId]; LS.set('rt.imported', imp); LS.del('rt.trip.' + S.tripId); closeSheet(); await loadIndex(); await openTrip(S.index[0]?.id); }
  else if(a === 'reset'){ if(t.dataset.armed){ for(const k of LS.keys(`rt.t.${S.tripId}.`)) LS.del(k); loadStore(); closeSheet(); renderAll(); MAP.redraw(); toast('Tracking reset for this trip'); } else { t.dataset.armed = 1; t.textContent = 'Tap again to erase'; t.classList.add('rust'); } }
  else if(a === 'gpx') exportGPX();
  else if(a === 'update'){ try{ const r = await navigator.serviceWorker?.getRegistration(); await r?.update(); toast(r?.waiting || r?.installing ? 'Update downloading — reopen the app' : 'You have the latest version'); }catch(err){ toast('Could not check right now'); } }
});
document.addEventListener('pointerdown', () => { if(!wakeLock) wake(); }, { passive: true });
document.addEventListener('toggle', e => { if(e.target.matches?.('[data-act=campdet]')) S.ui.campOpen = e.target.open; }, true);
document.addEventListener('change', e => {
  const t = e.target;
  if(t.dataset.tog){
    const k = t.dataset.tog;
    if(k === 'radar'){ setRadar(t.checked); return; }
    S.settings[k] = t.checked; saveSettings();
    if(k === 'wake') wake();
    if(k === 'headingUp') MAP.follow(MAP.view.follow);
    if(k === 'radarLoop'){ if(t.checked && !S.settings.radar) setRadar(true); else radarAnimate(); }
    if(k === 'streets' && t.checked && !navigator.onLine) toast('The street map shows when there\'s signal');
    syncMapButtons(); MAP.redraw(); renderRadarChip();
  }
});
$('#fileIn').addEventListener('change', async e => {
  const file = e.target.files[0]; e.target.value = ''; if(!file) return;
  try{
    const j = JSON.parse(await file.text());
    if(!Array.isArray(j.days) || !j.days.length) throw new Error('no days[]');
    const id = file.name.replace(/\.trip\.json$|\.json$/i, '').replace(/[^\w-]+/g, '-').toLowerCase() || 'trip';
    if(!LS.set('rt.trip.' + id, j)) throw new Error('phone storage is full');
    const imp = LS.get('rt.imported', {}); imp[id] = { name: j.trip || id, start: j.start || j.days[0].date, end: j.end || j.days[j.days.length-1].date }; LS.set('rt.imported', imp);
    closeSheet(); await loadIndex(); await openTrip(id); toast('Opened ' + (j.trip || id));
  }catch(err){ toast('Could not open that file: ' + err.message, 4000); }
});
$('#menuBtn').onclick = renderMenu;
$('#sheet').addEventListener('click', e => { if(e.target.id === 'sheet') closeSheet(); });
$('#bFollow').onclick = () => { if(!S.fix){ startGPS(); toast('Waiting for GPS…'); } MAP.follow(true); };
$('#bToday').onclick = () => MAP.fitDay(curDay());
$('#bLoop').onclick = () => MAP.fitLoop();
$('#bRadar').onclick = () => setRadar(!S.settings.radar);
$('#bLayers').onclick = e => { e.stopPropagation(); const pop = $('#layerPop'); pop.hidden = !pop.hidden; $('#bLayers').setAttribute('aria-expanded', !pop.hidden); syncMapButtons(); };
document.addEventListener('pointerdown', e => { const pop = $('#layerPop'); if(!pop.hidden && !e.target.closest('#layerPop,#bLayers')){ pop.hidden = true; $('#bLayers').setAttribute('aria-expanded', 'false'); } });
$('#bBig').onclick = () => { S.settings.big = !S.settings.big; saveSettings(); syncMapButtons(); renderHud(); };
$('#simStop').onclick = () => stopSim();
window.addEventListener('online', () => { renderPills(); prefetchWx(); MAP.redraw(); setTimeout(() => snapRoads(false), 3000); });
window.addEventListener('offline', () => { renderPills(); MAP.redraw(); renderRadarChip(); });
document.addEventListener('visibilitychange', () => { if(document.hidden) saveStore(true); else { wake(); renderAll(); } });
window.addEventListener('pagehide', () => saveStore(true));

/* ============================== radar ============================== */
let radarTimer = null;
function setRadar(on){
  S.settings.radar = on; saveSettings();
  if(on){
    if(!navigator.onLine) toast('Radar needs signal. It shows as soon as you have it.');
    if(MAP.spanMiles() < 120) MAP.zoomToMiles(200);   // storms come from a ways off, so step back
    radarMeta();
  }
  radarAnimate(); syncMapButtons(); renderRadarChip(); MAP.redraw();
}
function radarAnimate(){
  clearInterval(radarTimer); radarTimer = null;
  S.radarFrame = 5;
  if(S.settings.radar && S.settings.radarLoop){
    let hold = 0;
    radarTimer = setInterval(() => {
      if(document.hidden) return;
      if(S.radarFrame === 5 && hold < 3){ hold++; return; }
      hold = 0; S.radarFrame = (S.radarFrame + 1) % 6; renderRadarChip(); MAP.redraw();
    }, 650);
  }
  // a fresh frame every 5 minutes
  if(S.settings.radar && !S._radarRefresh) S._radarRefresh = setInterval(() => { if(S.settings.radar){ radarMeta(); MAP.redraw(); } }, 300000);
}
async function radarMeta(){
  if(!navigator.onLine) return;
  try{
    const j = await (await fetch('https://mesonet.agron.iastate.edu/data/gis/images/4326/USCOMP/n0q_0.json', { cache: 'no-store' })).json();
    const v = j?.meta?.valid || j?.valid || j?.meta?.vtime;
    S.radarValid = v ? Date.parse(v) : null;
  }catch(e){ S.radarValid = null; }
  S.radarFetched = Date.now(); renderRadarChip();
}
function renderRadarChip(){
  const c = $('#radarChip'); if(!c) return;
  c.hidden = !S.settings.radar;
  if(c.hidden) return;
  if(!navigator.onLine){ c.innerHTML = `<span>RADAR · NEEDS SIGNAL</span>`; return; }
  const mins = [50, 40, 30, 20, 10, 0][S.radarFrame ?? 5];
  const base = S.radarValid || S.radarFetched || Date.now();
  const when = mins ? `−${mins} MIN` : (S.radarValid ? fmtTime(S.radarValid).toUpperCase() : 'LATEST');
  c.innerHTML = `<span>RADAR · ${when}</span><span class="rbar" title="Light to heavy"></span><button data-act="rloop">${S.settings.radarLoop ? '❚❚' : '▶'}</button>`;
}

/* ============================== screen wake lock ============================== */
let wakeLock = null;
async function wake(){
  if(!S.settings.wake){ try{ await wakeLock?.release(); }catch(e){} wakeLock = null; return; }
  if(!('wakeLock' in navigator) || document.hidden || wakeLock) return;
  try{ wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }catch(e){}
}

/* ============================== GPX ============================== */
async function exportGPX(){
  const st = store(), keys = Object.keys(st.crumbs).sort();
  if(!keys.length) return toast('No breadcrumb recorded yet');
  let x = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Road Trip Map" xmlns="http://www.topografix.com/GPX/1/1"><metadata><name>${esc(S.trip.trip)}</name></metadata>\n`;
  for(const k of keys){ const a = st.crumbs[k]; if(!a || a.length < 3) continue;
    x += `<trk><name>${k}</name><trkseg>`; for(let i = 0; i < a.length; i += 3) x += `<trkpt lat="${a[i+1]}" lon="${a[i]}"><time>${new Date(a[i+2]*1000).toISOString()}</time></trkpt>`; x += `</trkseg></trk>\n`; }
  x += `</gpx>`;
  const name = (S.tripId || 'trip') + '.gpx';
  const file = new File([x], name, { type: 'application/gpx+xml' });
  try{ if(navigator.canShare?.({ files: [file] })){ await navigator.share({ files: [file], title: name }); return; } }catch(e){ if(e.name === 'AbortError') return; }
  const url = URL.createObjectURL(file), aEl = document.createElement('a'); aEl.href = url; aEl.download = name; document.body.appendChild(aEl); aEl.click(); aEl.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/* ============================== theme ============================== */
function applyTheme(){ const th = S.settings.theme; if(th === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = th; setTimeout(() => MAP.repalette(), 0); }
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => MAP.repalette());

/* ============================== boot ============================== */
setInterval(() => { if(!S.trip) return; renderPills(); renderHud(); if(S.tab === 'drive' || S.tab === 'trip' || S.tab === 'drivers') renderPanel(); MAP.redraw(); }, 15000);
setInterval(() => { if(S.trip && navigator.onLine) prefetchWx(); }, 10 * 60 * 1000);
(async function boot(){
  applyTheme(); syncMapButtons(); renderPills();
  if('serviceWorker' in navigator){
    try{ await navigator.serviceWorker.register('sw.js'); }catch(e){ console.warn('sw', e); }
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if(!reloaded && S._swReady){ reloaded = true; toast('App updated'); } S._swReady = true; });
    S._swReady = !!navigator.serviceWorker.controller;
  }
  try{ navigator.storage?.persist?.(); }catch(e){}
  await loadIndex();
  const want = LS.get('rt.trip', null);
  await openTrip(S.index.some(e => e.id === want) ? want : S.index[0]?.id);
  startGPS();
  if(S.settings.radar){ radarMeta(); radarAnimate(); renderRadarChip(); }
  // warm the cache with every listed trip so the menu works offline
  if(navigator.onLine) for(const e of S.index) if(!e.imported) getTripData(e).catch(() => {});
})();
