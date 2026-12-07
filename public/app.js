import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore, doc, getDoc, setDoc, deleteDoc, collection, query, where, getDocs } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';
import { BOSSES, BOSS_BY_ID, PRICE_BASIS, GENESIS_TOTAL, GENESIS_TRACES, DIFF_WORDS, symbolInfo, EXP_GROWTH_PER_LEVEL, BOSS_SPEC, levelFactor, forceFactor, RATE_DEFAULT_K, RATE_TIERS, RATE_NEAR, BOSS_FD, DOPING, RATE_NEED, RATE_HW_PER_CP, ATK_PCT_GUESS } from './data.js';

/* ───────── 기본 도구 ───────── */
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => (typeof u === 'string' && u.startsWith('https://')) ? u : '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
function eok(m) {
  if (m == null || isNaN(m)) return '—';
  if (Math.abs(m) >= 1e8) return (m / 1e8).toFixed(2) + '억';
  if (Math.abs(m) >= 1e4) return Math.round(m / 1e4).toLocaleString() + '만';
  return Math.round(m).toLocaleString();
}
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms); }

// 날짜는 전부 한국 시간 기준 'YYYY-MM-DD' 문자열로 다뤄요
const KST = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
const today = () => KST.format(new Date());
const toUTC = ymd => { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const fromUTC = dt => dt.toISOString().slice(0, 10);
const addDays = (ymd, n) => { const d = toUTC(ymd); d.setUTCDate(d.getUTCDate() + n); return fromUTC(d); };
const dow = ymd => toUTC(ymd).getUTCDay();
const weekKey = ymd => addDays(ymd, -((dow(ymd) - 4 + 7) % 7)); // 그 주 목요일
const monthKey = ymd => ymd.slice(0, 7);
const diffDays = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 864e5);
const md = ymd => `${+ymd.slice(5, 7)}월 ${+ymd.slice(8, 10)}일`;
function weekLabel(ymd) { const m = +ymd.slice(5, 7); const n = Math.ceil(+ymd.slice(8, 10) / 7); return `${m}월 ${['첫째', '둘째', '셋째', '넷째', '다섯째'][n - 1]} 주`; }
function untilKST(targetYmd) { // 한국 시간 기준 그 날짜 0시까지 남은 시간
  const ms = toUTC(targetYmd) - 9 * 36e5 - Date.now();
  const h = Math.max(0, Math.floor(ms / 36e5)); return h >= 24 ? `${Math.floor(h / 24)}일 ${h % 24}시간` : `${h}시간 ${Math.max(0, Math.floor(ms / 6e4) % 60)}분`;
}
const SCHED_START = '2026-06-25';

/* ───────── Firebase ───────── */
let fb = null;
try {
  const app = initializeApp(firebaseConfig);
  fb = { auth: getAuth(app), db: getFirestore(app) };
} catch (e) { console.error(e); }

const S = {
  user: null, set: null, clears: {}, loadedMonths: new Set(), tasks: { d: null, w: null }, hist: {},
  account: null, raw: {}, syncing: false, syncMsg: '',
  ui: { rateChar: null, rateNear: true, view: 'income', bossChar: null, bossTab: 'w', open: null, diff: 0, party: 1, world: null, period: 14, cal: monthKey(today()), day: null }
};
const DEFAULT_SET = { apiKey: '', characters: [], bossConfig: {}, goals: {}, genesis: {}, customTasks: [], priceOverrides: {}, rateCal: {}, rateHw: {}, doping2: {}, charLimit: 12, synced: {}, lastSync: 0 };

const uref = (...p) => doc(fb.db, 'users', S.user.uid, ...p);
let saveTimer = null;
function saveSet() { clearTimeout(saveTimer); saveTimer = setTimeout(() => setDoc(uref(), S.set).catch(e => toast('저장 실패: ' + e.message)), 400); }
async function saveSetNow() { clearTimeout(saveTimer); await setDoc(uref(), S.set); }

async function loadAll() {
  const snap = await getDoc(uref());
  S.set = Object.assign(structuredClone(DEFAULT_SET), snap.exists() ? snap.data() : {});
  const t = today();
  await Promise.all([loadMonth(monthKey(t)), loadMonth(monthKey(addDays(t, -35))), loadTasks()]);
  await Promise.all(S.set.characters.map(c => loadHist(c.ocid)));
}
async function loadMonth(mk) {
  if (S.loadedMonths.has(mk)) return;
  S.loadedMonths.add(mk);
  const qs = await getDocs(query(collection(fb.db, 'users', S.user.uid, 'clears'), where('month', '==', mk)));
  qs.forEach(d => { S.clears[d.id] = d.data(); });
}
async function loadTasks() {
  const t = today();
  const [d, w] = await Promise.all([getDoc(uref('tasks', 'd-' + t)), getDoc(uref('tasks', 'w-' + weekKey(t)))]);
  S.tasks.d = d.exists() ? d.data() : {}; S.tasks.w = w.exists() ? w.data() : {};
}
async function loadHist(ocid) { const s = await getDoc(uref('hist', ocid)); S.hist[ocid] = s.exists() ? s.data() : { exp: {}, sym: {} }; }
const saveTasks = p => setDoc(uref('tasks', (p === 'd' ? 'd-' + today() : 'w-' + weekKey(today()))), S.tasks[p]);
function pruneHist(h) { const cut = addDays(today(), -60); for (const k of ['exp', 'sym']) for (const d of Object.keys(h[k] || {})) if (d < cut) delete h[k][d]; return h; }
const saveHist = ocid => setDoc(uref('hist', ocid), pruneHist(S.hist[ocid]));

/* ───────── 가격, 보스 ───────── */
function price(bossId, diff) {
  const o = S.set?.priceOverrides?.[bossId + '|' + diff];
  if (o != null && o !== '') return +o;
  return BOSS_BY_ID[bossId]?.diffs.find(d => d.label === diff)?.price ?? null;
}
function cfg(ocid) { // 목록에서 빠진 보스(예: 카이)는 설정에서도 자동으로 정리해요
  const c = (S.set.bossConfig[ocid] ||= { w: [], m: [], d: [] });
  for (const k of ['w', 'm', 'd']) c[k] = (c[k] || []).filter(e => BOSS_BY_ID[e.boss]?.kind === k);
  return c;
}
function bossIcon(b, size = 40) {
  if (b.icon) return `<img class="bicon" src="${b.icon}" alt="" style="width:${size}px;height:${size}px">`;
  return `<span class="bicon" style="width:${size}px;height:${size}px;background:#F5B544">${esc(b.name[0])}</span>`;
}
function traces(bossId, diff, party) {
  const base = GENESIS_TRACES[bossId]?.[diff]; if (!base) return 0;
  return Math.floor(base / Math.max(1, party || 1));
}
const clearsOf = pred => Object.entries(S.clears).filter(([id, c]) => pred(c, id));

/* ───────── 넥슨 API ───────── */
let lastCall = 0;
async function api(path, params = {}) {
  const key = S.set?.apiKey; if (!key) throw new Error('설정에서 넥슨 API 키를 먼저 넣어 주세요');
  const wait = 230 - (Date.now() - lastCall); if (wait > 0) await sleep(wait); lastCall = Date.now();
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '')).toString();
  let res;
  try { res = await fetch(`/api/nexon/${path}${qs ? '?' + qs : ''}`, { headers: { 'x-nxopen-api-key': key } }); }
  catch { throw new Error('중계 서버에 연결하지 못했어요'); }
  let body = null; try { body = await res.json(); } catch { }
  if (!res.ok) {
    const n = body?.error?.name || '';
    const map = { OPENAPI00005: 'API 키가 올바르지 않아요', OPENAPI00007: '하루 사용량을 넘었어요 (내일 다시 시도)', OPENAPI00006: '게임 또는 경로가 맞지 않아요', OPENAPI00004: '요청 값이 올바르지 않아요', OPENAPI00009: '아직 준비되지 않은 데이터예요', OPENAPI00010: '넥슨 API 점검 중이에요', OPENAPI00011: '넥슨 API 점검 중이에요' };
    const err = new Error(map[n] || body?.error?.message || `요청 실패 (${res.status})`); err.code = n; err.status = res.status; throw err;
  }
  return body;
}

// 스케줄러 응답을 구조와 상관없이 항목 단위로 펼쳐요
function parseSched(json) {
  const out = [];
  const truthy = v => v === true || v === 'true' || v === 1 || v === '1' || v === 'Y';
  (function walk(o, ctx) {
    if (Array.isArray(o)) { o.forEach(x => walk(x, ctx)); return; }
    if (!o || typeof o !== 'object') return;
    if ('registration_flag' in o || 'complete_flag' in o || 'quest_state' in o || ('max_count' in o && 'now_count' in o)) {
      const keys = Object.keys(o);
      const nameKey = keys.find(k => /name/i.test(k) && typeof o[k] === 'string');
      const diffKey = keys.find(k => /difficulty/i.test(k) && typeof o[k] === 'string');
      const cycKey = keys.find(k => /cycle|reset|period/i.test(k));
      let done = null;
      if ('complete_flag' in o) done = truthy(o.complete_flag);
      else if ('quest_state' in o) done = String(o.quest_state) === '2';
      else if (+o.max_count > 0) done = +o.now_count >= +o.max_count;
      const cv = String(o[cycKey] ?? '').toLowerCase();
      const cycle = /일|day|daily/.test(cv) ? 'd' : /주|week/.test(cv) ? 'w' : /월|month/.test(cv) ? 'm' : '';
      // 실제 응답 예: { content_name: "스우", difficulty: "hard", cycle: "bossWeekly", complete_flag: "true" }
      const kind = /boss/.test(cv) || /boss/i.test(ctx) ? 'boss' : 'quest_state' in o || /quest/i.test(ctx) ? 'quest' : 'content';
      out.push({ name: nameKey ? o[nameKey] : '(이름 없음)', diff: diffKey ? o[diffKey] : '', cycle, kind, done,
        registered: 'registration_flag' in o ? truthy(o.registration_flag) : true, count: 'max_count' in o ? `${o.now_count}/${o.max_count}` : '' });
    }
    for (const [k, v] of Object.entries(o)) if (v && typeof v === 'object') walk(v, k);
  })(json, '');
  return out;
}
const DIFF_EN = { extreme: '익스트림', chaos: '카오스', hard: '하드', normal: '노멀', easy: '이지' };
function matchBoss(it) {
  let diffText = String(it.diff || '');
  for (const [en, ko] of Object.entries(DIFF_EN)) diffText = diffText.replace(new RegExp(en, 'ig'), ko);
  const text = (it.name + ' ' + diffText).replace(/\s/g, '');
  let best = null, len = 0;
  const pool = BOSSES.filter(b => it.cycle === 'd' ? b.kind === 'd' : b.kind !== 'd');
  for (const b of pool) for (const a of b.alias) { const s = a.replace(/\s/g, ''); if (text.includes(s) && s.length > len) { best = b; len = s.length; } }
  if (!best) return null;
  const dw = DIFF_WORDS.find(([w]) => text.includes(w));
  const diff = dw ? dw[1] : (best.diffs.length === 1 ? best.diffs[0].label : null);
  if (!diff || !best.diffs.some(d => d.label === diff)) return null;
  return { boss: best, diff };
}
const isGuild = name => /수로|플래그/.test(name);

