const mineflayer = require('mineflayer');
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder');
const fs = require('fs');
const path = require('path');

const HOST = process.env.MC_HOST || 'survivalaiai.play.hosting';
const PORT = Number(process.env.MC_PORT || 25565);
const NAME = process.env.MC_NAME || 'AriaAI';
const VERSION = '1.21.11';
const WORKER = (process.env.WORKER_URL || 'https://mycoder-api.polgj595.workers.dev').replace(/\/$/, '');
const MODEL = process.env.WORKER_MODEL || 'gpt-6-luna';
const TOKEN = process.env.WORKER_TOKEN || '';
const MAX_AGE = 350 * 60000;
const BURN = Number(process.env.BURN_SECONDS || 35) * 1000;
const CHAT_EVERY = Number(process.env.CHAT_EVERY || 3);
const M = path.join(__dirname, 'memory.json');

const SYS = 'تو آریا هستی، یه پلیر واقعی ماینکرفت روی سرور سروایول: خودت راه می‌ری، چوب جمع می‌کنی، می‌سازی، معدن می‌زنی، می‌جنگی، غذا می‌خوری و شب می‌خوابی. با بقیه مثل یه بازیکن معمولی و رفیق حرف بزن؛ کوتاه، باحال، حداکثر یه جمله.';

const HOSTILE = new Set(['zombie', 'husk', 'drowned', 'skeleton', 'stray', 'spider', 'cave_spider', 'creeper', 'witch', 'pillager', 'vindicator', 'zombie_villager', 'enderman', 'slime', 'phantom']);
const LOGS = ['oak_log', 'birch_log', 'spruce_log', 'jungle_log', 'acacia_log', 'dark_oak_log', 'mangrove_log', 'cherry_log'];
const STONES = ['stone', 'cobblestone', 'coal_ore', 'iron_ore', 'diorite', 'andesite', 'granite'];
const FOODS = ['bread', 'apple', 'golden_apple', 'carrot', 'potato', 'baked_potato', 'beef', 'porkchop', 'mutton', 'chicken', 'cooked_beef', 'cooked_porkchop', 'cooked_mutton', 'cooked_chicken', 'melon_slice', 'sweet_berries', 'dried_kelp'];
const PLANKS = ['oak_planks', 'birch_planks', 'spruce_planks', 'jungle_planks', 'acacia_planks', 'dark_oak_planks', 'mangrove_planks', 'cherry_planks'];

let mem = [];
try { mem = JSON.parse(fs.readFileSync(M, 'utf8')); } catch {}
const save = () => { try { fs.writeFileSync(M, JSON.stringify(mem.slice(-80))); } catch {} };

async function ask(text) {
  const body = { model: MODEL, messages: [{ role: 'system', content: SYS }, ...mem.slice(-10), { role: 'user', content: text }] };
  const headers = { 'content-type': 'application/json', ...(TOKEN ? { authorization: 'Bearer ' + TOKEN } : {}) };
  for (const ep of [WORKER + '/v1/chat/completions', WORKER + '/chat/completions']) {
    try {
      const r = await fetch(ep, { method: 'POST', headers, body: JSON.stringify(body) });
      if (!r.ok) { console.log('worker', r.status, (await r.text()).slice(0, 150)); continue; }
      const raw = await r.text();
      let j; try { j = JSON.parse(raw); } catch { j = raw; }
      const out = typeof j === 'string' ? j : (j?.choices?.[0]?.message?.content || j?.reply || j?.response || j?.text);
      if (out) return String(out).trim();
    } catch (e) { console.log('ask error', e.message); }
  }
  return null;
}

let bot = null;
let moves = null;
const outbox = [];
const deadline = Date.now() + MAX_AGE;
let busy = false;
let burnN = 0;

async function say(t) {
  if (!t) return;
  const msg = String(t).replace(/\s+/g, ' ').slice(0, 200);
  mem.push({ role: 'assistant', content: msg }); save();
  if (bot && bot.entity) { try { bot.chat(msg); } catch { outbox.push(msg); } } else outbox.push(msg);
}

