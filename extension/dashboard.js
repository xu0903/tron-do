const isPopup = new URLSearchParams(location.search).has('popup');
if (isPopup) document.body.classList.add('popup');

const $ = id => document.getElementById(id);
let courseFilter = null;
let showHidden = false;

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const k of kids) if (k != null) e.append(k);
  return e;
}

function groupOf(t, now) {
  if (!t.end_time) return 6;
  const due = new Date(t.end_time);
  if (due - now <= 0) return 0;
  const day = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(due) - day(new Date(now))) / 86400e3);
  if (diff <= 0) return 1;
  if (diff === 1) return 2;
  if (diff <= 7) return 3;
  return 4;
}
const GROUP_NAME = ['已截止', '今天截止', '明天截止', '七天內', '之後', '', '沒有截止時間'];
const GROUP_EN = ['Overdue', 'Today', 'Tomorrow', 'This week', 'Later', '', 'No deadline'];

function urgency(t, now) {
  if (!t.end_time) return '';
  const left = new Date(t.end_time) - now;
  if (left <= 0) return 'overdue';
  if (left <= 86400e3) return 'u1';
  if (left <= 3 * 86400e3) return 'u2';
  if (left <= 7 * 86400e3) return 'u3';
  return 'u4';
}

function dateCol(t) {
  if (!t.end_time) return el('div', { class: 'date' }, el('b', {}, '—'), el('small', {}, '無期限'));
  const d = new Date(t.end_time);
  const p = n => String(n).padStart(2, '0');
  return el('div', { class: 'date' },
    el('b', {}, `${d.getMonth() + 1}/${d.getDate()}`),
    el('small', {}, `週${'日一二三四五六'[d.getDay()]} ${p(d.getHours())}:${p(d.getMinutes())}`));
}

function itemView(t, now, hidden, st = {}) {
  const key = todoKey(t);
  const fresh = isNewTodo(key, st.posted, st.firstSeen, now);
  const isHidden = !!hidden[key];
  const left = t.end_time ? new Date(t.end_time) - now : null;
  return el('article', { class: `item ${urgency(t, now)} ${isHidden ? 'is-hidden' : ''}` },
    dateCol(t),
    el('div', { class: 'body' },
      el('a', { class: 'title', href: activityUrl(t), target: '_blank', title: '打開這份作業' }, t.title),
      el('div', { class: 'meta' },
        el('a', { class: 'course', href: courseUrl(t), target: '_blank', title: '打開課程頁面' }, t.course_name),
        fresh ? el('span', { class: 'tag new', title: `${NEW_DAYS} 天內新出的` }, '新') : null,
        el('span', { class: `tag ${t.type}` }, TYPE_LABEL[t.type] || t.type),
        left !== null ? el('span', { class: 'left' }, fmtLeft(left)) : null
      )
    ),
    el('button', {
      class: 'hide', title: isHidden ? '放回清單' : '從清單隱藏（不再通知）',
      onclick: () => toggleHidden(key, t.end_time)
    }, isHidden ? '還原' : '隱藏')
  );
}

async function toggleHidden(key, end) {
  const { hidden = {} } = await chrome.storage.local.get('hidden');
  if (hidden[key]) delete hidden[key]; else hidden[key] = end || true;
  await chrome.storage.local.set({ hidden });
  chrome.runtime.sendMessage({ cmd: 'hiddenChanged' });
}