/* ───────── 기록 ───────── */
function clearId(kind, ymd, ocid, bossId) { return `${kind === 'm' ? 'm' + monthKey(ymd) : kind === 'd' ? 'd' + ymd : 'w' + weekKey(ymd)}_${ocid}_${bossId}`; }
async function addClear({ ocid, bossId, diff, ymd, src }) {
  const b = BOSS_BY_ID[bossId]; const id = clearId(b.kind, ymd, ocid, bossId);
  if (S.clears[id]) return false;
  const conf = cfg(ocid)[b.kind].find(x => x.boss === bossId);
  const party = conf?.party || 1;
  const p = price(bossId, diff);
  const gen = S.set.genesis[ocid] ||= {};
  const tr = gen.done ? 0 : traces(bossId, diff, party) * (gen.pass ? 3 : 1);
  const c = { ocid, bossId, diff, party, date: ymd, month: monthKey(ymd), week: weekKey(ymd), kind: b.kind, amount: p == null ? 0 : Math.floor(p / party), traces: tr, src };
  S.clears[id] = c;
  if (tr && gen.base != null && ymd >= (gen.baseDate || '')) { gen.acc = (gen.acc || 0) + tr; saveSet(); }
  await setDoc(uref('clears', id), c);
  return true;
}
async function removeClear(id) {
  const c = S.clears[id]; if (!c) return;
  const gen = S.set.genesis[c.ocid];
  if (c.traces && gen?.base != null && c.date >= (gen.baseDate || '')) { gen.acc = Math.max(0, (gen.acc || 0) - c.traces); saveSet(); }
  delete S.clears[id];
  await deleteDoc(uref('clears', id));
}

/* ───────── 동기화 ───────── */
function setSyncMsg(m) { S.syncMsg = m; const el = $('#sync-state'); if (el) el.textContent = m; }
async function sync(force = false) {
  if (S.syncing || !S.set.apiKey || !S.set.characters.length) return;
  if (!force && Date.now() - (S.set.lastSync || 0) < 10 * 60e3) { setSyncMsg('마지막 동기화 ' + new Date(S.set.lastSync).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })); return; }
  S.syncing = true; const t = today(); const errs = [];
  try {
    for (const [i, ch] of S.set.characters.entries()) {
      setSyncMsg(`동기화 중… ${ch.name} (${i + 1}/${S.set.characters.length})`);
      try { await syncChar(ch, t); } catch (e) { errs.push(`${ch.name}: ${e.message}`); if (e.code === 'OPENAPI00005' || e.code === 'OPENAPI00007') break; }
    }
    S.set.lastSync = Date.now(); await saveSetNow(); await saveTasks('d'); await saveTasks('w');
    setSyncMsg(errs.length ? '일부 실패 · 설정에서 확인' : '방금 동기화됨');
    if (errs.length) toast(errs[0], 5000);
  } finally { S.syncing = false; render(); }
}
async function syncChar(ch, t) {
  const o = ch.ocid; const h = S.hist[o] ||= { exp: {}, sym: {} };
  const last = S.set.synced[o];
  let from = last ? addDays(last, 1) : addDays(t, -14);
  if (from < addDays(t, -14)) from = addDays(t, -14); // 스케줄러는 14일 전까지만 조회돼요
  if (from < SCHED_START) from = SCHED_START;
  const past = []; for (let d = from; d < t; d = addDays(d, 1)) past.push(d);
  // 지난 날짜들: 스케줄러, 기본 정보, 심볼
  for (const d of past) {
    try { const js = await api('scheduler/character-state', { ocid: o, date: d }); await applySched(ch, js, d, false); } catch (e) { if (e.status === 400 && e.code !== 'OPENAPI00005') { } else throw e; }
    if (!h.exp[d]) { try { const b = await api('character/basic', { ocid: o, date: d }); if (b?.character_level) h.exp[d] = { lv: +b.character_level, rate: parseFloat(b.character_exp_rate) || 0 }; } catch (e) { if (e.code === 'OPENAPI00005' || e.code === 'OPENAPI00007') throw e; } }
    if (!h.sym[d]) { try { const s = await api('character/symbol-equipment', { ocid: o, date: d }); h.sym[d] = symRows(s); } catch (e) { if (e.code === 'OPENAPI00005' || e.code === 'OPENAPI00007') throw e; } }
    S.set.synced[o] = d;
  }
  // 오늘
  const js = await api('scheduler/character-state', { ocid: o }); S.raw[o] = js; await applySched(ch, js, t, true);
  const b = await api('character/basic', { ocid: o });
  if (b?.character_level) {
    h.exp[t] = { lv: +b.character_level, rate: parseFloat(b.character_exp_rate) || 0 };
    Object.assign(ch, { level: +b.character_level, job: b.character_class || ch.job, world: b.world_name || ch.world, image: safeUrl(b.character_image) || ch.image });
  }
  try { h.sym[t] = symRows(await api('character/symbol-equipment', { ocid: o })); } catch (e) { if (e.code === 'OPENAPI00005' || e.code === 'OPENAPI00007') throw e; }
  try { // 보스 배율용 스탯
    const st = await api('character/stat', { ocid: o }); const f = {};
    for (const x of st?.final_stat || []) f[String(x.stat_name).replace(/\s/g, '')] = parseFloat(String(x.stat_value).replace(/,/g, '')) || 0;
    ch.stat = { cp: f['전투력'] || 0, ied: f['방어율무시'] || 0, arc: f['아케인포스'] || 0, aut: f['어센틱포스'] || 0, dmg: f['데미지'] || 0, boss: f['보스몬스터데미지'] || 0, cd: f['크리티컬데미지'] || 0, atk: Math.max(f['공격력'] || 0, f['마력'] || 0), at: t };
  } catch (e) { if (e.code === 'OPENAPI00005' || e.code === 'OPENAPI00007') throw e; }
  const gen = S.set.genesis[o] ||= {};
  if (!gen.done && gen.checked !== t) {
    try {
      const it = await api('character/item-equipment', { ocid: o });
      const weapon = (it?.item_equipment || []).find(x => x.item_equipment_slot === '무기');
      if (weapon && /제네시스/.test(weapon.item_name || '')) gen.done = true;
      gen.checked = t;
    } catch (e) { if (e.code === 'OPENAPI00005' || e.code === 'OPENAPI00007') throw e; }
  }
  await saveHist(o);
}
function symRows(s) {
  return (s?.symbol || []).map(x => ({ name: String(x.symbol_name || ''), lv: +x.symbol_level || 0, g: +x.symbol_growth_count || 0, need: +x.symbol_require_growth_count || 0 }));
}
async function applySched(ch, js, d, isToday) {
  const items = parseSched(js).filter(x => x.registered);
  for (const it of items) {
    if (it.kind === 'boss') { const m = matchBoss(it); if (m && it.done) await addClear({ ocid: ch.ocid, bossId: m.boss.id, diff: m.diff, ymd: d, src: 'api' }); continue; }
    if (!isToday) continue;
    const key = it.name.replace(/\s/g, '');
    if (isGuild(it.name)) {
      const g = ((S.tasks.w.guild ||= {})[ch.world || '기타'] ||= {});
      if (!g[key] || it.done) g[key] = { name: it.name, done: !!it.done || !!g[key]?.done, by: it.done ? ch.name : (g[key]?.by || '') };
      continue;
    }
    const p = it.cycle === 'w' ? 'w' : 'd';
    ((S.tasks[p].api ||= {})[ch.ocid] ||= {})[key] = { name: it.name, done: it.done, cycle: it.cycle || '', count: it.count };
  }
}

/* ───────── 화면 공통 ───────── */
function render() {
  if (!S.set) return;
  document.querySelectorAll('.side a').forEach(a => a.classList.toggle('on', a.dataset.v === S.ui.view));
  const v = { income: vIncome, rate: vRate, boss: vBoss, daily: vDaily, growth: vGrowth, chars: vChars, settings: vSettings }[S.ui.view] || vIncome;
  $('#view').innerHTML = v();
}
const head = (title, sub, right = '') => `<div class="head"><div><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div>${right}</div>`;
const syncBtn = () => `<button class="btn" data-act="sync" ${S.syncing ? 'disabled' : ''}>${S.syncing ? '불러오는 중…' : '지금 불러오기'}</button>`;
function noChars() { return `<div class="card empty">아직 추가한 캐릭터가 없어요. <a href="#chars">캐릭터 관리</a>에서 추가해 주세요.${S.set.apiKey ? '' : '<br>먼저 <a href="#settings">설정</a>에서 넥슨 API 키를 넣어야 해요.'}</div>`; }
const charImg = (c, cls = '') => c.image ? `<img class="ava ${cls}" src="${esc(safeUrl(c.image))}" alt="">` : `<span class="ava ${cls}"></span>`;

/* ───────── 보스 수익 ───────── */
function vIncome() {
  const t = today(), wk = weekKey(t), mk = monthKey(t);
  const chars = S.set.characters;
  let maxW = 0; for (const c of chars) for (const e of cfg(c.ocid).w) maxW += Math.floor((price(e.boss, e.diff) || 0) / (e.party || 1));
  const wkClears = clearsOf(c => c.kind === 'w' && c.week === wk);
  const wkDaily = clearsOf(c => c.kind === 'd' && c.week === wk).reduce((s, [, c]) => s + c.amount, 0);
  const earned = wkClears.reduce((s, [, c]) => s + c.amount, 0);
  const pct = maxW ? Math.min(100, earned / maxW * 100) : 0;
  const monthSum = clearsOf(c => c.month === mk).reduce((s, [, c]) => s + c.amount, 0);
  const prevMk = monthKey(addDays(mk + '-01', -1)); const dayN = +t.slice(8, 10);
  const prevSame = clearsOf(c => c.month === prevMk && +c.date.slice(8, 10) <= dayN).reduce((s, [, c]) => s + c.amount, 0);
  const cmp = prevSame ? `${prevMk.slice(5).replace(/^0/, '')}월 같은 기간 대비 ${monthSum >= prevSame ? '+' : ''}${((monthSum / prevSame - 1) * 100).toFixed(1)}%` : '지난달 기록 없음';
  const nextReset = addDays(wk, 7);
  const cards = chars.map(c => {
    const conf = cfg(c.ocid); const done = wkClears.filter(([, x]) => x.ocid === c.ocid);
    const amt = done.reduce((s, [, x]) => s + x.amount, 0);
    const m = conf.m[0]; const mDone = m && S.clears[clearId('m', t, c.ocid, m.boss)];
    return `<div class="card row" style="gap:16px">${charImg(c)}<div style="flex:1;min-width:0">
      <div class="between"><b>${esc(c.name)}</b><span class="muted small">${esc(c.job || '')} · Lv.${esc(c.level || '?')} · ${esc(c.world || '')}</span></div>
      <div class="between small" style="margin-top:8px"><span>주간 <b class="num" style="color:var(--gold)">${done.length}</b> / ${conf.w.length} 처치</span><b class="num">${eok(amt)}</b></div>
      <div class="bar thin" style="margin-top:6px"><i style="width:${conf.w.length ? done.length / conf.w.length * 100 : 0}%"></i></div>
      <div class="muted small" style="margin-top:6px">${m ? `월간 ${esc(BOSS_BY_ID[m.boss].name)} ${mDone ? '1' : '0'} / 1` : '월간 없음'}${conf.d.length ? ` · 오늘 일일 ${conf.d.filter(e => S.clears[clearId('d', t, c.ocid, e.boss)]).length} / ${conf.d.length}` : ''}</div></div></div>`;
  }).join('');
  return head('보스 수익', `전체 월드 통합 · 이번 주 ${md(wk)}(목) – ${md(addDays(wk, 6))}(수) · ${esc(S.syncMsg)}`, syncBtn()) + (chars.length ? `
  <div class="grid2">
    <div class="card"><div class="between"><span class="muted">이번 주 결정석 진행도</span><span class="num big-num" style="color:var(--gold)">${pct.toFixed(1)}%</span></div>
      <div class="num" style="font-size:24px;font-weight:700">${eok(earned)} <span class="muted" style="font-size:16px;font-weight:500">/ ${eok(maxW)}</span></div>
      <div class="bar" style="margin-top:14px;height:12px"><i style="width:${pct}%"></i></div>
      <div class="between small muted" style="margin-top:12px"><span>남은 예상 수익 <b class="num" style="color:var(--ink)">${eok(Math.max(0, maxW - earned))}</b> · 이번 주 일일 보스 <b class="num" style="color:var(--ink)">${eok(wkDaily)}</b></span><span>리셋까지 <b style="color:var(--ink)">${untilKST(nextReset)}</b> · ${md(nextReset)}(목) 00:00</span></div></div>
    <div class="card"><div class="muted">${+mk.slice(5)}월 총수익 <span class="small">(1일 – 말일)</span></div><div class="num big-num" style="margin-top:6px">${eok(monthSum)}</div><div class="small" style="color:var(--teal);margin-top:8px">${cmp}</div></div>
  </div>
  <section class="stack"><h2 style="margin:0;font-size:17px">캐릭터별 이번 주 보스</h2><div class="grid3">${cards}</div></section>
  ${calendar()}` : noChars());
}
function calendar() {
  const mk = S.ui.cal; const first = mk + '-01'; const start = addDays(first, -dow(first)); const t = today();
  if (!S.loadedMonths.has(mk)) { loadMonth(mk).then(render); }
  const byDay = {}; for (const [, c] of clearsOf(c => c.month === mk)) byDay[c.date] = (byDay[c.date] || 0) + c.amount;
  let cells = '';
  for (let i = 0; i < 42; i++) {
    const d = addDays(start, i); const inM = d.startsWith(mk); const col = i % 7;
    const cls = ['day', inM ? '' : 'out', d === t ? 'today' : '', col === 0 ? 'sun' : '', col === 6 ? 'sat' : '', S.ui.day === d ? 'sel' : ''].join(' ');
    cells += `<div class="${cls}" ${inM ? `data-act="day" data-d="${d}"` : ''}><span class="n">${+d.slice(8)}</span>${inM && byDay[d] ? `<span class="amt"><img src="img/meso.png" alt="메소">${eok(byDay[d])}</span>` : ''}</div>`;
  }
  let detail = '';
  if (S.ui.day && S.ui.day.startsWith(mk)) {
    const list = clearsOf(c => c.date === S.ui.day);
    detail = `<div class="stack" style="margin-top:16px"><b>${md(S.ui.day)} 기록</b>${list.length ? `<table class="tbl"><tr><th>캐릭터</th><th>보스</th><th>파티</th><th class="r">금액</th><th></th></tr>${list.map(([id, c]) => {
      const ch = S.set.characters.find(x => x.ocid === c.ocid);
      return `<tr><td>${esc(ch?.name || '삭제된 캐릭터')}</td><td>${esc(c.diff)} ${esc(BOSS_BY_ID[c.bossId]?.name)}</td><td>${c.party}인</td><td class="r num">${eok(c.amount)}</td><td class="r"><button class="btn sm danger" data-act="delclear" data-id="${esc(id)}">삭제</button></td></tr>`;
    }).join('')}</table>` : '<span class="muted">이 날은 기록이 없어요</span>'}</div>`;
  }
  return `<section class="card"><div class="between" style="margin-bottom:16px"><h2 style="font-size:20px">${mk.slice(0, 4)}년 ${+mk.slice(5)}월</h2>
    <div class="row"><button class="btn sm" data-act="calm" data-n="-1" aria-label="이전 달">▲</button><button class="btn sm" data-act="calm" data-n="1" aria-label="다음 달">▼</button><button class="btn sm" data-act="calm" data-n="0">오늘</button></div></div>
    <div class="cal-h"><div>일</div><div>월</div><div>화</div><div>수</div><div>목</div><div>금</div><div>토</div></div><div class="cal">${cells}</div>${detail}</section>`;
}