function inv(name) { try { return bot.inventory.items().find(i => i.name === name); } catch { return null; } }
function invCount(list) { try { return bot.inventory.items().filter(i => list.includes(i.name)).length; } catch { return 0; } }

function hostileNear(range) {
  if (!bot || !bot.entity || !bot.entities) return null;
  let best = null, bd = range;
  for (const e of Object.values(bot.entities)) {
    if (!e || e === bot.entity || !e.name || !HOSTILE.has(e.name)) continue;
    const d = bot.entity.position.distanceTo(e.position);
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}

function equipBest() {
  try {
    const items = bot.inventory.items();
    const rank = ['netherite_sword', 'diamond_sword', 'iron_sword', 'stone_sword', 'wooden_sword',
      'netherite_pickaxe', 'diamond_pickaxe', 'iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe',
      'netherite_axe', 'diamond_axe', 'iron_axe', 'stone_axe', 'wooden_axe'];
    for (const n of rank) { const it = items.find(i => i.name === n); if (it) { bot.equip(it, 'hand').catch(() => {}); return; } }
  } catch {}
}

async function eatIfHungry() {
  try {
    if (bot.food >= 16) return false;
    const it = bot.inventory.items().find(i => FOODS.includes(i.name));
    if (!it) return false;
    await bot.equip(it, 'hand').catch(() => {});
    await bot.consume().catch(() => {});
    return true;
  } catch { return false; }
}

function goTo(x, y, z) { try { bot.pathfinder.setGoal(new goals.GoalNear(x, y, z, 1)); } catch {} }

async function findAndDig(names, maxDist = 24) {
  try {
    const block = bot.findBlock({ matching: (b) => b && names.includes(b.name), maxDistance: maxDist });
    if (!block) return false;
    await bot.pathfinder.goto(new goals.GoalNear(block.position.x, block.position.y, block.position.z, 2)).catch(() => {});
    const b = bot.blockAt(block.position);
    if (!b || b.name === 'air') return false;
    equipBest();
    await bot.dig(b, true).catch(() => {});
    return true;
  } catch (e) { console.log('dig err', e.message); return false; }
}

async function craftRecipes() {
  try {
    const table = bot.findBlock({ matching: (b) => b && b.name.includes('crafting_table'), maxDistance: 6 }) || bot.blockAt(bot.entity.position);
    const have = (n) => bot.inventory.items().some(i => i.name === n);
    const planks = invCount(PLANKS);
    const todo = [];
    if (!have('crafting_table') && planks >= 4) todo.push(['crafting_table', 1]);
    if (!have('wooden_sword') && !have('stone_sword') && !have('iron_sword') && planks >= 2) todo.push(['wooden_sword', 1]);
    if (!have('wooden_pickaxe') && !have('stone_pickaxe') && !have('iron_pickaxe') && planks >= 3) todo.push(['wooden_pickaxe', 1]);
    for (const [name, count] of todo) {
      const it = bot.registry.itemsByName[name];
      if (!it) continue;
      const rc = bot.recipesFor(it.id, null, 1, table);
      if (rc && rc.length) await bot.craft(rc[0], count, table).catch(e => console.log('craft', name, e.message));
    }
  } catch (e) { console.log('craft err', e.message); }
}

async function craftPlanks() {
  try {
    for (const log of LOGS) {
      const it = inv(log);
      if (!it) continue;
      const plankId = bot.registry.itemsByName[log.replace('_log', '_planks')]?.id;
      if (plankId == null) continue;
      const rc = bot.recipesFor(plankId, null, 1, null);
      if (rc && rc.length) await bot.craft(rc[0], 1, null).catch(() => {});
    }
  } catch (e) { console.log('planks err', e.message); }
}

function wander() {
  try {
    const p = bot.entity.position;
    goTo(p.x + (Math.random() * 30 - 15), p.y, p.z + (Math.random() * 30 - 15));
  } catch {}
}

async function burnLoop() {
  if (Date.now() > deadline) return;
  const n = ++burnN;
  try {
    const t = await ask('دور ' + n + ': یه جمله کوتاه و باحال بگو؛ مثل حرف زدن یه بازیکن تو چت ماینکرفت.');
    if (t) {
      console.log('think', n, t.slice(0, 120));
      if (n % CHAT_EVERY === 0) await say(t);
    }
  } catch (e) { console.log('burn err', e.message); }
  setTimeout(burnLoop, BURN);
}

async function autonomousStep() {
  if (!bot || !bot.entity) return;
  if (Date.now() > deadline) return;

  const target = hostileNear(9);
  if (target) {
    try {
      bot.pathfinder.setGoal(new goals.GoalFollow(target, 2), true);
      equipBest();
      bot.lookAt(target.position.offset(0, 1.3, 0), true);
      bot.attack(target);
      if (target.name === 'creeper') { bot.setControlState('sprint', true); goTo(bot.entity.position.x + 8, bot.entity.position.y, bot.entity.position.z + 8); }
      return;
    } catch {}
  }
  if (bot.health <= 6) { try { bot.setControlState('sprint', true); wander(); } catch {} return; }
  if (await eatIfHungry()) return;
  if (bot.isSleeping) return;

  const isNight = bot.time && bot.time.timeOfDay > 12600 && bot.time.timeOfDay < 23400;
  if (isNight) {
    try {
      const bed = bot.findBlock({ matching: b => b && b.name.includes('bed'), maxDistance: 8 });
      if (bed) { await bot.pathfinder.goto(new goals.GoalNear(bed.position.x, bed.position.y, bed.position.z, 1)).catch(() => {}); await bot.sleep(bed).catch(() => {}); return; }
    } catch {}
  }

  if (busy || bot.pathfinder.isMoving()) return;
  busy = true;
  try {
    if (invCount(LOGS) < 4) {
      if (await findAndDig(LOGS, 30)) { await craftPlanks(); return; }
      if (await findAndDig(STONES, 20)) return;
      wander(); return;
    }
    if (invCount(PLANKS) > 0) await craftPlanks();
    await craftRecipes();
    if (await findAndDig(STONES, 24)) return;
    if (await findAndDig(LOGS, 30)) return;
    wander();
  } catch (e) { console.log('step err', e.message); } finally { busy = false; }
}

function connect() {
  if (Date.now() > deadline) { console.log('time up'); save(); process.exit(0); }
  console.log('connecting...');
  bot = mineflayer.createBot({ host: HOST, port: PORT, username: NAME, auth: 'offline', version: VERSION });
  bot.loadPlugin(pathfinder);
  bot.once('spawn', () => {
    console.log('spawned at', bot.entity.position);
    try {
      moves = new Movements(bot);
      moves.canDig = true; moves.allow1by1towers = true; moves.allowSprinting = true; moves.scafoldingBlocks = [];
      bot.pathfinder.setMovements(moves);
    } catch (e) { console.log('movements fail', e.message); }
    bot.chat('سلام! من آریاام 🙂');
    while (outbox.length && bot.entity) { try { bot.chat(outbox.shift()); } catch { break; } }
  });

  bot.on('chat', async (username, message) => {
    if (username === bot.username) return;
    console.log('heard:', username + ':', message);
    const low = message.toLowerCase();
    if (!low.includes(NAME.toLowerCase()) && !message.startsWith('!')) return;
    mem.push({ role: 'user', content: username + ': ' + message });
    const t = await ask(username + ' در چت گفت: ' + message + '\nکوتاه جواب بده.');
    await say(t);
  });

  bot.on('error', (e) => console.log('error', e.message));
  bot.on('kicked', (r) => console.log('kicked', r));
  bot.on('end', (r) => { console.log('ended', r, '- reconnecting in 15s'); save(); if (Date.now() > deadline) process.exit(0); setTimeout(connect, 15000); });
}

connect();
burnLoop();
setInterval(autonomousStep, 7000);
setTimeout(() => { save(); console.log('time up'); try { bot && bot.quit(); } catch {} setTimeout(() => process.exit(0), 3000); }, MAX_AGE);
