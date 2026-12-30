// Aria — v2: reconnect سالم، حافظه، حلقهٔ مغز، MAX_MINUTES، لاگین امن
// env: MC_HOST MC_PORT MC_NAME MC_VERSION MC_PASS OWNER_NAME WORKER_URL WORKER_TOKEN WORKER_MODEL MAX_MINUTES

const mineflayer = require('mineflayer');
const fs = require('fs');
const path = require('path');

const HOST    = process.env.MC_HOST || 'survivalaiai.play.hosting';
const PORT    = parseInt(process.env.MC_PORT || '25565', 10);
const NAME    = process.env.MC_NAME || 'AriaAI';
const VERSION = process.env.MC_VERSION || '1.21.11';
const OWNER   = (process.env.OWNER_NAME || 'M4_CKV').toLowerCase();
const PASS    = process.env.MC_PASS || '';
const WORKER  = (process.env.WORKER_URL || '').replace(/\/+$/, '');
const WKEY    = process.env.WORKER_TOKEN || '';
const MODEL   = process.env.WORKER_MODEL || 'gpt-6-luna';
const MAX_MINUTES = parseInt(process.env.MAX_MINUTES || '0', 10);

const MEMORY_FILE = path.join(__dirname, 'knowledge', 'learned.json');

let bot = null;
let intervals = [];
let lastSay = 0;
let lastAuth = 0;
let authDone = false;
let authTries = 0;
let shuttingDown = false;
let chatHistory = [];
let memory = { notes: [], goals: [], lastMessages: [], lastSeen: null };
let deadline = 0;

// ——— حافظه ———
function loadMemory() {
  try {
    fs.mkdirSync(path.dirname(MEMORY_FILE), { recursive: true });
    if (fs.existsSync(MEMORY_FILE)) {
      const j = JSON.parse(fs.readFileSync(MEMORY_FILE, 'utf8'));
      if (j && typeof j === 'object') memory = Object.assign(memory, j);
    }
  } catch (e) { console.log('خواندن حافظه خطا:', e.message); }
}

function saveMemory() {
  try {
    fs.mkdirSync(path.dirname(MEMORY_FILE), { recursive: true });
    memory.lastSeen = new Date().toISOString();
    memory.lastMessages = chatHistory.slice(-20);
    fs.writeFileSync(MEMORY_FILE, JSON.stringify(memory, null, 2));
  } catch (e) { console.log('ذخیرهٔ حافظه خطا:', e.message); }
}

// ——— اتصال ———
function connect() {
  if (shuttingDown) return;
  console.log('اتصال به', HOST + ':' + PORT, '...');
  bot = mineflayer.createBot({
    host: HOST, port: PORT, username: NAME, version: VERSION,
    auth: 'offline', checkTimeoutInterval: 60 * 1000
  });

  try {
    const pf = require('mineflayer-pathfinder');
    bot.loadPlugin(pf.pathfinder);
  } catch (e) { console.log('pathfinder نیست:', e.message); }

  bot.once('spawn', () => {
    console.log('وارد سرور شد:', bot.username);
    authDone = false; authTries = 0;
    saveMemory();
    startLoops();
  });

  bot.on('messagestr', onMessage);
  bot.on('chat', onChat);
  bot.on('kicked', (r) => console.log('کیک شد:', String(r).slice(0, 300)));
  bot.on('error', (e) => console.log('خطا:', e.message));
  bot.on('end', (r) => {
    console.log('از سرور قطع شد:', r);
    stopLoops();
    saveMemory();
    bot = null;
    if (!shuttingDown) setTimeout(connect, 30000);
  });
}