/* ───────── 보스 배율 ───────── */
// 도핑 설정 (캐릭터마다): { id: { on, lv } } · 기본은 전부 꺼짐(노도핑)
function dopSet(ocid) {
  const d = (S.set.doping2 ||= {})[ocid] || {};
  return Object.fromEntries(DOPING.map(x => [x.id, { on: !!d[x.id]?.on, lv: d[x.id]?.lv ?? x.lv ?? 0 }]));
}
// 도핑 효과: 노도핑 대비 화력 배수 + 도핑 후 방무
function dopEffect(st, ds) {
  const add = { dmg: 0, boss: 0, cd: 0, atk: 0, atkP: 0 }; let ied = st.ied || 0;
  for (const x of DOPING) { const v = ds?.[x.id]; if (!v?.on) continue; const m = x.lv ? v.lv : 1;
    for (const [k, n] of Object.entries(x.fx)) { if (k === 'ied') ied = 100 - (100 - ied) * (1 - n * m / 100); else add[k] += n * m; } }
  const base = 100 + (st.dmg || 0) + (st.boss || 0);
  let mul = (base + add.dmg + add.boss) / base * (135 + (st.cd || 0) + add.cd) / (135 + (st.cd || 0));
  const P = ATK_PCT_GUESS / 100;
  if (add.atk || add.atkP) { const A = st.atk || 0; const flat = A > 0 ? A / (1 + P) : 0;
    mul *= A > 0 ? (flat + add.atk) * (1 + P + add.atkP / 100) / A : (1 + P + add.atkP / 100) / (1 + P); }
  return { mul, ied };
}
const defF = (pdr, ied) => Math.max(0, 1 - pdr / 100 * (1 - ied / 100));
// 보스별 내 화력 비율 (노도핑 · 방어율 300% 보스 = 1 기준)
function rateEff(ch, key, ds) {
  const sp = BOSS_SPEC[key]; const st = ch.stat; if (!sp || !st) return null;
  const [blv, pdr, ft, req] = sp;
  const dp = dopEffect(st, ds === undefined ? dopSet(ch.ocid) : ds);
  const base300 = defF(300, st.ied || 0);
  const def = base300 > 0 ? defF(pdr, dp.ied) / base300 : 0;
  const lvF = levelFactor(ch.level || 0, blv);
  const fF = forceFactor(ft, ft === 'a' ? st.arc : st.aut, req);
  return { def, lvF, fF, dop: dp.mul, eff: def * lvF * fF * dp.mul };
}
// 내 환산 (노도핑): 직접 넣은 값 → 없으면 전투력으로 짐작
function rateHw(ch) {
  const v = S.set.rateHw?.[ch.ocid]; if (v > 0) return { hw: v, est: false };
  const known = S.set.characters.filter(c => S.set.rateHw?.[c.ocid] > 0 && c.stat?.cp > 0).map(c => S.set.rateHw[c.ocid] / c.stat.cp).sort((a, z) => a - z);
  const r = known.length ? known[Math.floor(known.length / 2)] : RATE_HW_PER_CP;
  return { hw: (ch.stat?.cp || 0) * r, est: true, fromOthers: known.length > 0 };
}
function vRate() {
  const chars = S.set.characters; if (!chars.length) return head('보스 배율') + noChars();
  if (!chars.find(c => c.ocid === S.ui.rateChar)) S.ui.rateChar = chars[0].ocid;
  const ch = chars.find(c => c.ocid === S.ui.rateChar); const conf = cfg(ch.ocid); const st = ch.stat;
  const near = S.ui.rateNear;
  const chips = chars.map(c => `<button class="chip-char ${c.ocid === ch.ocid ? 'on' : ''}" data-act="rchar" data-o="${esc(c.ocid)}">${charImg(c, 's')}<span><b>${esc(c.name)}</b><br><span class="muted small">${esc(c.job || '')} · Lv.${esc(c.level || '?')}</span></span></button>`).join('');
  const seg = `<div class="seg"><button class="${near ? 'on' : ''}" data-act="rnear" data-v="1">내 스펙 근처만</button><button class="${near ? '' : 'on'}" data-act="rnear" data-v="0">전체</button></div>`;
  if (!st) return head('보스 배율', '주간 · 월간 보스 집계 (일일 제외)', seg) + `<div class="row" style="flex-wrap:wrap">${chips}</div><div class="card empty">아직 이 캐릭터의 스탯을 불러오지 않았어요. 위의 <b>지금 불러오기</b>를 누르거나 잠시 뒤 다시 열어 주세요.<br>${syncBtn()}</div>`;
  const H = rateHw(ch); const ds = dopSet(ch.ocid); const dpx = dopEffect(st, ds);
  const mine = new Set([...conf.w, ...conf.m].map(e => e.boss + '|' + e.diff));
  const rows = [];
  for (const b of BOSSES) { if (b.kind === 'd') continue;
    for (const d of b.diffs) { const key = b.id + '|' + d.label; const sp = BOSS_SPEC[key]; if (!sp) continue;
      const isMine = mine.has(key); const r = rateEff(ch, key); const need = RATE_NEED[key];
      const pct = r && need && H.hw > 0 ? H.hw * r.eff / need * 100 : null;
      if (pct == null && !isMine) continue;
      if (near && !isMine && (pct < RATE_NEAR[0] || pct > RATE_NEAR[1])) continue;
      rows.push({ b, d, sp, r, pct, need, isMine }); } }
  rows.sort((a, z) => (z.pct ?? -1) - (a.pct ?? -1));
  const fmt = v => { const p = Math.round(v * 100); return p === 100 ? '없음' : '−' + Math.abs(p - 100) + '%'; };
  const tierOf = p => RATE_TIERS.find(t => p >= t.min) || RATE_TIERS[RATE_TIERS.length - 1];
  const groups = RATE_TIERS.map(t => ({ t, list: rows.filter(x => x.pct != null && tierOf(x.pct) === t) })).filter(g => g.list.length);
  const unknown = rows.filter(x => x.pct == null);
  const rowHtml = (x, color) => `<div style="display:grid;grid-template-columns:2.4fr 1fr 1fr 1fr 1fr 2fr;gap:10px;align-items:center;padding:6px 8px;border-radius:10px;background:var(--panel2)">
    <div class="row" style="min-width:0">${bossIcon(x.b, 40)}<div><div>${esc(x.d.label)} ${esc(x.b.name)}${x.b.kind === 'm' ? ' <span class="muted tiny">월간</span>' : ''}${x.isMine ? ' <span style="font-size:11px;font-weight:600;color:var(--bg);background:var(--gold);border-radius:99px;padding:1px 8px">잡는 보스</span>' : ''}</div>
    <div class="muted small">Lv.${x.sp[0]} · 방어율 ${x.sp[1]}%${x.sp[2] ? ` · ${x.sp[2] === 'a' ? '아케인' : '어센틱'} ${x.sp[3]}` : ''}</div></div></div>
    <div class="num">${x.need ? x.need.toLocaleString() : '—'}</div>
    <div class="num">${x.r ? (x.r.def * 100).toFixed(1) + '%' : '—'}</div>
    <div class="num" style="color:${x.r && x.r.lvF >= 1 ? 'var(--sub)' : 'var(--red)'}">${x.r ? fmt(x.r.lvF) : '—'}</div>
    <div class="num" style="color:${x.r && x.r.fF >= 1 ? 'var(--sub)' : 'var(--red)'}">${x.r ? fmt(x.r.fF) : '—'}</div>
    <div class="row">${x.pct == null ? '<span class="muted small">계산할 정보가 없어요</span>' : `<div class="bar thin" style="flex:1;height:8px"><i style="width:${Math.min(100, x.pct / 3)}%;background:${color}"></i></div><b class="num" style="font-size:18px;width:72px;text-align:right;color:${color}">${x.pct >= 1000 ? '999%+' : x.pct < 10 ? x.pct.toFixed(1) + '%' : Math.round(x.pct) + '%'}</b>`}</div></div>`;
  const head6 = `<div style="display:grid;grid-template-columns:2.4fr 1fr 1fr 1fr 1fr 2fr;gap:10px;font-size:12px;color:var(--mute);padding:4px 8px 6px;border-bottom:1px solid var(--line)"><div>보스</div><div>필요 환산</div><div>방어율 (300% 대비)</div><div>레벨 부족</div><div>포스 부족</div><div>보스 배율</div></div>`;
  const groupHtml = groups.map(g => `<section class="card stack" style="gap:8px"><div class="row" style="align-items:baseline"><h2 style="color:${g.t.color}">${g.t.name}</h2><span class="muted small">${g.list.length}개 · ${g.t.desc}</span></div>${head6}${g.list.map(x => rowHtml(x, g.t.color)).join('')}</section>`).join('')
    + (unknown.length ? `<section class="card stack" style="gap:8px"><h2 class="muted">계산 못 한 잡는 보스</h2>${unknown.map(x => rowHtml(x, 'var(--sub)')).join('')}</section>` : '');
  const calOpts = Object.keys(RATE_NEED).filter(key => BOSS_BY_ID[key.split('|')[0]]).map(key => { const [id, df] = key.split('|'); return `<option value="${esc(key)}">${esc(df)} ${esc(BOSS_BY_ID[id].name)}</option>`; }).join('');
  const stats = [['전투력', eok(st.cp)], ['레벨', ch.level || '?'], ['방어율 무시', (st.ied || 0).toFixed(2) + '%'], ['데미지 + 보공', ((st.dmg || 0) + (st.boss || 0)).toFixed(0) + '%'], ['크리티컬 데미지', (st.cd || 0).toFixed(2) + '%'], ['아케인 포스', (st.arc || 0).toLocaleString()], ['어센틱 포스', (st.aut || 0).toLocaleString()]];
  const dopOn = DOPING.filter(x => ds[x.id].on).length;
  const dopCard = `<section class="card stack" style="gap:10px"><div class="between"><h2>도핑 <span class="muted small" style="font-weight:400">${dopOn ? dopOn + '개 켬' : '노도핑 기준'}</span></h2><span class="muted small">켠 도핑만큼 배율이 올라가요 · 화력 <b class="num" style="color:${dopOn ? 'var(--teal-t)' : 'var(--sub)'}">×${dpx.mul.toFixed(3)}</b>${dpx.ied !== (st.ied || 0) ? ` · 방무 ${dpx.ied.toFixed(2)}%` : ''}</span></div>
    <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px">${DOPING.map(x => { const v = ds[x.id]; return `<div style="display:flex;gap:8px;align-items:center;background:var(--panel2);border-radius:12px;padding:10px 12px;${v.on ? 'box-shadow:inset 0 0 0 1.5px var(--teal)' : 'opacity:.55'}"><label style="display:flex;gap:10px;align-items:center;cursor:pointer;flex:1;min-width:0">
      <input type="checkbox" data-act="dopon" data-id="${x.id}" ${v.on ? 'checked' : ''} style="display:none"><img src="img/dop/${x.icon}.png" alt="" width="40" height="40" style="border-radius:8px;flex:none">
      <span style="min-width:0;flex:1"><b style="display:block">${esc(x.name)}</b><span class="muted tiny">${x.lv ? `${esc(x.desc.split(' ')[0])} +${x.fx[Object.keys(x.fx)[0]] * v.lv}%` : esc(x.desc)}</span></span></label>
      ${x.lv ? `<select class="inp num" data-act="doplv" data-id="${x.id}" style="width:62px;padding:3px 4px" title="스킬 레벨">${Array.from({ length: 15 }, (_, i) => 15 - i).map(n => `<option value="${n}" ${n === v.lv ? 'selected' : ''}>Lv.${n}</option>`).join('')}</select>` : ''}</div>`; }).join('')}</div>
    <p class="muted tiny" style="margin:0">세이람의 크확 +20%, VIP 올스탯 +15는 계산에서 빼요 (크확은 보통 이미 100%, 올스탯 15는 영향이 아주 작아요). 공마 도핑은 공/마 %를 ${ATK_PCT_GUESS}%로 가정해 계산해요.</p></section>`;
  const hwCard = `<div class="row" style="flex-wrap:wrap;background:var(--panel2);border-radius:12px;padding:10px 12px;gap:10px">
      <span class="small">${H.est ? `<b style="color:var(--gold)">추정</b> · 환산 약 <b class="num">${Math.round(H.hw).toLocaleString()}</b> (${H.fromOthers ? '환산을 넣은 다른 캐릭터의 전투력 비율로' : '전투력으로'} 짐작). 환산주스탯에서 <b>도핑을 전부 끈</b> 환산을 넣으면 정확해져요` : `<b style="color:var(--teal-t)">환산주스탯 기준</b> · 노도핑 환산 <b class="num">${Math.round(H.hw).toLocaleString()}</b>`}</span>
      <span style="margin-left:auto" class="row"><input class="inp num" id="hw-in" type="number" min="1" placeholder="노도핑 환산" style="width:120px" value="${H.est ? '' : Math.round(H.hw)}"><button class="btn primary" data-act="rhw">환산 저장</button>${H.est ? '' : '<button class="btn" data-act="rhwclear">지우기</button>'}</span>
      <span class="row muted small" style="width:100%;justify-content:flex-end;gap:6px">환산을 모르면 노도핑 보스 배율 하나로 맞추기 <select class="inp" id="cal-boss">${calOpts}</select><input class="inp num" id="cal-pct" type="number" min="0.01" step="0.01" placeholder="노도핑 배율 %" style="width:120px"><button class="btn" data-act="rcal">맞추기</button></span></div>`;
  const tierLegend = RATE_TIERS.map((t, i) => `<span><b style="color:${t.color}">${t.name}</b> ${i === 0 ? t.min + '% 이상' : t.min < 0 ? RATE_TIERS[i - 1].min + '% 미만' : t.min + '~' + RATE_TIERS[i - 1].min + '%'}</span>`).join('');
  return head('보스 배율', '주간 · 월간 보스 (일일 제외) · 환산주스탯 노도핑 기준 + 고른 도핑', `<div class="row">${seg}${syncBtn()}</div>`) + `
  <div class="row" style="flex-wrap:wrap">${chips}</div>
  <section class="card stack"><div class="between"><h2>${esc(ch.name)}의 스펙</h2><span class="muted small">넥슨 API 기준 · ${esc(st.at || '')}</span></div>
    <div style="display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:12px">${stats.map(s => `<div style="background:var(--panel2);border-radius:12px;padding:12px 14px"><div class="muted small">${s[0]}</div><div class="num" style="font-size:22px;font-weight:700;margin-top:4px">${esc(s[1])}</div></div>`).join('')}</div>
    ${hwCard}</section>
  ${dopCard}
  <div class="row muted small" style="flex-wrap:wrap;gap:16px"><span style="color:var(--ink)">${near ? `근처: 배율 ${RATE_NEAR[0]}~${RATE_NEAR[1]}% + 잡는 보스` : '전체 주간 · 월간 보스'}</span>${tierLegend}<span style="margin-left:auto">잡는 보스는 배율과 상관없이 항상 표시</span></div>
  ${groupHtml || '<div class="card empty">조건에 맞는 보스가 없어요</div>'}
  <p class="muted tiny" style="margin:0">보스 배율 = 내 노도핑 환산 × 방어율 차이 × 레벨·포스 부족 × 도핑 ÷ 보스 필요 환산. 필요 환산은 환산주스탯 노도핑 보스컷에서 가져왔어요(일부 보스는 체력 비율로 추정). 레벨·포스 부족 보정은 추정이라 환산주스탯과 다를 수 있어요.</p>`;
}

