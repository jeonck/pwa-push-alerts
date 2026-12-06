// 데모 대시보드. alertkit(푸시 모듈) + 데모 엔진(app/)을 조합한다.
import * as kit from './alertkit/push-client.js';
import { runEngine, emptyState, applyFeedback, applyUnmute, applyResetToday, rebuildSnapshot, expandSnapshot } from './app/engine.mjs';
import { SCENARIOS } from './app/scenario.mjs';
import { ALERT_IDS, ALERT_META } from './app/rules.mjs';
import { won, hm, koHour, parseHM } from './app/format.mjs';
import { REASONS_KO } from './alertkit/policy.mjs';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const LS = {
  get: (k, d = null) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del: (k) => { try { localStorage.removeItem(k); } catch {} },
};

const model = {
  snap: null,
  reg: null,
  sub: null,
  vapid: null,
  history: null,
  mode: LS.get('ak.mode', 'actions'),
  scenario: LS.get('ak.scenario', 'rainy_slow'),
  localState: LS.get('ak.localState', null) ?? emptyState(),
  installEvt: null,
  source: '대기',
  lastAt: null,
};

/* ───────── 저장소 / 토큰 ───────── */
function detectRepo() {
  const saved = LS.get('ak.repo');
  if (saved) return saved;
  const m = location.hostname.match(/^([^.]+)\.github\.io$/);
  const repo = location.pathname.split('/').filter(Boolean)[0];
  return m && repo ? `${m[1]}/${repo}` : '';
}
const getPat = () => LS.get('ak.pat', '');

/* ───────── 데이터 로드 ───────── */
async function fetchJson(url) {
  const r = await fetch(`${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${url} ${r.status}`);
  return r.json();
}
async function loadHistory() {
  return (model.history ??= await fetchJson('./data/history.json'));
}
async function loadServerSnapshot() {
  try { return await fetchJson('./data/snapshot.json'); } catch { return null; }
}
async function loadVapid() {
  try { model.vapid = (await fetchJson('./data/server.json')).vapidPublicKey ?? null; } catch { model.vapid = null; }
}
const bizDate = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());

/* ───────── 렌더 ───────── */
const hhmmss = (d = new Date()) => d.toLocaleTimeString('en-GB');

function setLive(text, on = true, flash = false) {
  const el = $('#live');
  el.classList.toggle('on', on);
  $('#liveText').textContent = text;
  if (flash) { el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2500); }
}

function bump(el) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }

function render(flash = false) {
  const s = model.snap;
  if (!s) return;
  $('#biz').textContent = s.business.name;
  $('#asOf').textContent = `(${s.asOf.label})`;
  $('#kWd').textContent = s.asOf.weekday;
  const set = (id, v, cls) => { const el = $(id); const prev = el.textContent; el.textContent = v; el.classList.remove('neg', 'pos'); if (cls) el.classList.add(cls); if (flash && prev !== v) bump(el.closest('.kpi')); };
  set('#kSales', won(s.kpi.todaySales));
  set('#kAvg', won(s.kpi.avgSales));
  set('#kDiff', `${s.kpi.diffPct > 0 ? '+' : ''}${s.kpi.diffPct}%`, s.kpi.diffPct <= -30 ? 'neg' : s.kpi.diffPct >= 5 ? 'pos' : '');
  set('#kOrders', `${s.kpi.orders}건`);
  renderChart(s);
  renderAlerts(s);
  renderMenu(s);
  renderBrief(s);
  renderFeed(s);
  renderDemo();
  setLive(`${model.source} · ${model.lastAt ?? hhmmss()}`, true, flash);
}