// ——— ورود خودکار ———
function onMessage(msg) {
  const m = String(msg || '').toLowerCase();
  const now = Date.now();
  if (now - lastAuth < 2500) return;

  try {
    if (m.includes('/register') || m.includes('register with') || m.includes('ثبت نام') || m.includes('ثبت‌نام')) {
      if (!authDone && authTries < 3) {
        if (!PASS) { console.log('MC_PASS نیست؛ ثبت‌نام رد شد'); return; }
        lastAuth = now; authTries++;
        bot.chat('/register ' + PASS + ' ' + PASS);
        console.log('→ ثبت‌نام فرستاده شد');
      }
      return;
    }
    if (m.includes('/login') || m.includes('login with') || m.includes('/l ')) {
      if (authTries < 5) {
        if (!PASS) { console.log('MC_PASS نیست؛ لاگین رد شد'); return; }
        lastAuth = now; authTries++;
        bot.chat('/login ' + PASS);
        console.log('→ لاگین فرستاده شد');
      }
      return;
    }
    if (m.includes('successfully logged in') || m.includes('logged in') || m.includes('خوش آمدید') || m.includes('welcome')) {
      authDone = true;
    }
  } catch (e) { console.log('auth خطا:', e.message); }
}

// ——— حلقه‌های پس‌زمینه ———
function startLoops() {
  stopLoops();
  intervals.push(setInterval(antiAfk, 60000));
  intervals.push(setInterval(() => brainTick().catch(e => console.log('مغز خطا:', e.message)), 25000));
  intervals.push(setInterval(saveMemory, 30000));
  intervals.push(setInterval(checkDeadline, 5000));
}

function stopLoops() {
  for (const i of intervals) clearInterval(i);
  intervals = [];
}

function antiAfk() {
  try {
    if (!bot || !bot.entity) return;
    bot.setControlState('jump', true);
    setTimeout(() => { try { if (bot) bot.setControlState('jump', false); } catch (e) {} }, 300);
  } catch (e) {}
}

function checkDeadline() {
  if (MAX_MINUTES > 0 && Date.now() >= deadline) shutdown('زمان MAX_MINUTES تمام شد');
}

function shutdown(reason) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('خروج:', reason);
  saveMemory();
  stopLoops();
  try { if (bot) bot.quit(); } catch (e) {}
  setTimeout(() => process.exit(0), 2000);
}

// ——— حرف زدن ———
function say(text) {
  const now = Date.now();
  if (now - lastSay < 800) return;
  lastSay = now;
  try { if (bot) bot.chat(String(text).slice(0, 250)); } catch (e) {}
}

// ——— چت ———
function onChat(username, message) {
  if (!bot || username === bot.username) return;
  const text = String(message || '').trim();
  if (!text) return;

  chatHistory.push(username + ': ' + text);
  if (chatHistory.length > 20) chatHistory.shift();

  const lower = text.toLowerCase();
  const isOwner = username.toLowerCase() === OWNER;
  const called = lower.includes('aria') || text.includes('آریا');

  if (!isOwner && !called) return;

  if (called && !isOwner) {
    setTimeout(() => say('سلام ' + username + '!'), 250);
    return;
  }

  think(text, username).then(out => { if (out) setTimeout(() => say(out), 400); });
}

// ——— مغز: مدل یا جواب محلی ———
async function askModel(systemPrompt, userPrompt) {
  if (!WORKER || !WKEY) return null;
  try {
    const r = await fetch(WORKER + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + WKEY },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      }),
      signal: AbortSignal.timeout(15000)
    });
    if (!r.ok) { console.log('AI HTTP', r.status); return null; }
    const j = await r.json();
    const out = j?.choices?.[0]?.message?.content || j?.result?.response || j?.response;
    return out ? String(out).trim() : null;
  } catch (e) { console.log('AI خطا:', e.message); return null; }
}

async function think(text, who) {
  const out = await askModel('تو آریا هستی، یک بازیکن ماینکرفت. کوتاه، طبیعی و فارسی جواب بده.', who + ': ' + text);
  if (out) return out.slice(0, 240);

  const t = text.toLowerCase();
  if (t.includes('سلام')) return 'سلام ' + who + '!';
  if (t.includes('بیا')) { follow(who); return 'اومدم ' + who; }
  if (t.includes('بای') || t.includes('خداحافظ')) return 'بای';
  return 'چیزی گفتی ' + who + '؟';
}

