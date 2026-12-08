importScripts('common.js');

const ALARM = 'tc-sync';
const DASHBOARD = chrome.runtime.getURL('dashboard.html');
let syncing = null;

// ---------- 排程 ----------
async function ensureAlarm() {
  const s = await getSettings();
  const cur = await chrome.alarms.get(ALARM);
  if (!cur || cur.periodInMinutes !== s.pollMinutes) {
    await chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: s.pollMinutes });
  }
}

chrome.runtime.onInstalled.addListener(() => { ensureAlarm(); sync(); });
chrome.runtime.onStartup.addListener(() => { ensureAlarm(); sync(); });
chrome.alarms.onAlarm.addListener(a => { if (a.name === ALARM) sync(); });

// 剛登入 TronClass（或開了 TronClass 頁面）時順便同步
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== 'complete' || !tab.url || !tab.url.startsWith(TC_BASE)) return;
  const { status, lastSync } = await chrome.storage.local.get(['status', 'lastSync']);
  if (status !== 'ok' || !lastSync || Date.now() - lastSync > 5 * 60 * 1000) sync();
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.cmd === 'sync') {
    sync().then(() => reply({ ok: true }));
    return true;
  }
  if (msg.cmd === 'settingsChanged') {
    ensureAlarm().then(updateBadge).then(() => reply({ ok: true }));
    return true;
  }
  if (msg.cmd === 'hiddenChanged') {
    updateBadge().then(pushToLifeMaster).then(() => reply({ ok: true }));
    return true;
  }
  if (msg.cmd === 'pushLifeMaster') {
    pushToLifeMaster().then(() => reply({ ok: true }));
    return true;
  }
});

