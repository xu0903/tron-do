// 共用設定與小工具（background.js 與 dashboard.js 都會載入）

// 支援的學校。要加學校：在這裡加一筆，manifest.json 的 host_permissions 也加上它的 TronClass 與登入網址。
const SCHOOLS = {
  ntou: { name: '海大', base: 'https://tronclass.ntou.edu.tw' },
  pu: { name: '靜宜', base: 'https://tronclass.pu.edu.tw' }
};

// 目前學校的 TronClass 網址；getSettings() 會依設定更新它
let TC_BASE = SCHOOLS.ntou.base;

function schoolOfUrl(url) {
  return Object.keys(SCHOOLS).find(k => String(url || '').startsWith(SCHOOLS[k].base + '/')) || null;
}

const DEFAULT_SETTINGS = {
  notifyHours: [24, 3],      // 截止前幾小時提醒
  notifyNew: true,           // 有新作業時通知
  showQuestionnaire: true,   // 清單顯示問卷
  pollMinutes: 30,           // 幾分鐘同步一次
  lifeMasterCode: '',        // LifeMaster 給的連結碼：有填就把清單上傳給手機小工具
  school: ''                 // ntou / pu；空白 = 還沒偵測到，第一次同步時自動判斷
};

// 最近幾天內出的作業標「新」
const NEW_DAYS = 3;

/** 作業出現的時間（毫秒）：開放時間與 Tron-Do 第一次看到的時間取較晚的；不知道時回傳 0 */
function addedAt(key, posted, firstSeen) {
  return Math.max((posted || {})[key] || 0, (firstSeen || {})[key] || 0);
}

function isNewTodo(key, posted, firstSeen, now = Date.now()) {
  const a = addedAt(key, posted, firstSeen);
  return a > 0 && now - a <= NEW_DAYS * 86400e3;
}

/** LifeMaster 連結碼：TRONDO1. + base64url(JSON {u: Supabase 網址, a: anon key, k: 上傳碼}) */
function parseLinkCode(code) {
  const m = String(code || '').trim().match(/^TRONDO1\.([A-Za-z0-9_-]+)$/);
  if (!m) return null;
  try {
    const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
    const j = JSON.parse(atob(b64 + '='.repeat((4 - b64.length % 4) % 4)));
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(j.u) || !j.a || !/^[0-9a-f-]{36}$/.test(j.k)) return null;
    return j;
  } catch (e) {
    return null;
  }
}

const TYPE_LABEL = {
  homework: '作業',
  exam: '測驗',
  questionnaire: '問卷',
  feedback: '回饋',
  vote: '投票',
  classroom: '課堂互動'
};

function activityUrl(t) {
  const c = `${TC_BASE}/course/${t.course_id}/learning-activity#/`;
  switch (t.type) {
    case 'exam': return `${c}exam/${t.id}`;
    case 'classroom': return `${c}classroom/${t.id}`;
    case 'questionnaire':
    case 'feedback':
    case 'vote': return `${c}${t.type}/${t.id}`;
    default: return `${c}${t.id}`;
  }
}

function courseUrl(t) {
  return `${TC_BASE}/course/${t.course_id}/content`;
}

function todoKey(t) {
  return `${t.type}:${t.id}`;
}

async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  const s = Object.assign({}, DEFAULT_SETTINGS, settings || {});
  if (SCHOOLS[s.school]) TC_BASE = SCHOOLS[s.school].base;
  return s;
}

function fmtLeft(ms) {
  if (ms <= 0) return '已截止';
  const m = Math.floor(ms / 60000);
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  if (d >= 1) return `剩 ${d} 天${h ? ' ' + h + ' 小時' : ''}`;
  if (h >= 1) return `剩 ${h} 小時${mm ? ' ' + mm + ' 分' : ''}`;
  return `剩 ${mm} 分鐘`;
}

function fmtDue(iso) {
  const d = new Date(iso);
  const w = '日一二三四五六'[d.getDay()];
  const p = n => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()}（${w}）${p(d.getHours())}:${p(d.getMinutes())}`;
}

// 換學校時要清掉的資料（上一間學校的清單、通知紀錄）
const SCHOOL_DATA_KEYS = ['todos', 'status', 'error', 'lastSync', 'lastTry', 'loginNotified', 'known', 'notified', 'hidden', 'posted', 'firstSeen'];