async function render() {
  const s = await getSettings();
  const st = await chrome.storage.local.get(['todos', 'status', 'error', 'lastSync', 'hidden', 'posted', 'firstSeen', 'lmStatus', 'lmLast']);
  const todos = st.todos || [];
  const hidden = st.hidden || {};
  const now = Date.now();

  // 狀態列
  const banner = $('banner');
  banner.hidden = true; banner.className = ''; banner.textContent = '';
  $('seriesLabel').textContent = `${SCHOOLS[s.school] ? SCHOOLS[s.school].name + ' ' : ''}TronClass 作業清單`;
  if ($('school').value !== s.school) $('school').value = s.school;
  if (st.status === 'school') {
    banner.hidden = false;
    banner.append('請先登入你學校的 TronClass，登入後清單會自動出現。',
      ...Object.values(SCHOOLS).map(sc =>
        el('button', { onclick: () => chrome.tabs.create({ url: `${sc.base}/user/index` }) }, `登入${sc.name}`)));
  } else if (st.status === 'login') {
    banner.hidden = false;
    banner.append('TronClass 登入過期了，登入後清單會自動更新。',
      el('button', { onclick: () => chrome.tabs.create({ url: `${TC_BASE}/user/index` }) }, '前往登入'));
  } else if (st.status === 'error') {
    banner.hidden = false; banner.className = 'err';
    banner.append(`更新失敗：${st.error || '連不上 TronClass'}（下面是上次的資料）`);
  }

  $('synced').textContent = st.lastSync ? `更新於 ${ago(now - st.lastSync)}` : '';
  renderLinkStatus(st, now);

  const visible = todos.filter(t => s.showQuestionnaire || t.type !== 'questionnaire');
  const active = visible.filter(t => !hidden[todoKey(t)]);

  // 課程篩選
  const courses = [...new Map(active.map(t => [t.course_id, t.course_name])).entries()];
  if (courseFilter && !courses.some(([id]) => id === courseFilter)) courseFilter = null;
  const chips = $('courses');
  chips.textContent = '';
  if (courses.length > 1) {
    chips.append(el('a', { href: '#', class: courseFilter ? '' : 'on', onclick: e => { e.preventDefault(); courseFilter = null; render(); } }, '全部'));
    for (const [id, name] of courses) {
      const n = active.filter(t => t.course_id === id).length;
      chips.append(el('a', { href: '#', class: courseFilter === id ? 'on' : '', onclick: e => { e.preventDefault(); courseFilter = id; render(); } }, name, el('sup', {}, String(n))));
    }
  }

  const shown = active.filter(t => !courseFilter || t.course_id === courseFilter);
  const soon = shown.filter(t => t.end_time && new Date(t.end_time) - now <= 3 * 86400e3 && new Date(t.end_time) > now).length;
  $('count').textContent = String(shown.length).padStart(2, '0');
  const fresh = shown.filter(t => isNewTodo(todoKey(t), st.posted, st.firstSeen, now)).length;
  $('summary').textContent = [soon ? `3 天內截止 ${soon} 項` : '', fresh ? `新出 ${fresh} 項` : ''].filter(Boolean).join('・') || '件待辦';

  // 清單
  const list = $('list');
  list.textContent = '';
  if (!st.lastSync && st.status !== 'ok') {
    if (st.status !== 'login' && st.status !== 'school') list.append(el('div', { class: 'empty' }, el('b', {}, 'Loading'), '正在讀取 TronClass…'));
  } else if (!shown.length) {
    list.append(el('div', { class: 'empty' }, el('b', {}, 'All clear'), '目前沒有待辦作業'));
  } else {
    const sorted = [...shown].sort((a, b) =>
      (a.end_time ? new Date(a.end_time) : Infinity) - (b.end_time ? new Date(b.end_time) : Infinity));
    const groups = new Map();
    for (const t of sorted) {
      const g = groupOf(t, now);
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(t);
    }
    for (const g of [...groups.keys()].sort((a, b) => a - b)) {
      const items = groups.get(g);
      list.append(el('section', { class: `group g${g}` },
        el('h2', {},
          el('span', { class: 'label' }, GROUP_EN[g]),
          el('span', { class: 'gname' }, GROUP_NAME[g]),
          el('span', { class: 'n' }, String(items.length).padStart(2, '0'))),
        ...items.map(t => itemView(t, now, hidden, st))));
    }
  }

  // 已隱藏
  const hid = visible.filter(t => hidden[todoKey(t)] && (!courseFilter || t.course_id === courseFilter));
  const hb = $('hiddenBox');
  hb.textContent = '';
  if (hid.length) {
    hb.append(`已隱藏 ${hid.length} 項 `,
      el('button', { onclick: () => { showHidden = !showHidden; render(); } }, showHidden ? '收起' : '顯示'));
    if (showHidden) hb.append(el('div', { style: 'margin-top:8px' }, ...hid.map(t => itemView(t, now, hidden, st))));
  }
}