/* ───────── 보스 체크 ───────── */
function vBoss() {
  const chars = S.set.characters; if (!chars.length) return head('보스 체크') + noChars();
  if (!chars.find(c => c.ocid === S.ui.bossChar)) S.ui.bossChar = chars[0].ocid;
  const ch = chars.find(c => c.ocid === S.ui.bossChar); const conf = cfg(ch.ocid); const t = today(); const wk = weekKey(t);
  const chips = chars.map(c => `<button class="chip-char ${c.ocid === ch.ocid ? 'on' : ''}" data-act="bchar" data-o="${esc(c.ocid)}">${charImg(c, 's')}<span><b>${esc(c.name)}</b><br><span class="muted small">${esc(c.job || '')} · Lv.${esc(c.level || '?')}</span></span></button>`).join('');
  let wSum = 0, mSum = 0, dSum = 0;
  const rowsOf = kind => conf[kind].map(e => {
    const b = BOSS_BY_ID[e.boss]; const p = price(e.boss, e.diff); const each = p == null ? null : Math.floor(p / (e.party || 1));
    if (kind === 'w') wSum += each || 0; else if (kind === 'm') mSum += each || 0; else dSum += each || 0;
    const id = clearId(kind, t, ch.ocid, e.boss); const done = !!S.clears[id];
    return `<div class="picked">${bossIcon(b, 36)}<div style="flex:1;min-width:0"><div>${esc(b.name)} <span class="muted tiny">${kind === 'w' ? '주간' : kind === 'm' ? '월간' : '일일'}</span></div><div class="muted small">${esc(e.diff)} · ${e.party > 1 ? e.party + '인 파티' : '솔로'}</div></div>
      <b class="num">${each == null ? '가격 미확인' : eok(each)}</b>
      <button class="pill ${done ? 'on' : ''}" data-act="toggleclear" data-k="${kind}" data-b="${e.boss}" data-diff="${esc(e.diff)}">${done ? '완료' : '미완료'}</button>
      <button class="btn sm ghost" data-act="rmboss" data-k="${kind}" data-b="${e.boss}" aria-label="${esc(b.name)} 빼기">✕</button></div>`;
  }).join('');
  const wRows = rowsOf('w'), mRows = rowsOf('m'), dRows = rowsOf('d');
  const worldCount = clearsOf(c => c.kind === 'w' && c.week === wk && (chars.find(x => x.ocid === c.ocid)?.world === ch.world)).length;
  const tab = S.ui.bossTab; const list = BOSSES.filter(b => b.kind === tab);
  const tiles = list.map(b => {
    const cur = conf[b.kind].find(x => x.boss === b.id);
    return `<button class="tile ${cur ? 'sel' : ''} ${S.ui.open === b.id ? 'open' : ''}" data-act="openboss" data-b="${b.id}">${bossIcon(b)}<span style="min-width:0"><span style="display:block;font-weight:500">${esc(b.name)}</span><span class="tiny" style="color:${cur ? 'var(--gold)' : 'var(--mute)'}">${cur ? esc(cur.diff) + ' · ' + (cur.party > 1 ? cur.party + '인' : '솔로') : b.diffs.map(d => d.label).join(' / ')}</span></span></button>`;
  }).join('');
  let pop = '';
  const ob = S.ui.open && BOSS_BY_ID[S.ui.open];
  if (ob && ob.kind === tab) {
    const exist = conf[ob.kind].find(x => x.boss === ob.id);
    const limit = ob.kind === 'w' ? (+S.set.charLimit || 999) : ob.kind === 'm' ? 1 : 999;
    const full = !exist && conf[ob.kind].length >= limit;
    const d = ob.diffs[Math.min(S.ui.diff, ob.diffs.length - 1)]; const p = d.price ?? price(ob.id, d.label);
    const pp = price(ob.id, d.label);
    pop = `<div class="pop"><div class="between"><b style="font-size:16px">${esc(ob.name)}</b><button class="btn sm ghost" data-act="closeboss" aria-label="닫기">✕</button></div>
      <div class="row"><span class="muted small" style="width:60px">난이도</span>${ob.diffs.map((x, i) => `<button class="pill gold ${i === S.ui.diff ? 'on' : ''}" data-act="pdiff" data-i="${i}">${esc(x.label)}</button>`).join('')}</div>
      <div class="row"><span class="muted small" style="width:60px">파티 인원</span>${[1, 2, 3, 4, 5, 6].map(n => `<button class="pill gold ${n === S.ui.party ? 'on' : ''}" style="min-width:40px" data-act="pparty" data-n="${n}">${n}</button>`).join('')}</div>
      <div class="between" style="background:var(--panel2);border-radius:10px;padding:12px 14px"><span class="muted small">결정석 ${eok(pp)} ÷ ${S.ui.party}명 = 1인당</span><b class="num" style="font-size:22px;color:var(--gold)">${pp == null ? '가격 미확인' : eok(Math.floor(pp / S.ui.party))}</b></div>
      ${traces(ob.id, d.label, S.ui.party) ? `<span class="muted small">제네시스 흔적 ${traces(ob.id, d.label, S.ui.party)}개</span>` : ''}
      <div class="between"><span class="small" style="color:var(--sun)">${full ? (ob.kind === 'w' ? `주간 보스는 ${limit}마리까지 고를 수 있어요 (설정에서 변경)` : '월간 보스는 1마리까지예요') : ''}</span>
      <button class="btn primary" data-act="saveboss" ${full ? 'disabled' : ''}>${exist ? '변경' : '추가'}</button></div></div>`;
  }
  return head('보스 체크', `캐릭터마다 잡는 보스를 정해요 · 결정석 가격 ${PRICE_BASIS}`, syncBtn()) + `
  <div class="row" style="flex-wrap:wrap">${chips}<a href="#chars" class="small" style="margin-left:8px">캐릭터 관리 →</a></div>
  <div style="display:grid;grid-template-columns:5fr 7fr;gap:16px;align-items:start">
    <section class="card stack"><div class="between"><h2>${esc(ch.name)}의 잡는 보스</h2><span class="muted small">일일 <b class="num" style="color:var(--ink)">${conf.d.length}</b> · 주간 <b class="num" style="color:var(--gold)">${conf.w.length}</b> / ${S.set.charLimit || '∞'} · 월간 <b class="num" style="color:var(--ink)">${conf.m.length}</b> / 1</span></div>
      ${dRows + wRows + mRows ? `${dRows ? `<div class="muted small">일일 · 오늘 기준</div>${dRows}` : ''}${wRows ? `<div class="muted small" style="margin-top:6px">주간</div>${wRows}` : ''}${mRows ? `<div class="muted small" style="margin-top:6px">월간</div>${mRows}` : ''}` : '<div class="empty">오른쪽에서 보스를 골라 주세요</div>'}
      <div style="border-top:1px solid var(--line);padding-top:12px" class="stack small">
        <div class="between"><span class="muted">일일 보스 하루 최대 수익</span><b class="num">${eok(dSum)}</b></div>
        <div class="between"><span class="muted">주간 최대 수익</span><b class="num" style="color:var(--gold);font-size:18px">${eok(wSum)}</b></div>
        <div class="between"><span class="muted">월간 최대 수익</span><b class="num">${eok(mSum)}</b></div>
        <div class="between"><span class="muted">이번 주 ${esc(ch.world || '')} 월드 결정석 판매</span><span class="num">${worldCount} / 90</span></div></div>
      <p class="muted tiny" style="margin:0">완료 버튼은 스케줄러로 자동 체크되고, 직접 눌러도 돼요. 직접 누르면 오늘 날짜로 기록돼요.</p></section>
    <section class="card stack"><div class="between"><h2>보스 선택</h2><div class="seg"><button class="${tab === 'd' ? 'on' : ''}" data-act="btab" data-t="d">일일</button><button class="${tab === 'w' ? 'on' : ''}" data-act="btab" data-t="w">주간</button><button class="${tab === 'm' ? 'on' : ''}" data-act="btab" data-t="m">월간</button></div></div>
      ${pop}<div class="tiles">${tiles}</div></section>
  </div>`;
}