// ---------- 抓資料 ----------
async function fetchTodos() {
  const r = await fetch(`${TC_BASE}/api/todos`, {
    credentials: 'include',
    headers: { Accept: 'application/json' },
    cache: 'no-store'
  });
  const ct = r.headers.get('content-type') || '';
  if (r.status === 401 || r.status === 403 || !ct.includes('json') || (r.url && !r.url.startsWith(TC_BASE))) {
    return { login: true };
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  if (!j || !Array.isArray(j.todo_list)) throw new Error('回傳格式不認得');
  return { todos: j.todo_list };
}

// 學校的 CAS 登入還有效時，走一次登入轉址就能自動換回 TronClass 的登入狀態
async function silentRelogin() {
  try {
    await fetch(`${TC_BASE}/user/index`, { credentials: 'include', cache: 'no-store' });
  } catch (e) { /* 忽略 */ }
}

function sync() {
  if (!syncing) syncing = doSync().finally(() => { syncing = null; });
  return syncing;
}

async function doSync() {
  let res;
  try {
    res = await fetchTodos();
    if (res.login) {
      await silentRelogin();
      res = await fetchTodos();
    }
  } catch (e) {
    await chrome.storage.local.set({ status: 'error', error: String(e.message || e), lastTry: Date.now() });
    await updateBadge();
    return;
  }

  if (res.login) {
    const { loginNotified } = await chrome.storage.local.get('loginNotified');
    await chrome.storage.local.set({ status: 'login', lastTry: Date.now(), loginNotified: true });
    if (!loginNotified) {
      notify('login', 'Tron-Do：TronClass 登入過期了', '點這裡重新登入，登入後作業清單會自動更新。', `${TC_BASE}/user/index`);
      await pushToLifeMaster();
    }
    await updateBadge();
    return;
  }

  const todos = res.todos;
  await chrome.storage.local.set({ todos, status: 'ok', error: '', lastSync: Date.now(), lastTry: Date.now(), loginNotified: false });
  await checkNotifications(todos);
  await updateAdded(todos);
  await updateBadge();
  await pushToLifeMaster();
}

// ---------- 什麼時候出的作業（標「新」用） ----------
// /api/todos 沒有建立時間，要另外問每一份作業的 created_at / start_time（開放時間），問過的記起來。
// 老師很早建好、最近才開放的作業，以開放時間為準；另外也記下 Tron-Do 第一次看到它的時間，取較晚的那個。
async function fetchPosted(t) {
  const url = t.type === 'exam' ? `${TC_BASE}/api/exams/${t.id}` : `${TC_BASE}/api/activities/${t.id}`;
  try {
    const r = await fetch(url, { credentials: 'include', headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) return null;
    const d = await r.json();
    const times = [d.created_at, d.start_time].filter(Boolean).map(x => new Date(x).getTime()).filter(n => !isNaN(n));
    return times.length ? Math.max(...times) : 0;
  } catch (e) {
    return null;
  }
}

async function updateAdded(todos) {
  const st = await chrome.storage.local.get(['posted', 'firstSeen', 'known']);
  const posted = st.posted || {};
  // 第一次用這個版本：之前就在清單上的不算「剛看到」
  let firstSeen = st.firstSeen;
  if (!firstSeen) {
    firstSeen = {};
    for (const k of st.known || []) firstSeen[k] = 0;
    for (const t of todos) if (!(todoKey(t) in firstSeen)) firstSeen[todoKey(t)] = 0;
  }
  const now = Date.now();
  for (const t of todos) {
    const k = todoKey(t);
    if (!(k in firstSeen)) firstSeen[k] = now;
    if (!(k in posted)) {
      const p = await fetchPosted(t);
      if (p !== null) posted[k] = p;
    }
  }
  const cur = new Set(todos.map(todoKey));
  for (const k of Object.keys(posted)) if (!cur.has(k)) delete posted[k];
  for (const k of Object.keys(firstSeen)) if (!cur.has(k)) delete firstSeen[k];
  await chrome.storage.local.set({ posted, firstSeen });
}

// ---------- 上傳到 LifeMaster（手機小工具） ----------
async function pushToLifeMaster() {
  const s = await getSettings();
  const link = parseLinkCode(s.lifeMasterCode);
  if (!link) return;
  const st = await chrome.storage.local.get(['todos', 'hidden', 'status', 'lastSync', 'posted', 'firstSeen']);
  const hidden = st.hidden || {};
  const items = (st.todos || [])
    .filter(t => !hidden[todoKey(t)] && (s.showQuestionnaire || t.type !== 'questionnaire'))
    .map(t => {
      const k = todoKey(t);
      const added = addedAt(k, st.posted, st.firstSeen);
      return { k, ty: t.type, c: t.course_name, t: String(t.title).slice(0, 120), e: t.end_time || null, a: added ? new Date(added).toISOString() : null, u: activityUrl(t) };
    })
    .sort((a, b) => (a.e ? Date.parse(a.e) : Infinity) - (b.e ? Date.parse(b.e) : Infinity))
    .slice(0, 80);
  const data = { v: 1, status: st.status === 'login' ? 'login' : 'ok', syncedAt: st.lastSync ? new Date(st.lastSync).toISOString() : null, items };
  try {
    const r = await fetch(`${link.u}/rest/v1/rpc/push_tron_widget`, {
      method: 'POST',
      headers: { apikey: link.a, Authorization: `Bearer ${link.a}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_key: link.k, p_data: data })
    });
    const ok = r.ok && (await r.json()) === true;
    await chrome.storage.local.set({ lmStatus: ok ? 'ok' : 'bad', lmLast: Date.now() });
  } catch (e) {
    await chrome.storage.local.set({ lmStatus: 'error', lmLast: Date.now() });
  }
}

// ---------- 通知 ----------
async function checkNotifications(todos) {
  const s = await getSettings();
  const st = await chrome.storage.local.get(['known', 'notified', 'hidden']);
  const firstRun = !Array.isArray(st.known);
  const known = new Set(st.known || []);
  const notified = st.notified || {};
  const hidden = st.hidden || {};
  const hours = [...s.notifyHours].filter(h => h > 0).sort((a, b) => b - a);
  const now = Date.now();
  const out = [];

  for (const t of todos) {
    const key = todoKey(t);
    if (hidden[key]) { known.add(key); continue; }
    const isNew = !firstRun && !known.has(key);
    known.add(key);
    const left = t.end_time ? new Date(t.end_time).getTime() - now : Infinity;
    const crossed = hours.filter(h => left > 0 && left <= h * 3600e3);
    const done = notified[key] || [];
    const smallest = crossed.length ? crossed[crossed.length - 1] : null;
    const due = smallest !== null && !done.includes(smallest);

    if ((isNew && s.notifyNew) || due) {
      out.push({ t, isNew: isNew && s.notifyNew, left });
    }
    if (crossed.length) notified[key] = [...new Set([...done, ...crossed])];
  }

  // 清掉已不在清單上的紀錄
  const cur = new Set(todos.map(todoKey));
  for (const k of Object.keys(notified)) if (!cur.has(k)) delete notified[k];
  const newHidden = {};
  for (const k of Object.keys(hidden)) if (cur.has(k)) newHidden[k] = hidden[k];

  await chrome.storage.local.set({ known: [...known].filter(k => cur.has(k)), notified, hidden: newHidden });

  if (out.length > 3) {
    const urgent = out.filter(o => !o.isNew).length;
    const fresh = out.filter(o => o.isNew).length;
    const parts = [];
    if (urgent) parts.push(`${urgent} 項快截止`);
    if (fresh) parts.push(`${fresh} 項新作業`);
    notify('summary', `Tron-Do：${parts.join('、')}`, out.slice(0, 4).map(o => `${o.t.course_name}｜${o.t.title}`).join('\n'), DASHBOARD);
    return;
  }
  for (const o of out) {
    const { t } = o;
    const label = TYPE_LABEL[t.type] || '待辦';
    const when = t.end_time ? `${fmtDue(t.end_time)} 截止（${fmtLeft(o.left)}）` : '沒有截止時間';
    const title = o.isNew ? `新${label}：${t.title}` : `${label}快截止：${t.title}`;
    notify(todoKey(t), title, `${t.course_name}\n${when}`, activityUrl(t), !o.isNew && o.left <= 3 * 3600e3);
  }
}

function notify(tag, title, message, url, sticky = false) {
  const id = `${tag}|${Date.now()}|${url}`;
  chrome.notifications.create(id, {
    type: 'basic',
    iconUrl: 'icons/128.png',
    title,
    message,
    priority: 2,
    requireInteraction: sticky
  });
}

chrome.notifications.onClicked.addListener(id => {
  const url = id.split('|').slice(2).join('|');
  if (url === DASHBOARD) openDashboard();
  else if (url) chrome.tabs.create({ url }).catch(() => chrome.windows.create({ url }));
  chrome.notifications.clear(id);
});

function openDashboard() {
  chrome.windows.create({ url: DASHBOARD, type: 'popup', width: 520, height: 760 });
}

// ---------- 工具列圖示上的數字 ----------
async function updateBadge() {
  const s = await getSettings();
  const { todos, status, hidden } = await chrome.storage.local.get(['todos', 'status', 'hidden']);
  if (status === 'login') {
    chrome.action.setBadgeText({ text: '!' });
    chrome.action.setBadgeBackgroundColor({ color: '#6b7280' });
    chrome.action.setTitle({ title: 'Tron-Do：TronClass 登入過期，請重新登入' });
    return;
  }
  const now = Date.now();
  const list = (todos || []).filter(t => !(hidden || {})[todoKey(t)] && (s.showQuestionnaire || t.type !== 'questionnaire'));
  const soon = list.filter(t => t.end_time && new Date(t.end_time) - now <= 3 * 86400e3);
  const urgent = soon.some(t => new Date(t.end_time) - now <= 86400e3);
  chrome.action.setBadgeText({ text: soon.length ? String(soon.length) : '' });
  chrome.action.setBadgeBackgroundColor({ color: urgent ? '#dc2626' : '#f59e0b' });
  chrome.action.setTitle({ title: `Tron-Do：共 ${list.length} 項，3 天內截止 ${soon.length} 項` });
}
