'use strict';
/* Road Trip Map, part 2 of 3: weather, trip and drivers tabs. Loads after app-1.js and shares its names. */
/* ============================== weather ============================== */
const WX_TTL = 30 * 60 * 1000;
async function getWxJSON(url, ms = 12000){
  const c = new AbortController(), tm = setTimeout(() => c.abort(), ms);
  try{ const r = await fetch(url, { headers: { Accept: 'application/geo+json' }, signal: c.signal, cache: 'no-store' }); if(!r.ok) throw new Error('NWS ' + r.status); return await r.json(); }
  finally{ clearTimeout(tm); }
}
const cToF = c => c == null ? null : c * 9/5 + 32;
const kmhToMph = v => v == null ? null : v / 1.609;
function windMax(s){ const m = String(s || '').match(/(\d+)(?:\s*to\s*(\d+))?\s*mph/); return m ? +(m[2] || m[1]) : null; }
async function wxLoad(key, lat, lon, label, force){
  const cur = LS.get('rt.wx.' + key, null);
  const fresh = cur && Date.now() - cur.t < WX_TTL && hav(cur.lat, cur.lon, lat, lon) < 15;
  if((fresh && !force) || S.wxBusy[key] || !navigator.onLine) return cur;
  if(!force && S.wxFail?.[key] && Date.now() - S.wxFail[key] < 120000) return cur;
  S.wxBusy[key] = true;
  try{
    const la = lat.toFixed(4), lo = lon.toFixed(4);
    const p = (await getWxJSON(`https://api.weather.gov/points/${la},${lo}`)).properties;
    const rl = p.relativeLocation?.properties;
    const [fc, hr, al, stn] = await Promise.allSettled([getWxJSON(p.forecast), getWxJSON(p.forecastHourly), getWxJSON(`https://api.weather.gov/alerts/active?point=${la},${lo}`), getWxJSON(p.observationStations)]);
    let obs = null;
    if(stn.status === 'fulfilled'){
      const s0 = stn.value.features?.[0]?.properties;
      if(s0){ try{ const o = (await getWxJSON(`https://api.weather.gov/stations/${s0.stationIdentifier}/observations/latest`)).properties;
        obs = { t: o.timestamp, text: o.textDescription, tF: cToF(o.temperature?.value), wind: kmhToMph(o.windSpeed?.value), gust: kmhToMph(o.windGust?.value), dir: o.windDirection?.value, rh: o.relativeHumidity?.value, station: s0.name };
      }catch(e){} }
    }
    const data = { t: Date.now(), lat, lon, label, place: rl ? `${rl.city}, ${rl.state}` : '',
      periods: fc.status === 'fulfilled' ? fc.value.properties.periods.slice(0, 8).map(q => ({ n: q.name, d: q.isDaytime, T: q.temperature, ws: q.windSpeed, wd: q.windDirection, s: q.shortForecast, pop: q.probabilityOfPrecipitation?.value, det: q.detailedForecast })) : (cur?.periods || []),
      hourly: hr.status === 'fulfilled' ? hr.value.properties.periods.slice(0, 24).map(q => ({ st: q.startTime, T: q.temperature, ws: q.windSpeed, wd: q.windDirection, s: q.shortForecast, pop: q.probabilityOfPrecipitation?.value })) : (cur?.hourly || []),
      alerts: al.status === 'fulfilled' ? al.value.features.map(f => ({ ev: f.properties.event, h: f.properties.headline, sev: f.properties.severity, ends: f.properties.ends || f.properties.expires, d: (f.properties.description || '').slice(0, 700) })) : (cur?.alerts || []),
      obs };
    LS.set('rt.wx.' + key, data); S.wxErr[key] = null; if(S.wxFail) S.wxFail[key] = 0;
    return data;
  }catch(e){ S.wxErr[key] = e.message || 'No connection'; (S.wxFail || (S.wxFail = {}))[key] = Date.now(); return cur; }
  finally{ S.wxBusy[key] = false; if(S.tab === 'wx' || S.tab === 'drive') renderPanel(); }
}
function herePoint(){
  if(S.fix) return { lat: S.fix.lat, lon: S.fix.lon, label: 'Where you are' };
  const D = curDay(), p = D?._route.pts[0];
  return p ? { lat: p[1], lon: p[0], label: 'Start of Day ' + D.day } : null;
}
function wxHere(force){ const h = herePoint(); if(h) return wxLoad('here', h.lat, h.lon, h.label, force); }
function wxCamp(force){ const D = curDay(); if(D && D._dest) return wxLoad('camp', D._dest.lat, D._dest.lon, D._dest.name, force); }
function prefetchWx(){ if(!navigator.onLine) return; wxHere(false); wxCamp(false); }
function ageStr(t){ const m = Math.round((Date.now() - t)/60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m/60) + ' h ago' : fmtDateShort(dateKey(new Date(t))); }
function wxMini(){
  const w = LS.get('rt.wx.here', null);
  if(!w) return `<div class="card"><div class="lbl">Weather</div><div class="empty">${navigator.onLine ? 'Loading the National Weather Service forecast…' : 'No saved forecast yet. It loads the next time you have signal.'}</div></div>`;
  const o = w.obs, p0 = w.periods[0];
  const temp = o?.tF != null ? Math.round(o.tF) : p0 ? p0.T : null;
  const wind = o?.wind != null ? `${o.dir != null ? cardinal(o.dir) + ' ' : ''}${Math.round(o.wind)} mph${o.gust ? ', gusts ' + Math.round(o.gust) : ''}` : p0 ? `${p0.wd} ${p0.ws}` : '';
  const windy = (o?.gust || 0) >= 30 || (o?.wind || 0) >= 22 || (windMax(p0?.ws) || 0) >= 25;
  return `<div class="card" data-act="gowx" style="cursor:pointer"><div class="spread"><div class="lbl">Weather · ${esc(w.place || w.label)}</div><span class="sub mono">${ageStr(w.t)}</span></div>
    <div class="row" style="margin-top:4px"><span class="big">${temp == null ? '—' : temp + '°'}</span><span>${esc(o?.text || p0?.s || '')}<br><span class="sub">${esc(wind)}</span></span></div>
    ${p0 ? `<div class="sub" style="margin-top:4px">${esc(p0.n)}: ${esc(p0.s)}, ${p0.d ? 'high' : 'low'} ${p0.T}°</div>` : ''}
    ${w.alerts.length ? `<div class="row" style="margin-top:6px">${w.alerts.slice(0,3).map(a => `<span class="chip bad">⚠ ${esc(a.ev)}</span>`).join('')}</div>` : ''}
    ${windy && !noTow() ? `<div class="warnbox">Windy for towing. Keep the awning in and ease off in crosswinds.</div>` : ''}</div>`;
}
function hourlyChart(hr){
  const H = hr.slice(0, 12); if(H.length < 2) return '';
  const W = 340, Ht = 120, padL = 8, padR = 8, top = 22, bot = 92;
  const Ts = H.map(x => x.T), lo = Math.min(...Ts) - 2, hi = Math.max(...Ts) + 2;
  const x = i => padL + i * (W - padL - padR) / (H.length - 1);
  const y = v => bot - (v - lo) / (hi - lo || 1) * (bot - top);
  const line = H.map((q, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(q.T).toFixed(1)}`).join('');
  const bw = (W - padL - padR) / H.length * 0.55;
  let s = `<svg class="chart" viewBox="0 0 ${W} ${Ht}" role="img" aria-label="Next 12 hours: temperature and chance of rain">`;
  H.forEach((q, i) => { const pp = q.pop || 0; if(pp > 0){ const hgt = pp / 100 * 34; s += `<rect x="${(x(i) - bw/2).toFixed(1)}" y="${(bot - hgt).toFixed(1)}" width="${bw.toFixed(1)}" height="${hgt.toFixed(1)}" rx="2" fill="var(--navy)" opacity=".35"/>`; } });
  s += `<path d="${line}" fill="none" stroke="var(--gold)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
  H.forEach((q, i) => {
    s += `<circle cx="${x(i).toFixed(1)}" cy="${y(q.T).toFixed(1)}" r="2.6" fill="var(--gold)"/>`;
    if(i % 2 === 0 || i === H.length - 1) s += `<text x="${x(i).toFixed(1)}" y="${(y(q.T) - 7).toFixed(1)}" text-anchor="middle" font-family="IBM Plex Mono" font-size="10" font-weight="600" fill="var(--ink)">${q.T}°</text>`;
    if(i % 3 === 0){ const d = new Date(q.st); s += `<text x="${x(i).toFixed(1)}" y="${Ht - 14}" text-anchor="middle" font-family="IBM Plex Mono" font-size="9.5" fill="var(--muted)">${d.toLocaleTimeString([], {hour:'numeric'})}</text>`;
      const wm = windMax(q.ws); s += `<text x="${x(i).toFixed(1)}" y="${Ht - 2}" text-anchor="middle" font-family="IBM Plex Mono" font-size="9" fill="${wm >= 20 ? 'var(--rust)' : 'var(--muted)'}">${esc(q.wd)} ${wm ?? ''}</text>`; }
  });
  return s + `</svg><div class="legend"><span><i style="background:var(--gold)"></i>Temp °F</span><span><i style="background:var(--navy);opacity:.35"></i>Rain chance</span><span>Wind mph</span></div>`;
}
function wxBlock(key, title){
  const w = LS.get('rt.wx.' + key, null), err = S.wxErr[key], busy = S.wxBusy[key];
  let h = `<div class="card ${key === 'camp' ? 'green' : 'accent'}"><div class="spread"><div class="lbl">${esc(title)}</div><button class="chip" data-act="wxrefresh" data-key="${key}">${busy ? 'Loading…' : '↻ Refresh'}</button></div>`;
  if(!w){ return h + `<div class="empty" style="margin-top:6px">${busy ? 'Loading…' : err ? 'Could not reach the Weather Service (' + esc(err) + ').' : navigator.onLine ? 'Loading…' : 'Offline, and nothing saved yet.'}</div></div>`; }
  h += `<h3>${esc(w.place || w.label)}</h3><div class="sub">${w.label ? esc(w.label) + ' · ' : ''}NWS forecast saved ${ageStr(w.t)}${err && !busy ? ' · showing saved copy' : ''}</div>`;
  const o = w.obs;
  if(o && o.tF != null) h += `<div class="wxnow" style="margin-top:8px"><span class="tmp">${Math.round(o.tF)}°</span><div><b>${esc(o.text || '')}</b><div class="sub">Wind ${o.dir != null ? cardinal(o.dir) + ' ' : ''}${o.wind != null ? Math.round(o.wind) + ' mph' : '—'}${o.gust ? ', gusts ' + Math.round(o.gust) : ''}${o.rh != null ? ' · ' + Math.round(o.rh) + '% humidity' : ''}</div><div class="sub mono">${esc(o.station || '')} · ${o.t ? fmtTime(Date.parse(o.t)) : ''}</div></div></div>`;
  for(const a of w.alerts) h += `<details class="alert"><summary><b>⚠ ${esc(a.ev)}</b>${a.ends ? ` <span class="sub">until ${esc(new Date(a.ends).toLocaleString([], {weekday:'short', hour:'numeric', minute:'2-digit'}))}</span>` : ''}</summary><div style="margin-top:6px;white-space:pre-wrap">${esc(a.h || '')}\n\n${esc(a.d || '')}</div></details>`;
  if(key === 'here' && w.hourly.length) h += hourlyChart(w.hourly);
  if(w.periods.length) h += `<div class="periods">${w.periods.slice(0, key === 'camp' ? 4 : 6).map(p => `<div><div class="lbl">${esc(p.n)}</div><b>${p.T}°</b> <span class="sub">${p.d ? 'high' : 'low'}</span><div>${esc(p.s)}</div><div class="sub">${esc(p.wd)} ${esc(p.ws)}${p.pop ? ' · ' + p.pop + '% rain' : ''}</div></div>`).join('')}</div>`;
  if(w.periods[0]?.det) h += `<details><summary>Full forecast text ▾</summary><div style="font-size:14px">${w.periods.slice(0,4).map(p => `<p style="margin-top:6px"><b>${esc(p.n)}:</b> ${esc(p.det)}</p>`).join('')}</div></details>`;
  return h + `</div>`;
}
function renderWx(){
  if(navigator.onLine){ wxHere(false); wxCamp(false); }
  const D = curDay();
  return wxBlock('here', S.fix ? 'Where you are' : 'Start of today') + wxBlock('camp', D._camp ? 'Tonight\'s ' + W('camp') : 'Destination') +
    `<div class="sub" style="text-align:center">Forecasts from the National Weather Service (weather.gov). They refresh every 30 minutes with signal, and the last one stays on the phone when you're out of range.</div>`;
}

/* ============================== Trip tab ============================== */
function renderTrip(){
  const t = S.trip, D = curDay(), n = nav(D), st = store();
  let h = clockCard(D, n, false);
  // planned vs actual by day
  const maxMi = Math.max(...t.days.map(d => Math.max(d._planMi, st.days[d.date]?.mi || 0)), 1);
  h += `<div class="card"><div class="lbl">Miles by day: plan vs GPS</div><div class="dbars">` + t.days.map(d => {
    const a = st.days[d.date]?.mi || 0;
    return `<div class="dbar ${d.day === D.day ? 'cur' : ''}"><span>D${d.day} ${esc(d.dow || '')}</span><div class="tr"><i class="p" style="width:${d._planMi / maxMi * 100}%"></i><i class="a" style="width:${a / maxMi * 100}%"></i></div><span style="text-align:right">${a ? fmtMi(a) + '/' : ''}${d._planMi}</span></div>`;
  }).join('') + `</div><div class="legend"><span><i style="background:var(--gold);opacity:.35"></i>Planned</span><span><i style="background:var(--green)"></i>Driven (GPS)</span></div></div>`;
  // per-day table
  h += `<div class="card"><div class="lbl">Wheel time by day</div><ul class="stoplist">` + t.days.map(d => {
    const a = st.days[d.date];
    return `<li><span class="mono" style="width:34px">D${d.day}</span><span>${esc(shortName(d.to))}</span><span class="m">${a ? fmtWheel(a.mov) + ' / ' : ''}${fmtWheel((d.drive_hours||0)*3600)}</span></li>`;
  }).join('') + `</ul></div>`;
  h += `<div class="card"><div class="lbl">Breadcrumb</div><div class="sub" style="margin-top:4px">The rust-colored trail on the map is where the phone has been. It records only while the app is open on screen.</div><div class="btns"><button class="btn ghost" data-act="gpx">Export GPX</button></div></div>`;
  if(S.sim) h = `<div class="warnbox">Simulated numbers. They're not saved and they clear when the simulation stops.</div>` + h;
  return h;
}

/* ============================== drivers ==============================
   Trip file: drivers [{id, name, role:"adult"?}] and per day legs [{to, driver, note}], in driving order.
   'to' names a waypoint or stop; the last leg ends at "camp". Each leg's miles are its share of the day's
   towing miles (measured along the road line), and its hours the same share of the day's towing hours.
   Reassigning a leg on the phone is saved per trip (rt.drv.<trip>). GPS wheel time and miles are credited
   to the leg the truck is on (day.lg[legKey] = [seconds, miles]), so a reassigned leg carries its time with it. */
function prepDrivers(t){
  let slot = 1;
  t._drivers = (Array.isArray(t.drivers) ? t.drivers : []).filter(d => d && d.id != null).map(d => {
    const adult = d.role === 'adult';
    return { id: String(d.id), name: String(d.name || d.id), adult, c: adult ? 0 : Math.min(slot++, 5) };
  });
  // initials for the charts: first letter, or two when two drivers share one
  for(const d of t._drivers) d.ini = t._drivers.some(o => o !== d && o.name[0].toUpperCase() === d.name[0].toUpperCase()) ? d.name.slice(0, 2) : d.name[0].toUpperCase();
  t._drvById = Object.fromEntries(t._drivers.map(d => [d.id, d]));
}
function drv(id){ return S.trip?._drvById?.[id] || { id, name: id ? String(id) : 'Open', ini: id ? String(id)[0].toUpperCase() : '?', adult: false, c: 0, unknown: true }; }
function hasDrivers(){ return !!(S.trip && S.trip._drivers?.length && S.trip.days.some(d => d._legs?.length)); }
function syncDriverTab(){ const on = hasDrivers(); $('#tabDrivers').hidden = !on; $('#tabs').classList.toggle('five', on); if(!on && S.tab === 'drivers') S.tab = 'drive'; }
function buildLegs(d){
  const L = Array.isArray(d.legs) ? d.legs : [], line = d._route;
  if(!L.length || !(d.tow_miles > 0) || !line || line.total < 0.5) return [];
  const total = line.total, towMi = d.tow_miles;
  const towH = (d.drive_hours || 0) * towMi / (towMi + (d.truck_miles || 0));
  const pts = [...(d.waypoints || []), ...(d.stops || [])];
  const dest = d._dest ? shortName(d._dest.name) : shortName(d.to || 'End');
  const out = []; let prev = 0, from = d.waypoints?.[0]?.name || shortName(d.from || 'Start');
  for(const lg of L){
    let end, to;
    if(!lg.to || ['camp', 'hotel', 'end', 'home'].includes(lg.to)){ end = total; to = dest; }
    else {
      const p = pts.find(w => w.name === lg.to) || pts.find(w => shortName(w.name) === lg.to);
      const pr = p ? project(line, p.lat, p.lon, prev) : null;
      if(!pr){ console.warn(`Day ${d.day}: leg stop "${lg.to}" is not a waypoint or stop`); continue; }
      end = Math.max(prev, pr.prog); to = lg.to;
    }
    const mi = lg.mi != null ? +lg.mi : (end - prev) / total * towMi;
    out.push({ day: d.day, i: out.length, k: `${d.day}|${from}>${to}`, from, to, p0: prev, p1: end, mi, h: towMi ? towH * mi / towMi : 0, plan: lg.driver != null ? String(lg.driver) : null, note: lg.note || '' });
    prev = end; from = to;
  }
  return out;
}
function legDriver(l){ return S.drvEdits[l.k] || l.plan; }
function legAtProg(D, prog){ const L = D._legs; for(const l of L) if(prog < l.p1 - 0.05) return l; return L[L.length - 1] || null; }
/* The leg the truck is on, from GPS. Null with no fix, on a truck-only side trip, or far off the route on a new day. */
function legNow(D, g){
  if(!D || !D._legs?.length || !g || g.day !== D.day || g.line !== 'route') return null;
  if(g.dist < 5){ const l = legAtProg(D, g.prog); S._lastLeg = { day: D.day, k: l?.k }; return l; }
  return S._lastLeg && S._lastLeg.day === D.day ? D._legs.find(l => l.k === S._lastLeg.k) || null : null;
}
/* The leg to show: where GPS puts you, or the day's first leg before there's a fix */
function legShown(D){ if(!D?._legs?.length) return null; const g = S.geo && S.geo.day === D.day ? S.geo : null; return legNow(D, g) || (!S.fix ? D._legs[0] : null); }
function creditLeg(day, l, sec, mi){ if(!l) return; const m = day.lg || (day.lg = {}); const c = m[l.k] || (m[l.k] = [0, 0]); c[0] += sec; c[1] += mi; }
/* After a gap (app closed while driving), split the time across the legs between where we were and where we are */
function creditGap(day, D, a, g, l, sec, mi){
  if(D && D._legs.length && g && g.line === 'route' && a.line === 'route' && a.lineDay === D.day && g.prog > a.prog + 0.5){
    const span = g.prog - a.prog;
    for(const x of D._legs){ const ov = Math.min(x.p1, g.prog) - Math.max(x.p0, a.prog); if(ov > 0) creditLeg(day, x, sec * ov / span, mi * ov / span); }
  } else creditLeg(day, l, sec, mi);
}
function swapAt(D, item){
  if(!item || !hasDrivers()) return null;
  const l = legShown(D); if(!l || l.i >= D._legs.length - 1) return null;
  if(item.name !== l.to && item.short !== l.to && !item.alias.includes(l.to)) return null;
  return drv(legDriver(D._legs[l.i + 1]));
}
function setLegDriver(k, id){
  const l = S.trip.days.flatMap(d => d._legs).find(x => x.k === k); if(!l) return;
  if(!id || id === l.plan) delete S.drvEdits[k]; else S.drvEdits[k] = id;
  LS.set('rt.drv.' + S.tripId, S.drvEdits);
}
function drvStats(){
  const t = S.trip, st = store(), keys = new Set(t.days.map(d => d.date));
  const act = {};
  for(const [key, v] of Object.entries(st.days)) if(keys.has(key) || S.sim) for(const [k, c] of Object.entries(v.lg || {})){ const o = act[k] || (act[k] = [0, 0]); o[0] += c[0]; o[1] += c[1]; }
  const by = {}; const row = d => ({ d, planH: 0, planMi: 0, legs: 0, actS: 0, actMi: 0 });
  for(const d of t._drivers) by[d.id] = row(d);
  for(const D of t.days) for(const l of D._legs){
    const id = legDriver(l) || '_open', b = by[id] || (by[id] = row(drv(legDriver(l))));
    b.planH += l.h; b.planMi += l.mi; b.legs++;
    const a = act[l.k]; if(a){ b.actS += a[0]; b.actMi += a[1]; }
  }
  return { act, list: Object.values(by) };
}
const dotC = c => `<i class="dot" style="background:var(--dv${c})"></i>`;
function wheelCard(D, full){
  if(!hasDrivers()) return '';
  const L = D._legs;
  if(!L.length){
    if(!full) return '';
    const nxt = S.trip.days.find(d => d.day > D.day && d._legs.length);
    return `<div class="card accent"><div class="lbl">Behind the wheel · Day ${D.day}</div><h3 style="margin-top:4px">${noTow() ? 'No road miles today' : 'No towing today'}</h3><div class="sub">${D.truck_miles ? noTow() ? `It's a side-trip day (${D.truck_miles} mi), so it isn't in the rotation.` : `It's a truck-only day (${D.truck_miles} mi), so it doesn't count toward towing time.` : noTow() ? 'Nobody needs to drive.' : 'Nothing to tow.'}${nxt ? ` Day ${nxt.day} starts with ${esc(drv(legDriver(nxt._legs[0])).name)}.` : ''}</div></div>`;
  }
  const g = S.geo && S.geo.day === D.day ? S.geo : null;
  const l = legShown(D);
  if(!l){
    // on a truck-only side trip, or GPS lost the route
    if(!full) return '';
    return `<div class="card accent"><div class="lbl">Behind the wheel · Day ${D.day}</div><div class="sub" style="margin-top:4px">${g && g.line === 'side' ? `You're on a ${noTow() ? '' : 'truck-only '}side trip, so this time isn't counted as ${W('towing')}.` : 'Waiting for GPS to place you on today\'s route.'} Pick a leg below to see or change who drives it.</div></div>`;
  }
  const d = drv(legDriver(l)), nx = L[l.i + 1], nd = nx ? drv(legDriver(nx)) : null;
  const left = g && g.line === 'route' && g.dist < 5 ? Math.max(0, (l.p1 - g.prog) * D._scale) : null;
  const then = nx ? `Swap at <b>${esc(l.to)}</b>${left != null ? ` in ${fmtMi(left)} mi` : ` (${fmtMi(l.mi)} mi)`} → ${dotC(nd.c)} <b>${esc(nd.name)}</b>` : `Drives it in to <b>${esc(l.to)}</b>${left != null ? `, ${fmtMi(left)} mi to go` : ''}${!noTow() && D._camp && S.trip._drivers.find(x => x.adult) ? `. ${esc(S.trip._drivers.find(x => x.adult).name)} backs it in.` : ''}`;
  const lbl = `${g ? 'Behind the wheel' : 'Starts the day'} · leg ${l.i + 1} of ${L.length}`;
  if(!full) return `<div class="card" data-act="godrv" style="cursor:pointer"><div class="spread"><div class="lbl">${lbl}</div><span class="chip">Drivers ›</span></div>
    <div class="wheel">${dotC(d.c)}<span class="mid">${esc(d.name)}</span><span class="sub">${esc(l.from)} → ${esc(l.to)}</span></div><div class="then" style="display:flex;flex-wrap:wrap;align-items:center;gap:5px">${then}</div></div>`;
  return `<div class="card accent"><div class="lbl">${lbl} · Day ${D.day}</div>
    <div class="wheel">${dotC(d.c)}<span class="big">${esc(d.name)}</span></div>
    <div class="sub" style="margin-top:2px">${esc(l.from)} → ${esc(l.to)} · ${fmtMi(l.mi)} mi · ${fmtDur(l.h)}</div>
    ${l.note ? `<div class="note">${esc(l.note)}</div>` : ''}
    <div class="then" style="display:flex;flex-wrap:wrap;align-items:center;gap:5px">${then}</div>
    <div class="lbl" style="margin-top:10px">Who's driving this leg?</div>
    <div class="dpick">${S.trip._drivers.map(x => `<button class="dbtn" data-act="legset" data-k="${esc(l.k)}" data-drv="${esc(x.id)}" aria-pressed="${x.id === legDriver(l)}">${dotC(x.c)}${esc(x.name)}</button>`).join('')}</div></div>`;
}
function renderDrivers(){
  const t = S.trip, cur = curDay(), ds = drvStats();
  const sel = t.days.find(d => d.day === S.ui.drvDay) || cur;
  let h = S.sim ? `<div class="warnbox">Simulated drive: the driven times below are pretend and clear when the simulation stops. Leg changes you make are real.</div>` : '';
  h += wheelCard(cur, true);
  // ---- totals by driver
  const list = ds.list.filter(b => b.legs || b.actS > 60);
  const total = list.reduce((s, b) => s + b.planH, 0) || 1;
  const anyAct = list.some(b => b.actS > 60);
  const maxH = Math.max(...list.map(b => Math.max(b.planH, b.actS / 3600)), 0.1);
  const teens = list.filter(b => !b.d.adult && !b.d.unknown);
  let fair = '';
  if(teens.length > 1){
    const val = b => anyAct ? b.actS / 3600 : b.planH;
    const srt = teens.slice().sort((a, b) => val(b) - val(a)), gap = val(srt[0]) - val(srt[srt.length - 1]);
    fair = gap <= 0.5 ? `<span class="chip ok">${anyAct ? 'Driven' : 'Plan'}: even, within ${fmtDur(gap)}</span>` : `<span class="chip gold">${anyAct ? 'Driven: ' : ''}${esc(srt[0].d.name)} +${fmtDur(gap)} over ${esc(srt[srt.length - 1].d.name)}</span>`;
  }
  h += `<div class="card"><div class="spread"><div class="lbl">${W('Towing')} time</div>${fair}</div>
    <div class="share" role="img" aria-label="Share of planned ${W('towing')} time">${list.map(b => { const pct = Math.round(b.planH / total * 100); return `<i style="flex:${b.planH.toFixed(3)} 1 0;background:var(--dv${b.d.c});color:var(--dv${b.d.c}i)" title="${esc(b.d.name)}: ${pct}%">${pct >= 12 ? esc(b.d.ini) + ' ' + pct + '%' : pct >= 5 ? esc(b.d.ini) : ''}</i>`; }).join('')}</div>`;
  h += list.map(b => `<div class="drow"><div class="spread"><span class="dname">${dotC(b.d.c)}<b>${esc(b.d.name)}</b></span><span class="mono">${anyAct ? `<b>${fmtDur(b.actS / 3600)}</b> of ` : ''}${fmtDur(b.planH)}</span></div>
    <div class="tr"><i style="width:${b.planH / maxH * 100}%;background:var(--dv${b.d.c})"></i>${anyAct ? `<i class="a" style="width:${Math.min(100, b.actS / 3600 / maxH * 100)}%;background:var(--dv${b.d.c})"></i>` : ''}</div>
    <div class="sub mono" style="margin-top:3px;font-size:11px">${anyAct ? `${b.actMi < 0.5 ? 0 : fmtMi(b.actMi)} mi driven · ` : ''}${fmtMi(b.planMi)} mi planned · ${b.legs} leg${b.legs === 1 ? '' : 's'}</div></div>`).join('');
  h += `<div class="legend"><span><i style="background:var(--muted);opacity:.35"></i>Planned</span>${anyAct ? `<span><i style="background:var(--muted)"></i>Driven (GPS)</span>` : `<span>Driven time fills in from GPS as you go</span>`}</div></div>`;
  // ---- rotation by day
  const dayH = d => d._legs.reduce((s, l) => s + l.h, 0);
  const maxDay = Math.max(...t.days.map(dayH), 0.1), today = S.sim ? cur.date : dateKey();
  h += `<div class="card"><div class="lbl">Who ${W('tows')} each day</div><div class="sub" style="margin-top:2px">Bar length is ${W('towing')} hours. Tap a day for its legs.</div><div class="rot">` + t.days.map(d => {
    const th = dayH(d), attrs = `data-act="drvday" data-dd="${d.day}" aria-current="${d.day === sel.day}" class="${d.date === today ? 'today' : ''}"`;
    if(!d._legs.length) return `<button ${attrs}><span>D${d.day} ${esc(d.dow || '')}</span><span class="none">${d.truck_miles ? `${W('side')}${noTow() ? '' : ', no towing'}` : 'No ' + W('towing')}</span><span></span></button>`;
    return `<button ${attrs}><span>D${d.day} ${esc(d.dow || '')}</span><span class="sg" style="width:${th / maxDay * 100}%">${d._legs.map(l => { const x = drv(legDriver(l)); return `<i style="flex:${l.h.toFixed(3)} 1 0;background:var(--dv${x.c});color:var(--dv${x.c}i)" title="${esc(l.from)} → ${esc(l.to)}: ${esc(x.name)}, ${fmtDur(l.h)}">${l.h / maxDay > 0.07 ? esc(x.ini) : ''}</i>`; }).join('')}</span><span style="text-align:right">${fmtWheel(th * 3600)}</span></button>`;
  }).join('') + `</div><div class="legend" style="flex-wrap:wrap;gap:6px 14px">${t._drivers.map(x => `<span class="dname">${dotC(x.c)}${esc(x.name)}</span>`).join('')}</div></div>`;
  // ---- the selected day's legs
  h += dayLegsCard(sel, ds.act);
  // ---- house rules
  if(Array.isArray(t.driving_rules) && t.driving_rules.length) h += `<div class="card rust"><div class="lbl">Driving rules</div><ul style="margin:6px 0 0 18px;font-size:14px">${t.driving_rules.map(r => `<li style="margin-top:4px">${esc(r)}</li>`).join('')}</ul></div>`;
  return h;
}
function dayLegsCard(D, act){
  const edited = D._legs.some(l => S.drvEdits[l.k] && S.drvEdits[l.k] !== l.plan);
  const now = D.day === curDay().day ? legNow(D, S.geo && S.geo.day === D.day ? S.geo : null) : null;
  let h = `<div class="card green" id="dayLegs"><div class="spread"><div class="lbl">Day ${D.day} legs · ${esc(fmtDateShort(D.date))}</div>${edited ? `<button class="chip" data-act="drvreset" data-dd="${D.day}">Back to plan</button>` : ''}</div><h3>${esc(shortName(D.from))} → ${esc(shortName(D.to))}</h3>`;
  if(!D._legs.length) return h + `<div class="empty">${noTow() && D.truck_miles ? `Day ${D.day} is a ${D.truck_miles} mi side trip, so anyone can drive.` : `No ${W('towing')} on Day ${D.day}.${D.truck_miles ? ` The truck runs ${D.truck_miles} mi on its own.` : ''}`}</div></div>`;
  h += `<ul class="legs">` + D._legs.map(l => {
    const x = drv(legDriver(l)), a = act[l.k], ch = S.drvEdits[l.k] && S.drvEdits[l.k] !== l.plan;
    return `<li class="${now && now.k === l.k ? 'cur' : ''}"><div class="lh"><span class="ln">${l.i + 1}</span><span class="lr">${esc(l.from)} → ${esc(l.to)}</span><button class="dbtn" data-act="legpick" data-k="${esc(l.k)}" aria-expanded="${S.ui.legPick === l.k}">${dotC(x.c)}${esc(x.name)} ▾</button></div>
      <div class="row ind" style="gap:6px"><span class="mono" style="color:var(--muted)">${fmtMi(l.mi)} mi · ${fmtDur(l.h)}</span>${now && now.k === l.k ? '<span class="chip navy">Now</span>' : ''}${a && a[0] >= 60 ? `<span class="chip ok">Driven ${fmtDur(a[0] / 3600)} · ${fmtMi(a[1])} mi</span>` : ''}${ch ? `<span class="chip gold">Was ${esc(drv(l.plan).name)}</span>` : ''}</div>
      ${l.note ? `<div class="sub ind">${esc(l.note)}</div>` : ''}
      ${S.ui.legPick === l.k ? `<div class="dpick ind">${S.trip._drivers.map(o => `<button class="dbtn" data-act="legset" data-k="${esc(l.k)}" data-drv="${esc(o.id)}" aria-pressed="${o.id === legDriver(l)}">${dotC(o.c)}${esc(o.name)}</button>`).join('')}</div>` : ''}</li>`;
  }).join('') + `</ul>`;
  // the day's hours per driver
  const per = {}; for(const l of D._legs){ const id = legDriver(l); per[id] = (per[id] || 0) + l.h; }
  h += `<div class="row" style="margin-top:8px;gap:6px">${Object.entries(per).map(([id, hh]) => { const x = drv(id); return `<span class="chip">${dotC(x.c)}${esc(x.name)} ${fmtDur(hh)}</span>`; }).join('')}</div>`;
  return h + `</div>`;
}