/* ───────── 일일 주간 ───────── */
function vDaily() {
  const chars = S.set.characters; if (!chars.length) return head('일일 주간') + noChars();
  const worlds = [...new Set(chars.map(c => c.world || '기타'))];
  if (!worlds.includes(S.ui.world)) S.ui.world = worlds[0];
  const W = S.ui.world; const cs = chars.filter(c => (c.world || '기타') === W);
  const td = S.tasks.d, tw = S.tasks.w;
  const state = (p, ocid, key) => { const tk = S.tasks[p]; const m = tk.man?.[ocid]?.[key]; if (m != null) return m; return !!tk.api?.[ocid]?.[key]?.done; };
  const stat = (wcs) => { let d = 0, dt = 0, w = 0, wt = 0; for (const c of wcs) for (const p of ['d', 'w']) { const keys = itemKeys(p, c.ocid); for (const k of keys) { if (p === 'd') { dt++; if (state(p, c.ocid, k)) d++; } else { wt++; if (state(p, c.ocid, k)) w++; } } } return { d, dt, w, wt }; };
  function itemKeys(p, ocid) { const s = new Set(Object.keys(S.tasks[p].api?.[ocid] || {})); for (const ct of S.set.customTasks) if ((ct.cycle === 'w') === (p === 'w')) s.add('c_' + ct.id); return [...s]; }
  const nameOf = (p, key) => { if (key.startsWith('c_')) return S.set.customTasks.find(x => 'c_' + x.id === key)?.name || key; for (const o of Object.values(S.tasks[p].api || {})) if (o[key]) return o[key].name; return key; };
  const btns = worlds.map(w => { const st = stat(chars.filter(c => (c.world || '기타') === w)); return `<button class="chip-char ${w === W ? 'on' : ''}" style="min-width:180px;display:block;padding:12px 18px" data-act="world" data-w="${esc(w)}"><b style="display:block">${esc(w)}</b><span class="muted small">캐릭터 ${chars.filter(c => (c.world || '기타') === w).length}명 · 일일 ${st.d}/${st.dt} · 주간 ${st.w}/${st.wt}</span></button>`; }).join('');
  const st = stat(cs);
  const guild = tw.guild?.[W] || {}; const gm = tw.gman?.[W] || {};
  const gKeys = Object.keys(guild);
  if (!gKeys.some(k => k.includes('수로'))) gKeys.push('길드지하수로');
  if (!gKeys.some(k => k.includes('플래그'))) gKeys.push('플래그레이스');
  const gName = k => guild[k]?.name || (k === '길드지하수로' ? '길드 지하 수로' : k === '플래그레이스' ? '플래그 레이스' : k);
  let gDone = 0;
  const gRows = gKeys.map(k => { const on = gm[k] ?? !!guild[k]?.done; if (on) gDone++; return `<div class="between" style="background:var(--panel2);border-radius:10px;padding:10px 12px"><div><div>${esc(gName(k))}</div><div class="muted small">${on ? (guild[k]?.by ? esc(guild[k].by) + '이(가) 완료' : '완료') : '아직 안 함'}</div></div><button class="pill ${on ? 'on' : ''}" data-act="gtoggle" data-k="${esc(k)}">${on ? '완료' : '미완료'}</button></div>`; }).join('');
  const table = p => {
    const keys = [...new Set(cs.flatMap(c => itemKeys(p, c.ocid)))];
    if (!keys.length) return `<tr><td colspan="${cs.length + 1}" class="muted">${p === 'd' ? '오늘' : '이번 주'} 스케줄러 항목이 아직 없어요. 지금 불러오기를 누르거나 아래에서 직접 추가해 주세요.</td></tr>`;
    return keys.map(k => `<tr><td>${esc(nameOf(p, k))} <span class="muted tiny">${k.startsWith('c_') ? '직접 추가' : ''}</span></td>${cs.map(c => {
      const has = itemKeys(p, c.ocid).includes(k); if (!has) return '<td class="c muted">—</td>';
      const on = state(p, c.ocid, k); const cnt = S.tasks[p].api?.[c.ocid]?.[k]?.count;
      return `<td class="c"><button class="pill ${on ? 'on' : ''}" data-act="ttoggle" data-p="${p}" data-o="${esc(c.ocid)}" data-k="${esc(k)}">${on ? '완료' : '미완료'}${cnt && !on ? ' ' + esc(cnt) : ''}</button></td>`;
    }).join('')}</tr>`).join('');
  };
  const symRowsHtml = cs.map(c => {
    const h = S.hist[c.ocid]; const dates = Object.keys(h?.sym || {}).sort(); if (!dates.length) return '';
    const cur = h.sym[dates[dates.length - 1]];
    return cur.map(s => {
      const series = dates.map(d => (h.sym[d] || []).find(x => x.name === s.name)).filter(Boolean);
      const gains = []; for (let i = 1; i < series.length; i++) { const a = series[i - 1], b = series[i]; let g = b.g - a.g; if (b.lv > a.lv) { const info = symbolInfo(s.name); let add = 0; for (let l = a.lv; l < b.lv; l++) add += info.need ? info.need(l) : (a.need || 0); g = add - a.g + b.g; } gains.push(Math.max(0, g)); }
      const last7 = gains.slice(-7); const avg = last7.length ? last7.reduce((x, y) => x + y, 0) / last7.length : 0;
      const prevD = dates.length > 1 ? (h.sym[dates[dates.length - 2]] || []).find(x => x.name === s.name) : null;
      const todayG = gains.length && dates[dates.length - 1] === today() ? gains[gains.length - 1] : null;
      const info = symbolInfo(s.name); const isMax = (info.max && s.lv >= info.max) || (!s.need && s.lv > 1);
      let next = '—', max = '—';
      if (isMax) { next = 'MAX'; max = 'MAX'; }
      else if (avg > 0) {
        next = md(addDays(today(), Math.ceil((s.need - s.g) / avg)));
        if (info.need && info.max) { let rem = s.need - s.g; for (let l = s.lv + 1; l < info.max; l++) rem += info.need(l); max = md(addDays(today(), Math.ceil(rem / avg))); }
      }
      const pct = s.need ? Math.min(100, s.g / s.need * 100) : 100;
      return `<tr><td><b>${esc(c.name)}</b></td><td>${esc(s.name.replace(/\s*심볼\s*:\s*/, ' · '))}</td><td class="num">Lv.${s.lv}</td><td><span class="num">${isMax ? 'MAX' : `${s.g} / ${s.need}`}</span><div class="bar thin teal" style="margin-top:4px"><i style="width:${pct}%"></i></div></td>
        <td class="num" style="color:${todayG ? 'var(--teal)' : 'var(--gold)'}">${isMax ? '—' : todayG ? '+' + todayG : '아직 안 함'}</td><td>${next}</td><td>${max}</td></tr>`;
    }).join('');
  }).join('');
  const nextDay = addDays(today(), 1);
  return head('일일 주간', '메이플 스케줄러에 등록한 항목을 자동으로 체크해요 · 직접 눌러도 돼요', `<div class="row"><span class="muted small">일일 초기화 <b style="color:var(--ink)">${untilKST(nextDay)}</b> · 주간 <b style="color:var(--ink)">${untilKST(addDays(weekKey(today()), 7))}</b></span>${syncBtn()}</div>`) + `
  <div class="row" style="flex-wrap:wrap">${btns}</div>
  <div class="grid3"><div class="card"><div class="muted small">오늘 일일</div><div class="num big-num" style="color:var(--teal)">${st.d} / ${st.dt}</div></div><div class="card"><div class="muted small">이번 주 주간</div><div class="num big-num" style="color:var(--teal)">${st.w} / ${st.wt}</div></div><div class="card"><div class="muted small">월드 공통 (길드)</div><div class="num big-num" style="color:var(--teal)">${gDone} / ${gKeys.length}</div></div></div>
  <div style="display:grid;grid-template-columns:1fr 2fr;gap:16px;align-items:start">
    <section class="card stack"><h2>월드 공통 · ${esc(W)}</h2>${gRows}<p class="muted tiny" style="margin:0">길드 단위라 월드에서 한 번만 해요 · 누가 해도 완료</p></section>
    <section class="card stack"><h2>캐릭터별 할 일</h2>
      <table class="tbl"><tr><th>오늘 · 일일</th>${cs.map(c => `<th class="c">${esc(c.name)}</th>`).join('')}</tr>${table('d')}
      <tr><th style="padding-top:18px">이번 주 · 주간</th>${cs.map(() => '<th></th>').join('')}</tr>${table('w')}</table>
      <div class="row" style="flex-wrap:wrap"><input class="inp" id="ct-name" placeholder="직접 추가할 숙제 이름" style="flex:1"><select class="inp" id="ct-cycle"><option value="d">일일</option><option value="w">주간</option></select><button class="btn" data-act="addtask">추가</button></div>
      ${S.set.customTasks.length ? `<div class="row" style="flex-wrap:wrap">${S.set.customTasks.map(x => `<button class="btn sm ghost" data-act="rmtask" data-id="${esc(x.id)}">${esc(x.name)} ✕</button>`).join('')}</div>` : ''}
    </section>
  </div>
  <section class="card"><div class="between" style="margin-bottom:8px"><h2>심볼 현황</h2><span class="muted small">하루 평균은 최근 7일 실제 성장치 기준</span></div>
    ${symRowsHtml ? `<table class="tbl"><tr><th>캐릭터</th><th>심볼</th><th>레벨</th><th>성장치</th><th>오늘</th><th>다음 레벨업</th><th>만렙 예상</th></tr>${symRowsHtml}</table>` : '<div class="empty">아직 심볼 기록이 없어요. 지금 불러오기를 눌러 주세요.</div>'}</section>`;
}