function ago(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return '剛剛';
  if (m < 60) return `${m} 分鐘前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小時前`;
  return `${Math.floor(h / 24)} 天前`;
}

async function refresh() {
  const b = $('refresh');
  b.disabled = true; b.textContent = '更新中';
  try { await chrome.runtime.sendMessage({ cmd: 'sync' }); } catch (e) { /* 忽略 */ }
  b.disabled = false; b.textContent = '更新';
  render();
}

// ---------- 設定 ----------
async function loadSettingsUI() {
  const s = await getSettings();
  document.querySelectorAll('#settings input[data-h]').forEach(cb => {
    cb.checked = s.notifyHours.includes(Number(cb.dataset.h));
  });
  $('notifyNew').checked = s.notifyNew;
  $('showQuestionnaire').checked = s.showQuestionnaire;
  $('pollMinutes').value = String(s.pollMinutes);
  $('lifeMasterCode').value = s.lifeMasterCode || '';
  $('school').value = s.school;
  $('version').textContent = `Tron-Do v${chrome.runtime.getManifest().version}`;
}

function renderLinkStatus(st, now) {
  const s = $('lifeMasterCode').value.trim();
  const box = $('lmStatus');
  if (!s) box.textContent = '還沒連線。到 LifeMaster「待辦／備忘 → 備忘 → 放到主畫面」複製連結碼貼在這裡。';
  else if (!parseLinkCode(s)) box.textContent = '連結碼格式不對，請重新複製。';
  else if (st.lmStatus === 'ok') box.textContent = `已連線，${ago(now - st.lmLast)}上傳到手機小工具。`;
  else if (st.lmStatus === 'bad') box.textContent = '連結碼失效了（可能在 LifeMaster 換過或中斷連線），請重新複製。';
  else if (st.lmStatus === 'error') box.textContent = '上傳失敗（網路問題），下次更新時會再試。';
  else box.textContent = '連結碼已填，下次更新時上傳。';
}

async function saveSettings(e) {
  if (e && e.target && e.target.id === 'school') {
    // 換學校交給背景處理（會清掉上一間學校的清單再重新抓）
    await chrome.runtime.sendMessage({ cmd: 'setSchool', school: e.target.value });
    return;
  }
  const notifyHours = [...document.querySelectorAll('#settings input[data-h]')]
    .filter(cb => cb.checked).map(cb => Number(cb.dataset.h));
  const settings = {
    school: (await getSettings()).school,
    notifyHours,
    notifyNew: $('notifyNew').checked,
    showQuestionnaire: $('showQuestionnaire').checked,
    pollMinutes: Number($('pollMinutes').value),
    lifeMasterCode: $('lifeMasterCode').value.trim()
  };
  const before = await getSettings();
  await chrome.storage.local.set({ settings });
  chrome.runtime.sendMessage({ cmd: 'settingsChanged' });
  if (before.lifeMasterCode !== settings.lifeMasterCode || before.showQuestionnaire !== settings.showQuestionnaire) {
    await chrome.storage.local.remove('lmStatus');
    chrome.runtime.sendMessage({ cmd: 'pushLifeMaster' });
  }
}

$('settings').addEventListener('change', saveSettings);
$('toggleSettings').onclick = () => { $('settings').hidden = !$('settings').hidden; };
$('refresh').onclick = refresh;
$('openWindow').onclick = () => {
  chrome.windows.create({ url: chrome.runtime.getURL('dashboard.html'), type: 'popup', width: 520, height: 760 });
  window.close();
};

chrome.storage.onChanged.addListener(() => render());
setInterval(render, 30000);

(async () => {
  await loadSettingsUI();
  await render();
  const { lastSync, status } = await chrome.storage.local.get(['lastSync', 'status']);
  if (status !== 'ok' || !lastSync || Date.now() - lastSync > 5 * 60 * 1000) refresh();
})();