function renderChart(s) {
  const { today, avg, open, close } = s.hourly;
  const W = 640, H = 230, L = 44, R = 10, T = 14, B = 28;
  const hours = Array.from({ length: close - open }, (_, i) => open + i);
  const max = Math.max(1, ...hours.map((h) => Math.max(today[h], avg[h]))) * 1.12;
  const bw = (W - L - R) / hours.length;
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const x = (i) => L + bw * i;
  let g = '';
  for (let k = 0; k <= 4; k++) {
    const v = (max / 4) * k;
    g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="ax" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v >= 1000 ? Math.round(v / 1000) + '천' : 0}</text>`;
  }
  const bars = hours.map((h, i) => (h < s.asOf.upto ? `<rect class="bar" x="${x(i) + bw * 0.16}" y="${y(today[h])}" width="${bw * 0.68}" height="${Math.max(0, H - B - y(today[h]))}" rx="3"><title>${koHour(h)}대 ${won(today[h])}</title></rect>` : '')).join('');
  const pts = hours.map((h, i) => `${x(i) + bw / 2},${y(avg[h])}`);
  const line = `<polyline class="avg" points="${pts.join(' ')}"/>` + hours.map((h, i) => `<circle class="avgdot" cx="${x(i) + bw / 2}" cy="${y(avg[h])}" r="2.6"><title>${koHour(h)}대 4주 평균 ${won(avg[h])}</title></circle>`).join('');
  const labels = hours.map((h, i) => `<text class="ax" x="${x(i) + bw / 2}" y="${H - 8}" text-anchor="middle">${h}</text>`).join('');
  const nowX = x(Math.min(hours.length, s.asOf.upto - open));
  $('#chart').innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${g}${bars}${line}<line class="now" x1="${nowX}" x2="${nowX}" y1="${T}" y2="${H - B}"/>${labels}</svg>`;
}

function chipFor(g, id) {
  if (g.muted) return ['bad', '자동 중지됨'];
  if (g.status === 'sent') return ['sent', '방금 발송됨'];
  if (g.status === 'suppressed') {
    const t = { 'already-sent': '오늘 이미 발송 · 하루 1회', 'quiet-hours': '야간 차단 (22–07시)', 'no-evidence': '근거 없음 · 미발송' }[g.reason] ?? g.reasonKo;
    return ['warn', t];
  }
  if (g.status === 'not-triggered') return ['', g.reasonKo ? `조건 미충족 · ${g.reasonKo}` : '조건 미충족'];
  return ['', '대기 중'];
}

function renderAlerts(s) {
  $('#alerts').innerHTML = ALERT_IDS.map((id) => {
    const m = ALERT_META[id];
    const g = s.gates[id];
    const [cls, label] = chipFor(g, id);
    const last = s.feed.find((f) => f.alertId === id);
    const msg = last
      ? `<div class="msg"><div class="t">마지막 발송 · ${esc(last.date)} ${esc(last.time ?? '')}${last.delivered ? ` · 기기 ${last.delivered.sent}대` : ''}</div>“${esc(last.message)}”
          <ul class="ev">${(last.evidence ?? []).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>
          ${last.action ? `<p class="act">행동 제안 · ${esc(last.action.label)} <span>${esc(last.action.detail ?? '')}</span></p>` : ''}</div>`
      : `<div class="msg"><span class="muted">아직 발송된 적이 없어요.</span>${g.reasonKo && g.status === 'not-triggered' ? `<div class="t" style="margin-top:4px">현재 판단 · ${esc(g.reasonKo)}</div>` : ''}</div>`;
    const dots = Array.from({ length: g.maxFalsePositives }, (_, i) => `<i class="${i < g.falsePositives ? 'on' : ''}"></i>`).join('');
    return `<article class="alert a-${id} ${g.muted ? 'muted' : ''}" data-id="${id}">
      <div class="alert-h"><span class="no">${m.no}</span><h3>${m.name}</h3><span class="chip ${cls}">${esc(label)}</span></div>
      <p class="when">${m.when}</p><p class="cond">발동 조건 · ${m.condition}</p>
      ${msg}
      <div class="alert-f"><span class="fp" title="오탐 신고 누적">${dots}<span style="margin-left:6px">오탐 ${g.falsePositives}/${g.maxFalsePositives}</span></span>
        ${g.muted ? `<button class="btn sm" data-act="unmute" data-id="${id}">다시 켜기</button>` : `<button class="btn sm ghost" data-act="fp" data-id="${id}">오탐이에요</button>`}</div>
    </article>`;
  }).join('');
}