/* ───────── 성장 기록 ───────── */
function expSeries(ocid) {
  const h = S.hist[ocid]?.exp || {}; const dates = Object.keys(h).sort();
  const out = [];
  for (let i = 1; i < dates.length; i++) { const a = h[dates[i - 1]], b = h[dates[i]]; out.push({ d: dates[i], g: Math.max(0, (b.lv - a.lv) * 100 + b.rate - a.rate), up: b.lv > a.lv, lv: b.lv, rate: b.rate }); }
  return { dates, out, cur: dates.length ? h[dates[dates.length - 1]] : null };
}
function genesisProj(ch) {
  const g = S.set.genesis[ch.ocid] || {}; const conf = cfg(ch.ocid); const mult = g.pass ? 3 : 1;
  if (g.done) return { done: true };
  if (g.base == null) return { unset: true };
  const prog = Math.min(GENESIS_TOTAL, (g.base || 0) + (g.acc || 0));
  const weekly = list => list.reduce((s, e) => s + traces(e.boss, e.diff, e.party) * mult, 0);
  const t = today(); const wk = weekKey(t);
  const thisLeft = conf.w.filter(e => !S.clears[clearId('w', t, ch.ocid, e.boss)]).reduce((s, e) => s + traces(e.boss, e.diff, e.party) * mult, 0);
  const plans = (g.plans || []).slice().sort((a, b) => a.from.localeCompare(b.from));
  const mb = conf.m[0]; const mTr = mb ? traces(mb.boss, mb.diff, mb.party) * mult : 0;
  const sim = (usePlans) => {
    let rem = GENESIS_TOTAL - prog - thisLeft - (mb && !S.clears[clearId('m', t, ch.ocid, mb.boss)] ? mTr : 0);
    if (rem <= 0) return wk;
    let list = conf.w.slice(); let w = wk;
    for (let n = 1; n < 400; n++) {
      w = addDays(wk, 7 * n);
      if (usePlans) for (const p of plans) if (p.from <= w) { list = list.filter(e => e.boss !== p.boss); if (p.diff) list.push({ boss: p.boss, diff: p.diff, party: p.party || 1 }); }
      rem -= weekly(list);
      if (mTr && monthKey(addDays(w, -7)) !== monthKey(w)) rem -= mTr;
      if (rem <= 0) return w;
    }
    return null;
  };
  // 실제 페이스: 최근 4주 실제 흔적 평균
  let real = null;
  const weeks = [1, 2, 3, 4].map(n => addDays(wk, -7 * n));
  const per = weeks.map(w => clearsOf(c => c.ocid === ch.ocid && c.week === w).reduce((s, [, c]) => s + (c.traces || 0), 0));
  const avg = per.reduce((a, b) => a + b, 0) / 4;
  if (avg > 0) { const n = Math.ceil((GENESIS_TOTAL - prog) / avg); real = addDays(wk, 7 * n); }
  return { prog, plan: sim(true), noPlan: plans.length ? sim(false) : null, real };
}
function vGrowth() {
  const chars = S.set.characters; if (!chars.length) return head('성장 기록') + noChars();
  const n = S.ui.period;
  const strip = chars.map(c => `<div class="row" style="background:var(--panel2);border-radius:12px;padding:10px 16px 10px 10px">${charImg(c, 's')}<div><b>${esc(c.name)}</b><div class="muted small">${esc(c.job || '')} · Lv.${esc(c.level || '?')} · ${esc(c.world || '')}</div></div></div>`).join('');
  const rows = chars.map(c => {
    const { out, cur, dates } = expSeries(c.ocid);
    // 막대는 그날의 경험치 %(0~100) 기준이에요
    const H = S.hist[c.ocid]?.exp || {};
    const sl = dates.slice(-n).map(d => { const i = dates.indexOf(d); const prev = i > 0 ? H[dates[i - 1]] : null; return { d, lv: H[d].lv, rate: H[d].rate, up: !!prev && H[d].lv > prev.lv }; });
    const last7 = out.slice(-7); const avg = last7.length ? last7.reduce((s, x) => s + x.g, 0) / last7.length : 0;
    const todayG = out.length && out[out.length - 1].d === today() ? out[out.length - 1].g : null;
    const lvUp = cur && avg > 0 ? (() => { const d = Math.ceil((100 - cur.rate) / avg); return `약 ${d}일 뒤 · ${md(addDays(today(), d))}`; })() : '기록이 더 필요해요';
    const bars = sl.length ? sl.map((x, i) => { const hgt = Math.max(3, Math.round(Math.min(100, x.rate) / 100 * 76)); return `<div>${x.up ? '<span class="star">★</span>' : ''}<span class="tip" style="bottom:${hgt + 6 + (x.up ? 14 : 0)}px"><b>${(+x.rate).toFixed(2)}</b><small>Lv.${esc(x.lv)} · ${md(x.d)}</small></span><i class="${i === sl.length - 1 ? 'last' : ''}" style="height:${hgt}px"></i></div>`; }).join('') : '<span class="muted small" style="align-self:center">지금 불러오기를 누르면 기록이 쌓여요</span>';
    const dayLabels = sl.length ? `<div class="bar-days">${sl.map(x => `<span>${n > 14 ? +x.d.slice(8) : +x.d.slice(5, 7) + '/' + +x.d.slice(8)}</span>`).join('')}</div>` : '';
    const curRate = cur ? cur.rate : null;
    const curRow = curRate != null ? `<div class="cur-exp"><div class="between"><span>현재 <b class="num">Lv.${esc(cur.lv)}</b></span><span><b class="num" style="font-size:20px;color:var(--teal)">${curRate.toFixed(3)}%</b> <span class="muted small">· 레벨업까지 ${(100 - curRate).toFixed(3)}%</span></span></div><div class="bar teal" style="margin-top:8px;height:12px"><i style="width:${Math.min(100, curRate)}%"></i></div></div>` : '';
    const gp = genesisProj(c); const g = S.set.genesis[c.ocid] || {};
    const gHtml = gp.done ? `<div class="between small"><span class="muted">제네시스 해방</span><b class="num" style="color:var(--violet)">MAX</b></div><div class="bar violet" style="margin-top:8px;height:8px"><i style="width:100%"></i></div><div class="muted small" style="margin-top:8px">제네시스 무기 장착 확인 · 해방 완료</div>`
      : gp.unset ? `<div class="between small"><span class="muted">제네시스 해방</span><button class="btn sm" data-act="genset" data-o="${esc(c.ocid)}">진행도 입력하기</button></div><div class="muted small" style="margin-top:8px">지금까지 모은 흔적을 한 번 입력하면 그다음부터 보스 기록으로 자동으로 쌓여요</div>`
        : `<div class="between small"><span class="muted">제네시스 해방 ${g.pass ? '· 패스 3배' : ''}</span><button class="btn sm ghost" data-act="genset" data-o="${esc(c.ocid)}"><b class="num">${(gp.prog / GENESIS_TOTAL * 100).toFixed(0)}%</b> · ${gp.prog.toLocaleString()} / ${GENESIS_TOTAL.toLocaleString()} ✎</button></div>
          <div class="bar violet" style="margin-top:8px;height:8px"><i style="width:${gp.prog / GENESIS_TOTAL * 100}%"></i></div>
          <div class="muted small" style="margin-top:8px">남은 흔적 ${(GENESIS_TOTAL - gp.prog).toLocaleString()} · 보스 구성 기준 <b style="color:var(--ink)">${gp.plan ? weekLabel(gp.plan) : '계산 불가'}</b>${gp.noPlan ? ` (예약 없이 ${weekLabel(gp.noPlan)})` : ''} · 실제 페이스 ${gp.real ? weekLabel(gp.real) : '기록 부족'}</div>`;
    return `<section class="card row" style="gap:22px;align-items:stretch"><div class="stack" style="flex:0 0 120px;align-items:center;gap:8px">${charImg(c, 'l')}<b style="font-size:16px">${esc(c.name)}</b><span class="num muted small">Lv.${esc(cur?.lv ?? c.level ?? '?')} · ${cur ? cur.rate.toFixed(3) + '%' : '—'}</span></div>
      <div class="stack" style="flex:1;min-width:0;gap:12px"><div class="between small muted"><span>일별 경험치 상승 · 오늘 <b class="num" style="color:var(--teal);font-size:16px">${todayG != null ? '+' + todayG.toFixed(2) + '%' : '—'}</b> · 하루 평균 <b class="num" style="color:var(--ink)">${avg ? '+' + avg.toFixed(2) + '%' : '—'}</b></span><span>다음 레벨업 <b style="color:var(--ink)">${lvUp}</b></span></div>
      ${curRow}<div class="bars">${bars}</div>${dayLabels}<div class="between tiny muted"><span>막대 높이는 그날의 경험치 % · 마우스를 올리면 숫자가 보여요</span><span>★ 레벨업한 날</span></div>
      <div style="background:var(--panel2);border-radius:12px;padding:12px 14px">${gHtml}</div></div></section>`;
  }).join('');
  const goals = chars.map(c => {
    const { out, cur } = expSeries(c.ocid); const g = S.set.goals[c.ocid] || {}; const lv = cur?.lv ?? c.level ?? 0;
    const target = g.target || lv + 1; const date = g.date || addDays(today(), 30);
    const last7 = out.slice(-7); const pace = last7.length ? last7.reduce((s, x) => s + x.g, 0) / last7.length : 0;
    const days = Math.max(1, diffDays(today(), date));
    let total = 100 - (cur?.rate || 0); for (let k = 1; k < target - lv; k++) total += 100 * Math.pow(EXP_GROWTH_PER_LEVEL, k);
    const need = target <= lv ? 0 : total / days; const diff = pace - need;
    const st = need <= 0 ? ['달성', 'var(--teal-d)', 'var(--teal-t)'] : diff >= 0.2 ? ['여유', 'var(--teal-d)', 'var(--teal-t)'] : diff >= -0.1 ? ['딱 맞음', 'var(--gold-d)', 'var(--gold)'] : [`부족 ${Math.abs(diff).toFixed(2)}%`, 'var(--red-d)', 'var(--red)'];
    return `<tr><td><b>${esc(c.name)}</b> <span class="muted small">Lv.${esc(lv)}</span></td>
      <td><div class="row"><button class="btn sm" data-act="goal" data-o="${esc(c.ocid)}" data-n="-1" aria-label="목표 레벨 내리기">−</button><b class="num" style="min-width:58px;text-align:center">Lv.${target}</b><button class="btn sm" data-act="goal" data-o="${esc(c.ocid)}" data-n="1" aria-label="목표 레벨 올리기">+</button></div></td>
      <td><input type="date" class="inp" value="${esc(date)}" data-act="goaldate" data-o="${esc(c.ocid)}" aria-label="${esc(c.name)} 목표일"></td>
      <td class="num" style="color:var(--gold);font-weight:700">${need <= 0 ? '—' : '+' + need.toFixed(2) + '%/일'}</td><td class="num">${pace ? '+' + pace.toFixed(2) + '%/일' : '—'}</td>
      <td><span style="padding:5px 12px;border-radius:99px;font-size:12px;font-weight:600;background:${st[1]};color:${st[2]}">${st[0]}</span></td></tr>`;
  }).join('');
  return head('성장 기록', '하루 단위 경험치 기록', `<div class="seg">${[7, 14, 30].map(p => `<button class="${p === n ? 'on' : ''}" data-act="period" data-n="${p}">${p}일</button>`).join('')}</div>`) + `
  <section class="card"><div class="between" style="margin-bottom:14px"><h2>내 캐릭터</h2><a href="#chars" class="small">캐릭터 관리 →</a></div><div class="row" style="flex-wrap:wrap">${strip}</div></section>
  ${rows}
  <section class="card"><h2>목표 레벨</h2><p class="muted small" style="margin:4px 0 14px">목표 레벨과 날짜를 정하면 하루에 얼마나 올려야 하는지 계산해요</p>
    <table class="tbl"><tr><th>캐릭터</th><th>목표 레벨</th><th>목표일</th><th>하루 필요</th><th>현재 페이스</th><th>상태</th></tr>${goals}</table>
    <p class="muted tiny" style="margin:10px 0 0">현재 레벨 기준 %로 보여줘요. 다음 레벨부터는 필요 경험치가 레벨마다 약 ${Math.round((EXP_GROWTH_PER_LEVEL - 1) * 100)}%씩 늘어난다고 추정해서 계산해요.</p></section>`;
}