function follow(who) {
  try {
    if (!bot || !bot.pathfinder) return false;
    const key = Object.keys(bot.players).find(n => n.toLowerCase() === who.toLowerCase());
    const p = key ? bot.players[key].entity : null;
    if (!p) return false;
    const { GoalFollow } = require('mineflayer-pathfinder').goals;
    bot.pathfinder.setGoal(new GoalFollow(p, 3), true);
    return true;
  } catch (e) { return false; }
}

// ——— حلقهٔ تصمیم (هر ۲۵ ثانیه) ———
function buildStatus() {
  const pos = bot.entity.position;
  const players = Object.keys(bot.players)
    .filter(n => n !== bot.username)
    .map(n => {
      const e = bot.players[n].entity;
      return e ? n + ' (' + e.position.distanceTo(pos).toFixed(1) + 'm)' : n;
    })
    .slice(0, 10);

  return [
    'موقعیت: ' + pos.x.toFixed(1) + ',' + pos.y.toFixed(1) + ',' + pos.z.toFixed(1),
    'سلامتی: ' + Math.round(bot.health) + '/20 · گرسنگی: ' + Math.round(bot.food) + '/20',
    'بازیکن‌های نزدیک: ' + (players.join(', ') || 'هیچ‌کس'),
    'پیام‌های اخیر: ' + (chatHistory.slice(-6).join(' | ') || 'هیچ')
  ].join('\n');
}

async function brainTick() {
  if (!bot || !bot.entity || shuttingDown) return;
  const status = buildStatus();

  if (WORKER && WKEY) {
    const out = await askModel(
      'تو مغز ربات ماینکرفت «آریا» هستی. بر اساس وضعیت یک تصمیم بگیر و فقط JSON بده: ' +
      '{"action":"say|follow|move|explore|idle","target":"نام بازیکن یا مختصات x y z","message":"جملهٔ کوتاه فارسی"}.',
      status
    );
    if (out) return runAction(out);
  }

  localExplore();
}

function runAction(raw) {
  let a = null;
  try {
    const m = raw.match(/\{[\s\S]*\}/);
    a = JSON.parse(m ? m[0] : raw);
  } catch (e) { a = null; }

  if (!a || typeof a !== 'object') { say(raw.slice(0, 200)); return; }

  const action = String(a.action || 'idle').toLowerCase();
  if (action === 'say' && a.message) say(a.message);
  else if (action === 'follow' && a.target) follow(a.target);
  else if (action === 'move' || action === 'explore') explore(a.target);
  else if (action === 'idle' && a.message) say(a.message);
}

function explore(target) {
  try {
    if (!bot || !bot.pathfinder) return;
    const { GoalNear } = require('mineflayer-pathfinder').goals;
    let x, y, z;
    if (typeof target === 'string') {
      const p = target.split(/[ ,]+/).map(Number).filter(n => !isNaN(n));
      if (p.length >= 3) { x = p[0]; y = p[1]; z = p[2]; }
    }
    if (x === undefined) {
      const base = bot.entity.position;
      x = base.x + Math.round((Math.random() - 0.5) * 40);
      z = base.z + Math.round((Math.random() - 0.5) * 40);
      y = base.y;
    }
    bot.pathfinder.setGoal(new GoalNear(Math.round(x), Math.round(y), Math.round(z), 2));
  } catch (e) {}
}

function localExplore() {
  if (bot && bot.pathfinder) explore();
}

// ——— استارت ———
(async () => {
  loadMemory();
  if (MAX_MINUTES > 0) deadline = Date.now() + (MAX_MINUTES * 60 - 40) * 1000;
  if (!PASS) console.log('هشدار: MC_PASS خالی است؛ ورود خودکار کار نمی‌کند.');
  connect();
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
})();