function renderMenu(s) {
  const etaTxt = (e) => `${koHour(Math.floor(e))} ${String(Math.round((e % 1) * 60)).padStart(2, '0')}분`;
  $('#menu').innerHTML = s.items.map((i) => {
    const pct = Math.min(100, (i.sold / i.prepared) * 100);
    const risk = i.eta != null && s.gates.stockout.status !== 'not-triggered';
    return `<div class="mrow"><span class="mname">${esc(i.name)}${risk ? '<span class="badge">품절 위험</span>' : ''}</span>
      <div class="prog" title="${i.sold}/${i.prepared}"><i class="${risk ? 'hot' : ''}" style="width:${pct}%"></i></div>
      <span class="mstat">남은 ${i.left}개${i.pace ? ` · ×${i.pace.toFixed(1)}` : ''}${risk ? `<br>소진 ${etaTxt(i.eta)}` : ''}</span></div>`;
  }).join('') + '<p class="hint">×는 7일 평균 대비 오늘 판매 속도(같은 시각까지)</p>';
}

function renderBrief(s) {
  const b = s.briefing;
  $('#brief').innerHTML = b?.items?.length
    ? `<p class="muted" style="margin:4px 0 6px">${esc(b.forDate)} 아침에 보여드릴 제안</p>` + b.items.map((i) => `<div class="brief-i"><b>${esc(i.title)} <span class="muted" style="font-weight:500">· ${esc(i.detail)}</span></b><small>근거 · ${esc(i.evidence)}</small></div>`).join('')
    : '<p class="muted">마감 요약이 발송되면 내일 제안 2개가 여기에 담겨요.</p>';
}

function renderFeed(s, newId) {
  const items = s.feed.slice(0, 10);
  $('#feed').innerHTML = items.length
    ? items.map((f) => `<div class="fi a-${esc(f.alertId)} ${f.id === newId ? 'new' : ''}"><div class="fi-h"><b>${esc(f.title)}</b><span class="tm">${esc(f.date ?? '')} ${esc(f.time ?? '')}</span></div><p>${esc(f.message)}</p>${f.evidence?.length ? `<details><summary>근거 ${f.evidence.length}개</summary><ul class="ev">${f.evidence.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></details>` : ''}</div>`).join('')
    : '<p class="muted">아직 발송된 알림이 없어요.</p>';
}

/* ───────── 데모 패널 ───────── */
function renderDemo() {
  $('#modeActions').setAttribute('aria-selected', model.mode === 'actions');
  $('#modeLocal').setAttribute('aria-selected', model.mode === 'local');
  $('#scen').innerHTML = Object.entries(SCENARIOS).map(([id, sc]) => `<label><input type="radio" name="scen" value="${id}" ${id === model.scenario ? 'checked' : ''}/><b>${sc.label}</b><small>${sc.desc}</small></label>`).join('');
  const repo = detectRepo();
  $('#repoInput').value = repo;
  $('#lnkActions').href = repo ? `https://github.com/${repo}/actions/workflows/trigger.yml` : '#';
  const has = !!getPat();
  $('#patState').textContent = has ? '설정됨' : '미설정';
  $('#patState').classList.toggle('ok', has);
  $('#btnTest').textContent = model.mode === 'local' ? '✉ 로컬 테스트 알림' : '✉ 테스트 푸시';
  $('#subBox').hidden = !model.sub;
  if (model.sub) $('#subJson').value = JSON.stringify(model.sub);
}

function toast(title, body, ms = 5000) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.innerHTML = `<b>${esc(title)}</b>${esc(body ?? '')}`;
  const box = $('#toasts');
  box.append(t);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => t.remove(), ms);
}
function note(text, err = false) {
  const n = $('#runNote');
  n.hidden = !text;
  n.textContent = text ?? '';
  n.classList.toggle('err', err);
}

