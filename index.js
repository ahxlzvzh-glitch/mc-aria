// Aria — نسخهٔ کامل و مستقل (با ورود خودکار به سرور)
// اجرا در ترموکس:  cd /sdcard/Download && npm i mineflayer && node index.js
// اجرا در گیت‌هاب:  node index.js (همون envهای قبلی bot.yml کار می‌کنن)

const mineflayer = require('mineflayer');

const HOST    = process.env.MC_HOST    || 'survivalaiai.play.hosting';
const PORT    = parseInt(process.env.MC_PORT || '25565', 10);
const NAME    = process.env.MC_NAME    || 'AriaAI';
const VERSION = process.env.MC_VERSION || '1.21.11';
const OWNER   = (process.env.OWNER_NAME || 'M4_CKV').toLowerCase();
const PASS    = process.env.MC_PASS    || '12345678';      // رمز ثبت‌نام/لاگین
const WORKER  = process.env.WORKER_URL || '';              // مثلاً https://mycoder-api.polgj595.workers.dev
const WKEY    = process.env.WORKER_TOKEN || '';            // اگه ورکر رمز داره
const MODEL   = process.env.WORKER_MODEL || 'gpt-6-luna';

let bot = null;
let authDone = false;
let authTries = 0;
let lastSay = 0;

// ——— اتصال ———
function connect() {
  console.log('اتصال به', HOST + ':' + PORT, '...');
  bot = mineflayer.createBot({
    host: HOST, port: PORT, username: NAME, version: VERSION,
    auth: 'offline',
    checkTimeoutInterval: 60 * 1000
  });

  bot.once('spawn', () => {
    console.log('وارد سرور شد:', bot.username);
    authDone = false; authTries = 0;
    startLoop();
  });

  bot.on('messagestr', onMessage);
  bot.on('chat', (username, message) => {
    if (username === bot.username) return;
    console.log('[چت]', username + ':', message);
  });

  bot.on('kicked', (r) => console.log('کیک شد:', String(r).slice(0, 300)));
  bot.on('error', (e) => console.log('خطا:', e.message));
  bot.on('end', (r) => {
    console.log('از سرور قطع شد:', r);
    setTimeout(connect, 30000);
  });
}

// ——— ورود خودکار (AuthMe و مشابه‌ها) ———
function onMessage(msg) {
  const m = String(msg || '').toLowerCase();
  try {
    if (m.includes('/register') || m.includes('register with')) {
      if (!authDone && authTries < 3) {
        authDone = true; authTries++;
        bot.chat('/register ' + PASS + ' ' + PASS);
        console.log('→ ثبت‌نام فرستاده شد');
      }
      return;
    }
    if (m.includes('/login') || m.includes('login with')) {
      if (authTries < 5) {
        authTries++;
        bot.chat('/login ' + PASS);
        console.log('→ لاگین فرستاده شد');
      }
      return;
    }
    if (m.includes('successfully logged in') || m.includes('خوش آمدید') || m.includes('welcome')) {
      authDone = true;
    }
  } catch (e) { console.log('auth خطا:', e.message); }
}

// ——— ربات ———
function startLoop() {
  setInterval(() => {                      // ضد-afk
    try { if (bot && bot.entity) bot.setControlState('jump', true); setTimeout(() => bot.setControlState('jump', false), 300); }
    catch (e) {}
  }, 60000);
}

// ——— حرف زدن ———
function say(text) {
  const now = Date.now();
  if (now - lastSay < 3000) return;        // اسپم نشه
  lastSay = now;
  try { bot.chat(String(text).slice(0, 250)); } catch (e) {}
}

// ——— مغز: AI یا جواب ساده ———
async function think(text, who) {
  if (WORKER && WKEY) {
    try {
      const r = await fetch(WORKER.replace(/\/+$/, '') + '/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + WKEY },
        body: JSON.stringify({
          model: MODEL,
          messages: [
            { role: 'system', content: 'تو آریا هستی، یک بازیکن ماینکرفت. کوتاه و فارسی جواب بده.' },
            { role: 'user', content: who + ': ' + text }
          ]
        })
      });
      const j = await r.json();
      const out = j?.choices?.[0]?.message?.content || j?.result?.response || j?.response;
      if (out) return String(out).trim().slice(0, 240);
    } catch (e) { console.log('AI خطا:', e.message); }
  }
  // جواب‌های سادهٔ محلی
  const t = text.toLowerCase();
  if (t.includes('سلام')) return 'سلام ' + who + '!';
  if (t.includes('بیا')) { follow(who); return 'اومدم ' + who; }
  if (t.includes('بای') || t.includes('خداحافظ')) return 'بای';
  return 'چیزی گفتی ' + who + '؟';
}

function follow(who) {
  try {
    const p = bot.players[who] && bot.players[who].entity;
    if (!p) return;
    const { GoalFollow } = require('mineflayer-pathfinder').goals;
    bot.pathfinder.setGoal(new GoalFollow(p, 3), true);
  } catch (e) {}
}

// ——— شنیدن چت ———
function hookChat() {
  bot.on('chat', async (username, message) => {
    if (username === bot.username) return;
    if (username.toLowerCase() !== OWNER) return;
    const out = await think(message, username);
    if (out) setTimeout(() => say(out), 1500);
  });
}

// ——— استارت ———
(async () => {
  connect();
  hookChat();
  // اگه pathfinder نصب بود، وصلش کن
  try {
    const pf = require('mineflayer-pathfinder');
    bot.loadPlugin(pf.pathfinder);
  } catch (e) { console.log('pathfinder نیست:', e.message); }
})();