/* ───────── 캐릭터 관리 ───────── */
function vChars() {
  const chars = S.set.characters;
  const cards = chars.map((c, i) => `<div class="card stack" style="align-items:center;text-align:center;gap:8px;background:var(--panel2)">${charImg(c, 'l')}<b style="font-size:16px">${esc(c.name)}</b><span class="muted small">${esc(c.job || '')} · Lv.${esc(c.level || '?')}</span><span class="small" style="padding:3px 10px;border-radius:99px;background:#1B212B">${esc(c.world || '')}</span>
    ${S.ui.editChars ? `<div class="row"><button class="btn sm" data-act="mv" data-i="${i}" data-n="-1" aria-label="앞으로">←</button><button class="btn sm" data-act="mv" data-i="${i}" data-n="1" aria-label="뒤로">→</button><button class="btn sm danger" data-act="rmchar" data-o="${esc(c.ocid)}">제거</button></div>` : ''}</div>`).join('');
  return head('캐릭터 관리', '여기서 추가한 캐릭터가 모든 메뉴에 똑같이 적용돼요') + `
  <section class="card stack" style="gap:16px"><div class="between"><h2>내 캐릭터 <span class="muted" style="font-size:14px;font-weight:500">${chars.length}명</span></h2>
    <div class="row"><button class="btn primary" data-act="addchar">＋ 캐릭터 추가</button><button class="btn ${S.ui.editChars ? 'primary' : ''}" data-act="editchars">캐릭터 설정</button></div></div>
    ${chars.length ? `<div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px">${cards}</div>` : '<div class="empty">캐릭터 추가 버튼을 눌러 내 계정 캐릭터를 불러와 주세요</div>'}</section>`;
}
async function openAddChar() {
  if (!S.set.apiKey) { toast('설정에서 넥슨 API 키를 먼저 넣어 주세요'); location.hash = '#settings'; return; }
  modal(`<h2 style="margin:0">캐릭터 추가</h2><div class="muted">내 계정 캐릭터를 불러오는 중…</div>`);
  try {
    const js = await api('character/list'); const list = [];
    for (const acc of js.account_list || []) for (const c of acc.character_list || []) list.push(c);
    list.sort((a, b) => (+b.character_level || 0) - (+a.character_level || 0));
    S.account = list; drawAddChar();
  } catch (e) { modal(`<h2 style="margin:0">캐릭터 추가</h2><p style="color:var(--red)">${esc(e.message)}</p><button class="btn" data-act="closemodal">닫기</button>`); }
}
function drawAddChar() {
  const have = new Set(S.set.characters.map(c => c.ocid)); const f = (S.ui.charFilter || '').trim();
  const rows = S.account.filter(c => !f || String(c.character_name).includes(f) || String(c.world_name).includes(f)).slice(0, 200).map(c => `<div class="between" style="padding:6px 0;border-bottom:1px solid #1D232D"><div><b>${esc(c.character_name)}</b> <span class="muted small">${esc(c.character_class)} · Lv.${esc(c.character_level)} · ${esc(c.world_name)}</span></div>
    ${have.has(c.ocid) ? '<span class="small" style="color:var(--teal)">추가됨</span>' : `<button class="btn sm primary" data-act="pickchar" data-o="${esc(c.ocid)}">추가</button>`}</div>`).join('');
  modal(`<div class="between"><h2 style="margin:0">캐릭터 추가</h2><button class="btn sm ghost" data-act="closemodal">닫기</button></div>
    <input class="inp" id="char-filter" placeholder="이름이나 월드로 찾기" value="${esc(f)}"><div>${rows || '<span class="muted">캐릭터가 없어요</span>'}</div>`);
  const inp = $('#char-filter'); inp.oninput = () => { S.ui.charFilter = inp.value; drawAddChar(); const n = $('#char-filter'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); };
}
async function pickChar(ocid) {
  const c = S.account.find(x => x.ocid === ocid); if (!c) return;
  const ch = { ocid, name: c.character_name, world: c.world_name, job: c.character_class, level: +c.character_level, image: '' };
  S.set.characters.push(ch); S.hist[ocid] = S.hist[ocid] || { exp: {}, sym: {} };
  try { const b = await api('character/basic', { ocid }); ch.image = safeUrl(b.character_image); } catch { }
  await saveSetNow(); drawAddChar(); toast(`${ch.name} 추가됨 · 기록을 불러올게요`);
}

/* ───────── 설정 ───────── */
function vSettings() {
  const k = S.set.apiKey; const masked = k ? k.slice(0, 6) + '•'.repeat(Math.max(0, k.length - 10)) + k.slice(-4) : '';
  const rows = BOSSES.flatMap(b => b.diffs.map(d => { const key = b.id + '|' + d.label; const o = S.set.priceOverrides[key];
    return `<tr><td>${esc(b.name)} <span class="muted tiny">${b.kind === 'm' ? '월간' : b.kind === 'd' ? '일일' : ''}</span></td><td>${esc(d.label)}</td><td class="r num muted">${d.price == null ? '미확인' : d.price.toLocaleString()}</td><td class="r"><input class="inp num" style="width:150px;text-align:right" data-act="price" data-k="${esc(key)}" value="${o ?? ''}" placeholder="${d.price == null ? '직접 입력' : '기본값 사용'}" inputmode="numeric"></td></tr>`; })).join('');
  const raws = Object.entries(S.raw).map(([o, js]) => `<details><summary>${esc(S.set.characters.find(c => c.ocid === o)?.name || o)} 스케줄러 응답 (${parseSched(js).length}개 항목)</summary><pre class="raw">${esc(JSON.stringify(js, null, 2))}</pre></details>`).join('');
  return head('설정', '') + `
  <section class="card stack"><div class="between"><h2>넥슨 API 키</h2><span class="small" style="color:${k ? 'var(--teal)' : 'var(--sub)'}">${k ? '● 저장됨' : '아직 없음'}</span></div>
    <label for="apikey" class="muted small">넥슨 Open API에서 발급받은 키(개발 단계)를 넣어요 · 키는 내 계정에만 저장돼요</label>
    <div class="row"><input id="apikey" class="inp" style="flex:1" type="password" placeholder="${k ? esc(masked) : 'test_로 시작하는 키를 붙여넣기'}" autocomplete="off">
      <button class="btn primary" data-act="savekey">저장</button><button class="btn" data-act="testkey">연결 확인</button>${k ? '<button class="btn danger" data-act="delkey">삭제</button>' : ''}</div>
    <p class="muted small" style="margin:0">키가 없으면 <a href="https://openapi.nexon.com" target="_blank" rel="noopener">openapi.nexon.com</a> → 로그인 → 애플리케이션 등록(개발 단계)에서 바로 발급돼요</p></section>
  <section class="card stack"><h2>계정</h2><div class="between" style="background:var(--panel2);border-radius:12px;padding:14px 16px"><div><b>${esc(S.user.displayName || '내 계정')}</b><div class="muted small">${esc(S.user.email || '')} · 기록은 이 계정에 저장돼요</div></div><button class="btn" data-act="logout">로그아웃</button></div>
    <p class="muted tiny" style="margin:0">로그아웃하면 이 브라우저에 남은 기록을 지워요. 계정에 저장된 기록은 남아 있어서 다시 로그인하면 돌아와요.</p></section>
  <section class="card stack"><h2>보스 설정</h2><div class="row"><span>캐릭터당 주간 보스 선택 제한</span><input class="inp num" style="width:90px" type="number" min="1" max="40" value="${esc(S.set.charLimit)}" data-act="limit"><span class="muted small">마리 (2026.09.17부터 캐릭터당 판매 제한은 없어졌고, 월드당 주 90개 제한만 남아 있어요)</span></div></section>
  <section class="card stack"><div class="between"><h2>결정석 가격표</h2><span class="muted small">${PRICE_BASIS} · 1인 기준 · 바뀐 가격만 오른쪽에 입력</span></div>
    <div style="max-height:420px;overflow:auto"><table class="tbl"><tr><th>보스</th><th>난이도</th><th class="r">기본 가격</th><th class="r">직접 입력</th></tr>${rows}</table></div></section>
  <section class="card stack"><h2>문제 해결</h2><p class="muted small" style="margin:0">자동 체크가 이상하면 아래 응답을 열어 보거나 Claude에게 보여 주세요. (API 키는 들어 있지 않아요)</p>
    <div class="row"><button class="btn" data-act="resync">최근 14일 기록 다시 불러오기</button></div>${raws || '<span class="muted small">이번 접속에서 불러온 응답이 아직 없어요. 지금 불러오기를 누르면 생겨요.</span>'}</section>`;
}

/* ───────── 모달 ───────── */
function modal(html) { $('#modal-box').innerHTML = html; $('#modal').hidden = false; }
function closeModal() { $('#modal').hidden = true; $('#modal-box').innerHTML = ''; }
function openGenesis(ocid) {
  const g = S.set.genesis[ocid] ||= {}; const ch = S.set.characters.find(c => c.ocid === ocid);
  const prog = g.base != null ? (g.base || 0) + (g.acc || 0) : '';
  const plans = (g.plans || []).map((p, i) => `<div class="between small"><span>${esc(p.from)}부터 ${esc(BOSS_BY_ID[p.boss]?.name)} ${esc(p.diff)} ${p.party > 1 ? p.party + '인' : '솔로'}</span><button class="btn sm ghost" data-act="rmplan" data-o="${esc(ocid)}" data-i="${i}">✕</button></div>`).join('');
  const gb = Object.keys(GENESIS_TRACES).map(id => `<option value="${id}">${esc(BOSS_BY_ID[id].name)}</option>`).join('');
  modal(`<div class="between"><h2 style="margin:0">${esc(ch?.name)} 제네시스 해방</h2><button class="btn sm ghost" data-act="closemodal">닫기</button></div>
    <label class="stack" style="gap:6px"><span class="muted small">지금까지 모은 흔적 (전체 6,500 중 누적, 사용한 흔적 포함)</span><input id="gen-base" class="inp num" type="number" min="0" max="6500" value="${prog}"></label>
    <label class="row"><input id="gen-pass" type="checkbox" ${g.pass ? 'checked' : ''}> 제네시스 패스 사용 중 (흔적 3배)</label>
    <div class="row"><button class="btn primary" data-act="gensave" data-o="${esc(ocid)}">저장</button>${g.base != null ? `<button class="btn danger" data-act="genreset" data-o="${esc(ocid)}">진행도 지우기</button>` : ''}</div>
    <div style="border-top:1px solid var(--line);padding-top:12px" class="stack"><b>보스 올릴 시점 예약</b><span class="muted small">예: 3주 뒤부터 하드 루시드로 올리기. 이 날짜 이후 주부터 계산에 반영돼요.</span>
      ${plans || '<span class="muted small">예약 없음</span>'}
      <div class="row" style="flex-wrap:wrap"><input id="pl-from" class="inp" type="date" value="${addDays(today(), 14)}"><select id="pl-boss" class="inp">${gb}</select><select id="pl-diff" class="inp"><option>하드</option><option>노멀</option><option>이지</option><option>카오스</option><option>익스트림</option></select><select id="pl-party" class="inp">${[1, 2, 3, 4, 5, 6].map(n => `<option value="${n}">${n}인</option>`).join('')}</select><button class="btn" data-act="addplan" data-o="${esc(ocid)}">예약 추가</button></div></div>`);
}