/* ───────── 알림 구독 UI ───────── */
async function refreshPushUi() {
  const supported = kit.isSupported();
  const perm = kit.permission();
  model.sub = supported && model.reg ? await kit.getSubscription(model.reg) : null;
  const btn = $('#btnSub');
  const st = $('#pushState');
  let done = false;
  if (!supported) { st.textContent = kit.needsInstallForPush() ? '아이폰은 먼저 ‘홈 화면에 추가’한 앱에서 열어야 알림을 받을 수 있어요.' : '이 브라우저는 웹 푸시를 지원하지 않아요.'; btn.disabled = true; }
  else if (kit.needsInstallForPush()) { st.textContent = '아이폰(iOS 16.4+)은 공유 ▸ 홈 화면에 추가 후, 설치된 앱에서 켜 주세요.'; btn.disabled = true; }
  else if (perm === 'denied') { st.textContent = '알림이 차단돼 있어요. 주소창 자물쇠 ▸ 사이트 설정에서 허용해 주세요.'; btn.disabled = true; }
  else if (model.sub) { st.textContent = '켜짐 — 이 기기로 푸시가 도착해요.'; btn.textContent = '알림 끄기'; btn.disabled = false; done = true; }
  else { st.textContent = model.vapid ? '꺼짐 — 버튼을 눌러 허용하면 알림을 받아요.' : '서버 공개키가 아직 없어요. Actions에서 init을 한 번 실행해 주세요.'; btn.textContent = '알림 켜기'; btn.disabled = !model.vapid; }
  btn.closest('.step').classList.toggle('done', done);
  const standalone = kit.isStandalone();
  $('#installState').textContent = standalone ? '설치된 앱으로 실행 중' : model.installEvt ? '버튼으로 바로 설치할 수 있어요.' : kit.isIOS() ? '공유 버튼 ▸ 홈 화면에 추가' : '브라우저 메뉴의 ‘앱 설치’ 또는 ‘홈 화면에 추가’';
  $('#btnInstall').hidden = !model.installEvt || standalone;
  $('#btnInstall').closest('.step').classList.toggle('done', standalone);
  renderDemo();
}

/* ───────── 실행(트리거) ───────── */
async function dispatchWorkflow(inputs) {
  const repo = detectRepo();
  const pat = getPat();
  if (!repo || !pat) { $('#patBox').open = true; throw new Error('저장소와 토큰을 먼저 설정해 주세요. (아래 ‘GitHub 연결 설정’)'); }
  const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/trigger.yml/dispatches`, {
    method: 'POST',
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${pat}`, 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref: 'main', inputs: Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, String(v ?? '')])) }),
  });
  if (r.status !== 204) {
    const t = await r.text();
    throw new Error(r.status === 401 || r.status === 403 ? `GitHub 권한 오류(${r.status}) — 토큰의 Actions 쓰기 권한을 확인하세요.` : r.status === 404 ? '워크플로를 찾지 못했어요. 저장소 이름과 .github/workflows/trigger.yml 을 확인하세요.' : `GitHub ${r.status}: ${t.slice(0, 120)}`);
  }
}

let pollTimer = null;
function pollFast(ms = 120000) {
  const until = Date.now() + ms;
  clearInterval(pollTimer);
  pollTimer = setInterval(async () => { if (Date.now() > until) return clearInterval(pollTimer); await syncServer(); }, 5000);
}

async function syncServer(initial = false) {
  if (model.mode !== 'actions') return;
  const snap = await loadServerSnapshot();
  if (!snap) return;
  if (!model.snap || snap.generatedAt > model.snap.generatedAt || initial) {
    const changed = model.snap && snap.generatedAt !== model.snap.generatedAt;
    model.snap = snap;
    model.source = changed ? '서버(폴링)' : '서버';
    model.lastAt = hhmmss();
    render(!!changed);
    if (changed) note(null);
  }
}

async function trigger(action, extra = {}) {
  const time = $('#simTime').value;
  if (model.mode === 'local') return triggerLocal(action, extra, time);
  const inputs = { action, scenario: model.scenario, sim_time: time, alert_id: extra.alertId ?? '', subscription: model.sub ? JSON.stringify(model.sub) : '' };
  note('GitHub Actions에 트리거를 보내는 중…');
  await dispatchWorkflow(inputs);
  note(`트리거 전송 완료 · 워크플로가 실행되면(보통 30–60초) 푸시가 도착하고 화면이 바뀝니다.${model.sub ? '' : ' (알림을 켜지 않아 푸시는 오지 않고, 화면만 갱신돼요.)'}`);
  pollFast();
}