/* ───────── 이벤트 ───────── */
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]'); if (!el || el.tagName === 'INPUT') return;
  const a = el.dataset.act, U = S.ui;
  try {
    switch (a) {
      case 'sync': await sync(true); break;
      case 'calm': { const n = +el.dataset.n; U.cal = n === 0 ? monthKey(today()) : monthKey(addDays(U.cal + '-15', n * 30)); U.day = null; render(); break; }
      case 'day': U.day = U.day === el.dataset.d ? null : el.dataset.d; render(); break;
      case 'delclear': await removeClear(el.dataset.id); render(); break;
      case 'bchar': U.bossChar = el.dataset.o; U.open = null; render(); break;
      case 'rchar': U.rateChar = el.dataset.o; render(); break;
      case 'rnear': U.rateNear = el.dataset.v === '1'; render(); break;
      case 'rhw': { const v = +$('#hw-in').value; if (!(v > 0)) return toast('환산주스탯에서 도핑을 끈 환산을 넣어 주세요'); (S.set.rateHw ||= {})[U.rateChar] = v; saveSet(); toast('환산을 저장했어요'); render(); break; }
      case 'rhwclear': if (S.set.rateHw) delete S.set.rateHw[U.rateChar]; saveSet(); render(); break;
      case 'rcal': { const key = $('#cal-boss').value; const pct = +$('#cal-pct').value; if (!(pct > 0)) return toast('환산주스탯에서 본 노도핑 배율(%)을 넣어 주세요');
        const ch = S.set.characters.find(c => c.ocid === U.rateChar); const r = rateEff(ch, key, null); if (!r || !(r.eff > 0)) return toast('이 보스는 맞출 수 없어요');
        (S.set.rateHw ||= {})[U.rateChar] = Math.round(pct / 100 * RATE_NEED[key] / r.eff); saveSet(); toast('배율로 환산을 맞췄어요'); render(); break; }
      case 'btab': U.bossTab = el.dataset.t; U.open = null; render(); break;
      case 'openboss': { const cur = cfg(U.bossChar)[BOSS_BY_ID[el.dataset.b].kind].find(x => x.boss === el.dataset.b); U.open = el.dataset.b; U.diff = cur ? Math.max(0, BOSS_BY_ID[cur.boss].diffs.findIndex(d => d.label === cur.diff)) : 0; U.party = cur?.party || 1; render(); break; }
      case 'closeboss': U.open = null; render(); break;
      case 'pdiff': U.diff = +el.dataset.i; render(); break;
      case 'pparty': U.party = +el.dataset.n; render(); break;
      case 'saveboss': { const b = BOSS_BY_ID[U.open]; const list = cfg(U.bossChar)[b.kind]; const e2 = { boss: b.id, diff: b.diffs[U.diff].label, party: U.party }; const i = list.findIndex(x => x.boss === b.id); if (i >= 0) list[i] = e2; else list.push(e2); U.open = null; saveSet(); render(); break; }
      case 'rmboss': { const c = cfg(U.bossChar); c[el.dataset.k] = c[el.dataset.k].filter(x => x.boss !== el.dataset.b); saveSet(); render(); break; }
      case 'toggleclear': { const id = clearId(el.dataset.k, today(), U.bossChar, el.dataset.b); if (S.clears[id]) await removeClear(id); else await addClear({ ocid: U.bossChar, bossId: el.dataset.b, diff: el.dataset.diff, ymd: today(), src: 'manual' }); render(); break; }
      case 'world': U.world = el.dataset.w; render(); break;
      case 'gtoggle': { const tw = S.tasks.w; const gm = ((tw.gman ||= {})[U.world] ||= {}); const cur = gm[el.dataset.k] ?? !!tw.guild?.[U.world]?.[el.dataset.k]?.done; gm[el.dataset.k] = !cur; await saveTasks('w'); render(); break; }
      case 'ttoggle': { const p = el.dataset.p, o = el.dataset.o, k = el.dataset.k; const tk = S.tasks[p]; const m = ((tk.man ||= {})[o] ||= {}); const cur = m[k] ?? !!tk.api?.[o]?.[k]?.done; m[k] = !cur; await saveTasks(p); render(); break; }
      case 'addtask': { const n = $('#ct-name').value.trim(); if (!n) return; S.set.customTasks.push({ id: Date.now().toString(36), name: n, cycle: $('#ct-cycle').value }); saveSet(); render(); break; }
      case 'rmtask': S.set.customTasks = S.set.customTasks.filter(x => x.id !== el.dataset.id); saveSet(); render(); break;
      case 'period': U.period = +el.dataset.n; render(); break;
      case 'goal': { const o = el.dataset.o; const g = S.set.goals[o] ||= {}; const lv = expSeries(o).cur?.lv ?? S.set.characters.find(c => c.ocid === o)?.level ?? 1; g.target = Math.min(300, Math.max(lv + 1, (g.target || lv + 1) + +el.dataset.n)); g.date ||= addDays(today(), 30); saveSet(); render(); break; }
      case 'genset': openGenesis(el.dataset.o); break;
      case 'gensave': { const o = el.dataset.o; const g = S.set.genesis[o] ||= {}; const v = $('#gen-base').value; g.pass = $('#gen-pass').checked; if (v !== '') { g.base = Math.max(0, Math.min(GENESIS_TOTAL, +v)); g.acc = 0; g.baseDate = addDays(today(), 1); } await saveSetNow(); closeModal(); render(); break; }
      case 'genreset': { const g = S.set.genesis[el.dataset.o]; delete g.base; delete g.acc; delete g.baseDate; await saveSetNow(); closeModal(); render(); break; }
      case 'addplan': { const g = S.set.genesis[el.dataset.o] ||= {}; (g.plans ||= []).push({ from: weekKey($('#pl-from').value || today()), boss: $('#pl-boss').value, diff: $('#pl-diff').value, party: +$('#pl-party').value }); await saveSetNow(); openGenesis(el.dataset.o); render(); break; }
      case 'rmplan': { const g = S.set.genesis[el.dataset.o]; g.plans.splice(+el.dataset.i, 1); await saveSetNow(); openGenesis(el.dataset.o); render(); break; }
      case 'addchar': await openAddChar(); break;
      case 'pickchar': await pickChar(el.dataset.o); break;
      case 'closemodal': closeModal(); render(); if (S.set.characters.some(c => !S.set.synced[c.ocid])) sync(true); break;
      case 'editchars': U.editChars = !U.editChars; render(); break;
      case 'mv': { const i = +el.dataset.i, j = i + +el.dataset.n, l = S.set.characters; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; saveSet(); render(); break; }
      case 'rmchar': { const o = el.dataset.o; const ch = S.set.characters.find(c => c.ocid === o); modal(`<h2 style="margin:0">${esc(ch?.name)} 제거</h2><p>목록에서 빼요. 이미 저장된 보스 기록은 남아서 월 수익에 계속 포함돼요.</p><div class="row"><button class="btn" data-act="closemodal">취소</button><button class="btn danger" data-act="rmchar2" data-o="${esc(o)}">제거</button></div>`); break; }
      case 'rmchar2': { const o = el.dataset.o; S.set.characters = S.set.characters.filter(c => c.ocid !== o); delete S.set.bossConfig[o]; delete S.set.synced[o]; await saveSetNow(); closeModal(); render(); break; }
      case 'savekey': { const v = $('#apikey').value.trim(); if (!v) return toast('키를 붙여넣어 주세요'); S.set.apiKey = v; await saveSetNow(); toast('저장했어요'); render(); break; }
      case 'testkey': { const v = $('#apikey')?.value.trim(); if (v) { S.set.apiKey = v; await saveSetNow(); } const js = await api('character/list'); const n = (js.account_list || []).reduce((s, a) => s + (a.character_list || []).length, 0); toast(`연결 성공 · 계정 캐릭터 ${n}개`); render(); break; }
      case 'delkey': S.set.apiKey = ''; await saveSetNow(); toast('삭제했어요'); render(); break;
      case 'logout': try { localStorage.clear(); sessionStorage.clear(); } catch { } await signOut(fb.auth); location.hash = ''; break;
      case 'resync': S.set.synced = {}; await saveSetNow(); await sync(true); break;
    }
  } catch (err) { toast(err.message || String(err), 4000); }
});
document.addEventListener('change', e => {
  const el = e.target; const a = el.dataset?.act; if (!a) return;
  if (a === 'goaldate') { const g = S.set.goals[el.dataset.o] ||= {}; g.date = el.value; saveSet(); render(); }
  if (a === 'price') { const v = el.value.replace(/[^0-9]/g, ''); if (v) S.set.priceOverrides[el.dataset.k] = +v; else delete S.set.priceOverrides[el.dataset.k]; saveSet(); toast('가격을 바꿨어요 · 새 기록부터 반영돼요'); }
  if (a === 'dopon' || a === 'doplv') { const o = S.ui.rateChar; const d = ((S.set.doping2 ||= {})[o] ||= {}); const cur = dopSet(o)[el.dataset.id];
    d[el.dataset.id] = a === 'dopon' ? { ...cur, on: el.checked } : { ...cur, lv: +el.value }; saveSet(); render(); }
  if (a === 'limit') { S.set.charLimit = Math.max(1, +el.value || 12); saveSet(); }
});
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') { closeModal(); render(); } });
function route() { const v = location.hash.slice(1); S.ui.view = ['income', 'rate', 'boss', 'daily', 'growth', 'chars', 'settings'].includes(v) ? v : 'income'; render(); }
window.addEventListener('hashchange', route);

/* ───────── 시작 ───────── */
function showLogin(msg = '') { $('#login').hidden = false; $('#app').hidden = true; $('#login-msg').textContent = msg; }
if (!fb || String(firebaseConfig.apiKey).includes('여기에')) {
  showLogin('firebase-config.js에 Firebase 설정값을 아직 넣지 않았어요 (설치 안내서 2단계)');
  $('#btn-login').disabled = true;
} else {
  $('#btn-login').onclick = async () => {
    try { await signInWithPopup(fb.auth, new GoogleAuthProvider()); }
    catch (e) { $('#login-msg').textContent = e.code === 'auth/unauthorized-domain' ? 'Firebase에 이 사이트 주소가 등록되지 않았어요 (설치 안내서 5단계)' : '로그인 실패: ' + e.message; }
  };
  onAuthStateChanged(fb.auth, async user => {
    if (!user) { S.user = null; S.set = null; S.clears = {}; S.loadedMonths.clear(); showLogin(); return; }
    S.user = user; $('#login').hidden = true; $('#app').hidden = false;
    $('#view').innerHTML = '<div class="empty">기록을 불러오는 중…</div>';
    try { await loadAll(); } catch (e) { $('#view').innerHTML = `<div class="card empty">기록을 불러오지 못했어요: ${esc(e.message)}<br>Firestore 규칙을 넣었는지 확인해 주세요 (설치 안내서 2단계)</div>`; return; }
    if (!S.set.apiKey && !location.hash) location.hash = '#settings';
    route(); sync(false);
    if (!window.__timer) window.__timer = setInterval(() => { if (S.user && S.set && document.visibilityState === 'visible') sync(false); }, 60e3);
  });
}