async function triggerLocal(action, extra, time) {
  const history = await loadHistory();
  const tz = history.business.tz;
  const date = bizDate(tz);
  const asOf = model.snap?.asOf;
  let st = model.localState;
  if (action === 'evaluate' || action === 'init') {
    const t = /^\d{1,2}:\d{2}$/.test(time) ? parseHM(time) : SCENARIOS[model.scenario].defaultTime;
    const res = runEngine({ history, state: st, scenarioId: model.scenario, date, time: t });
    model.localState = res.state;
    model.snap = res.snapshot;
    for (const f of res.fired) { await kit.showLocal(model.reg, f.title, { body: `${f.message}\n근거 · ${f.evidence.slice(0, 3).join(' · ')}`, tag: f.alertId, data: { alertId: f.alertId } }); toast(`${f.title} 발송`, f.message, 7000); }
    const sup = Object.entries(res.evals).filter(([, e]) => e.status === 'suppressed').map(([id, e]) => `${ALERT_META[id].name}: ${e.reasonKo}`);
    if (!res.fired.length) toast('발송된 알림 없음', Object.values(res.evals).map((e) => e.reasonKo || e.reason).filter(Boolean).join(' / '), 7000);
    else if (sup.length) toast('가드레일이 막은 알림', sup.join(' / '), 7000);
    if (kit.permission() !== 'granted') note('브라우저 알림 권한이 없어 시스템 알림은 생략돼요. 화면 갱신만 확인할 수 있어요.');
  } else if (action === 'test') {
    const ok = await kit.showLocal(model.reg, '알림 연결 테스트', { body: '브라우저 시뮬레이션에서 띄운 로컬 알림이에요.', tag: 'test' });
    toast(ok ? '로컬 테스트 알림 전송' : '알림 권한 필요', ok ? '시스템 알림을 확인하세요.' : '먼저 ‘알림 켜기’를 눌러 허용해 주세요.');
    return;
  } else {
    if (action === 'feedback_fp') {
      const r = applyFeedback(st, extra.alertId);
      model.localState = r.state;
      toast(r.muted ? '알림 자동 중지' : '오탐 기록', r.muted ? `${ALERT_META[extra.alertId].name} 알림을 멈췄어요.` : `오탐 ${r.falsePositives}/3회`);
    } else if (action === 'unmute') model.localState = applyUnmute(st, extra.alertId);
    else if (action === 'reset_today') { model.localState = applyResetToday(st, date); toast('오늘 발송 기록 초기화', '같은 알림을 다시 시험할 수 있어요. (오탐·중지 상태는 유지)'); }
    const a = asOf ?? { date, time: hm(SCENARIOS[model.scenario].defaultTime), scenario: model.scenario };
    model.snap = rebuildSnapshot({ history, state: model.localState, asOf: a });
  }
  LS.set('ak.localState', model.localState);
  LS.set('ak.localSnap', model.snap);
  model.source = '브라우저 시뮬레이션';
  model.lastAt = hhmmss();
  render(true);
}

async function guard(fn) {
  try { await fn(); } catch (e) { note(e.message, true); toast('실행 실패', e.message, 7000); }
}

/* ───────── 푸시 수신(실시간 갱신) ───────── */
function onPush(p) {
  if (p.snapshot && model.mode === 'actions') {
    const exp = expandSnapshot(p.snapshot);
    const feed = model.snap?.feed ?? [];
    let newId = null;
    if (p.type === 'alert') {
      newId = p.id;
      const entry = { id: p.id, alertId: p.alertId, title: p.title, message: p.body, evidence: p.evidence, action: p.action, ts: p.ts, date: exp.asOf.date, time: exp.asOf.time, delivered: { sent: 1 } };
      exp.feed = [entry, ...feed.filter((f) => f.id !== p.id)].slice(0, 30);
    } else exp.feed = feed;
    model.snap = exp;
    model.source = '푸시 수신';
    model.lastAt = hhmmss();
    render(true);
    renderFeed(model.snap, newId);
  }
  if (document.visibilityState === 'visible') toast(p.title, p.body, 6000);
  note(null);
}

async function onClickMsg(m) {
  if (m.action === 'fp' && m.alertId) await askFp(m.alertId);
  if (m.alertId) document.querySelector(`.alert[data-id="${m.alertId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function askFp(alertId) {
  const meta = ALERT_META[alertId];
  if (!meta) return;
  $('#dlgText').textContent = `‘${meta.name}’ 알림이 잘못 울린 알림이었나요? 오탐으로 기록하면 3회째에 이 알림이 자동으로 멈춰요.`;
  const dlg = $('#dlg');
  const result = await new Promise((res) => { dlg.addEventListener('close', () => res(dlg.returnValue), { once: true }); dlg.showModal(); });
  if (result === 'yes') await guard(() => trigger('feedback_fp', { alertId }));
}

/* ───────── 이벤트 연결 ───────── */
function wire() {
  $('#btnSub').addEventListener('click', () => guard(async () => {
    if (model.sub) { await kit.unsubscribe(model.reg); toast('알림 끔', '이 기기 구독을 해제했어요.'); }
    else { model.sub = await kit.subscribe(model.reg, model.vapid); toast('알림 켬', '이제 이 기기로 푸시를 받을 수 있어요.'); }
    await refreshPushUi();
  }));
  $('#btnInstall').addEventListener('click', async () => { model.installEvt?.prompt(); await model.installEvt?.userChoice; model.installEvt = null; refreshPushUi(); });
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); model.installEvt = e; refreshPushUi(); });
  window.addEventListener('appinstalled', () => { model.installEvt = null; refreshPushUi(); });

  $('#modeActions').addEventListener('click', () => switchMode('actions'));
  $('#modeLocal').addEventListener('click', () => switchMode('local'));
  $('#scen').addEventListener('change', (e) => { if (e.target.name === 'scen') { model.scenario = e.target.value; LS.set('ak.scenario', model.scenario); } });
  $('#btnRun').addEventListener('click', () => guard(() => trigger('evaluate')));
  $('#btnTest').addEventListener('click', () => guard(() => trigger('test')));
  $('#btnReset').addEventListener('click', () => guard(() => trigger('reset_today')));

  $('#alerts').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    if (b.dataset.act === 'fp') askFp(b.dataset.id);
    else guard(() => trigger('unmute', { alertId: b.dataset.id }));
  });

  $('#btnPatSave').addEventListener('click', () => {
    const repo = $('#repoInput').value.trim();
    const pat = $('#patInput').value.trim();
    if (repo) LS.set('ak.repo', repo);
    if (pat) LS.set('ak.pat', pat);
    $('#patInput').value = '';
    toast('저장했어요', '이 브라우저에만 저장됩니다.');
    renderDemo();
  });
  $('#btnPatClear').addEventListener('click', () => { LS.del('ak.pat'); toast('토큰 삭제', '이 브라우저에서 토큰을 지웠어요.'); renderDemo(); });
  $('#btnCopySub').addEventListener('click', async () => { try { await navigator.clipboard.writeText(JSON.stringify(model.sub)); toast('복사됨', '구독 JSON을 클립보드에 복사했어요.'); } catch { $('#subJson').select(); } });

  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncServer(); });
  setInterval(() => { if (document.visibilityState === 'visible') syncServer(); }, 30000);
}

async function switchMode(mode) {
  model.mode = mode;
  LS.set('ak.mode', mode);
  note(null);
  if (mode === 'actions') { await syncServer(true); }
  else {
    const history = await loadHistory();
    const snap = LS.get('ak.localSnap');
    if (snap) model.snap = snap;
    else { const t = SCENARIOS.normal.defaultTime; const r = runEngine({ history, state: model.localState, scenarioId: 'normal', date: bizDate(history.business.tz), time: t }); model.snap = r.snapshot; model.localState = r.state; }
    model.source = '브라우저 시뮬레이션';
    model.lastAt = hhmmss();
    render();
  }
  renderDemo();
}
/* ───────── 시작 ───────── */
async function init() {
  wire();
  renderDemo();
  if (kit.isSupported()) {
    try {
      model.reg = await kit.registerSW('./sw.js');
      kit.onMessage((m) => { if (m.type === 'alertkit:push') onPush(m.payload); else if (m.type === 'alertkit:click') onClickMsg(m); else if (m.type === 'alertkit:resubscribe') refreshPushUi(); });
    } catch (e) { console.warn('SW 등록 실패', e); }
  }
  await loadVapid();
  await switchMode(model.mode);
  await refreshPushUi();
  const q = new URLSearchParams(location.search);
  if (q.get('alert')) { history.replaceState(null, '', location.pathname); await onClickMsg({ alertId: q.get('alert'), action: q.get('fp') ? 'fp' : 'open' }); }
}
init();
