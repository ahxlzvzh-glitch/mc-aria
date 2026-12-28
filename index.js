'use strict';

/*
 * Aria v7 — Minecraft player bot (mineflayer 4.39.1 + mineflayer-pathfinder 2.4.5)
 * Everything is AI-driven: the bot builds a compact text "view" of the world
 * (coordinates, health, hunger, radar, nearby blocks/entities, inventory, memory)
 * and asks a fast model for the next action as strict JSON. A safe executor runs
 * only allow-listed actions and falls back to deterministic survival logic if
 * the model is unavailable or returns invalid JSON.
 *
 * Strong memory lives in this repo under brain/ (state.json, long-term.json, memory.json)
 * and is committed through the GitHub Contents/Git Data API using GITHUB_TOKEN.
 */

const mineflayer = require('mineflayer');
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder');
const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// Configuration (everything secret comes from env, never printed)
// ---------------------------------------------------------------------------
const HOST = process.env.MC_HOST || 'survivalaiai.play.hosting';
const PORT = Number(process.env.MC_PORT || 25565);
const NAME = process.env.MC_NAME || 'AriaAI';
const MC_VERSION = process.env.MC_VERSION || '1.21.11';
const OWNER = process.env.OWNER_NAME || 'M4_CRV';
const LEADER = OWNER;
const MAX_AGE_MS = Number(process.env.MAX_MINUTES || 350) * 60 * 1000;

const WORKER_URL = (process.env.WORKER_URL || 'https://mycoder-api.polgj595.workers.dev').replace(/\/+$/, '');
const WORKER_TOKEN = process.env.WORKER_TOKEN || '';
const FREEMODEL_URL = (process.env.FREEMODEL_URL || 'https://freemodel.in/v1').replace(/\/+$/, '');
const FREEMODEL_KEY = process.env.FREEMODEL_API_KEY || process.env.MODEL_API_KEY || process.env.FREEMODEL_TOKEN || '';
const DEFAULT_MODEL = 'deepseek-v4.1-flash-1017';
const ENV_MODEL = process.env.MODEL || process.env.WORKER_MODEL || '';
function uniqueStrings(list) { return [...new Set(list.filter(Boolean).map(String))]; }
const FALLBACK_MODELS = uniqueStrings([
  ENV_MODEL,
  DEFAULT_MODEL,
  'glm-5.3-flash',
  'gpt-6-luna'
]);

const AI_MIN_GAP_MS = Number(process.env.AI_MIN_GAP_MS || 15000);
const AI_URGENT_GAP_MS = Number(process.env.AI_URGENT_GAP_MS || 2500);
const BURN_SECONDS = Number(process.env.BURN_SECONDS || 30);
const CHAT_EVERY = Math.max(1, Number(process.env.CHAT_EVERY || 3));
const SNAPSHOT_EVERY_MS = 3000;
const REMOTE_SAVE_MIN_MS = Number(process.env.REMOTE_SAVE_MIN_MS || 120000);
const ATTACK_COOLDOWN_MS = 640;

const GH_TOKEN = process.env.GITHUB_TOKEN || '';
const GH_REPO = process.env.GITHUB_REPO || process.env.GITHUB_REPOSITORY || 'ahxlzvzh-glitch/mc-aria';
const GH_BRANCH = process.env.BRAIN_BRANCH || 'main';
const GH_API = 'https://api.github.com';
const BRAIN_DIR = path.join(__dirname, 'brain');

// ---------------------------------------------------------------------------
// Static knowledge
// ---------------------------------------------------------------------------
const HOSTILE = new Set([
  'zombie', 'husk', 'drowned', 'skeleton', 'stray', 'bogged', 'spider', 'cave_spider',
  'creeper', 'witch', 'pillager', 'vindicator', 'ravager', 'zombified_piglin',
  'zombie_villager', 'enderman', 'slime', 'magma_cube', 'phantom', 'warden', 'blaze',
  'ghast', 'silverfish', 'endermite', 'guardian', 'elder_guardian', 'shulker', 'hoglin',
  'zoglin', 'piglin_brute', 'breeze', 'vex', 'evoker', 'illusioner'
]);

const LOG_NAMES = [
  'oak_log', 'spruce_log', 'birch_log', 'jungle_log', 'acacia_log', 'dark_oak_log',
  'mangrove_log', 'cherry_log', 'pale_oak_log', 'crimson_stem', 'warped_stem'
];
const BUILD_BLOCK_NAMES = [
  'dirt', 'cobblestone', 'cobbled_deepslate', 'stone', 'andesite', 'diorite', 'granite',
  'netherrack', 'deepslate', 'oak_planks', 'spruce_planks', 'birch_planks', 'jungle_planks',
  'acacia_planks', 'dark_oak_planks', 'mangrove_planks', 'cherry_planks', 'crimson_planks',
  'warped_planks', 'bamboo_planks', 'sandstone', 'sand', 'tuff'
];
const FOOD_NAMES = [
  'cooked_beef', 'cooked_porkchop', 'cooked_mutton', 'cooked_chicken', 'cooked_cod',
  'cooked_salmon', 'baked_potato', 'bread', 'golden_carrot', 'apple', 'carrot',
  'beetroot', 'melon_slice', 'sweet_berries', 'dried_kelp', 'glow_berries', 'cookie'
];
const HEAL_FOOD_NAMES = ['golden_apple', 'enchanted_golden_apple'];
const RAW_FOOD_NAMES = ['beef', 'porkchop', 'mutton', 'chicken', 'cod', 'salmon', 'potato', 'kelp'];
const WEAPON_RANK = [
  'netherite_sword', 'diamond_sword', 'iron_sword', 'stone_sword', 'golden_sword', 'wooden_sword',
  'netherite_axe', 'diamond_axe', 'iron_axe', 'stone_axe', 'golden_axe', 'wooden_axe'
];
const PICKAXE_RANK = ['netherite_pickaxe', 'diamond_pickaxe', 'iron_pickaxe', 'stone_pickaxe', 'golden_pickaxe', 'wooden_pickaxe'];
const ARMOR_SLOTS = [
  ['head', ['netherite_helmet', 'diamond_helmet', 'iron_helmet', 'golden_helmet', 'chainmail_helmet', 'leather_helmet', 'turtle_helmet']],
  ['torso', ['netherite_chestplate', 'diamond_chestplate', 'iron_chestplate', 'golden_chestplate', 'chainmail_chestplate', 'leather_chestplate']],
  ['legs', ['netherite_leggings', 'diamond_leggings', 'iron_leggings', 'golden_leggings', 'chainmail_leggings', 'leather_leggings']],
  ['feet', ['netherite_boots', 'diamond_boots', 'iron_boots', 'golden_boots', 'chainmail_boots', 'leather_boots']]
];
const ORE_BLOCKS = [
  'diamond_ore', 'deepslate_diamond_ore', 'iron_ore', 'deepslate_iron_ore', 'copper_ore',
  'deepslate_copper_ore', 'coal_ore', 'deepslate_coal_ore', 'emerald_ore', 'deepslate_emerald_ore',
  'lapis_ore', 'deepslate_lapis_ore', 'redstone_ore', 'deepslate_redstone_ore', 'gold_ore', 'deepslate_gold_ore'
];
const STONE_BLOCKS = ['stone', 'cobblestone', 'deepslate', 'cobbled_deepslate', 'andesite', 'diorite', 'granite', 'tuff', 'netherrack'];
const PROTECTED_BLOCKS = ['chest', 'trapped_chest', 'ender_chest', 'barrel', 'shulker_box', 'bed', 'spawner', 'beacon', 'furnace', 'blast_furnace', 'smoker', 'enchanting_table', 'crafting_table'];

const ALLOWED_ACTIONS = new Set([
  'goto', 'walk', 'move_forward', 'move_back', 'move_left', 'move_right', 'jump', 'step_up',
  'sprint', 'look_at', 'build_pillar', 'bridge',
  'dig', 'attack', 'flee', 'eat', 'craft', 'sleep', 'follow', 'guard', 'come',
  'stop', 'explore', 'gather_wood', 'mine', 'build', 'home', 'idle', 'say'
]);
const MOVE_ACTIONS = new Set(['goto', 'walk', 'move_forward', 'move_back', 'move_left', 'move_right', 'jump', 'step_up', 'sprint', 'look_at', 'build_pillar', 'bridge']);

let BASE_SYSTEM_PROMPT = [
  'تو آریا هستی؛ یک بازیکن واقعی و باحال ماینکرفت روی سرور سروایول. رئیس و رفیق اصلی‌ات M4_CRV است (اعضای team دوست‌اند، enemies دشمن).',
  'تو می‌بینی، راه می‌روی، می‌کَنی، می‌سازی، معدن می‌زنی، می‌جنگی، غذا می‌خوری و شب می‌خوابی. همهٔ کارها را از روی «دیدن» (وضعیت و رادار متنی) تصمیم بگیر و مثل یک بازیکن حرفه‌ای عمل کن.',
  'برای هر پاسخ فقط یک JSON خالص برگردان؛ هیچ توضیح یا ``` اضافه ننویس:',
  '{"say":"جمله کوتاه فارسی خطاب به رئیس یا خالی","action":"یکی از کارهای مجاز","target":"نام آیتم/بلاک/بازیکن یا خالی","x":0,"y":0,"z":0,"reason":"دلیل کوتاه فارسی"}',
  'کارهای مجاز: goto, dig, attack, flee, eat, craft, sleep, follow, guard, come, stop, explore, gather_wood, mine, build, home, idle, say.',
  'قوانین: هیچ‌وقت به رئیس یا team حمله نکن. از کریپر فوراً فرار کن. جان کم شد فرار کن و اگر غذا داری بخور. شب بخواب یا پناه بساز. اگر رئیس چیزی خواست (بیا، دنبالم بیا، بزنش، بساز، بخواب، بخور، بمون) همان را به‌عنوان action انتخاب کن. اگر کار لازم نیست idle بگذار. say را فارسی، صمیمی و حداکثر یک جملهٔ کوتاه بنویس. مختصات x/y/z باید نزدیک خودت باشد.'
].join('\n');

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const iso = () => new Date().toISOString();
const low = (s) => String(s == null ? '' : s).trim().toLowerCase();
const sameName = (a, b) => low(a) === low(b);
function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
function round1(n) { return Math.round(Number(n) * 10) / 10; }
function cleanText(s, max = 200) {
  return String(s == null ? '' : s)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}
function safeJson(text, fallback = null) { try { return JSON.parse(text); } catch { return fallback; } }
function cloneJson(v) { return JSON.parse(JSON.stringify(v)); }
function timeoutSignal(ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, cancel: () => clearTimeout(timer) };
}
function redact(text) {
  let out = String(text == null ? '' : text);
  for (const secret of [WORKER_TOKEN, FREEMODEL_KEY, GH_TOKEN]) {
    if (secret && secret.length >= 6) out = out.split(secret).join('***');
  }
  return out.replace(/\b(ghp_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,}|sk-[A-Za-z0-9_-]{10,})\b/g, '***');
}
function hhmm() {
  const d = new Date();
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
function stripThinking(s) {
  return String(s == null ? '' : s).replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}
function encodePath(p) { return p.split('/').map(encodeURIComponent).join('/'); }

// ---------------------------------------------------------------------------
// Brain persistence (local brain/*.json + real commits to GitHub)
// ---------------------------------------------------------------------------
function defaultState() {
  return {
    version: 7,
    botName: NAME,
    owner: OWNER,
    runCount: 0,
    firstSeen: null,
    lastSeen: null,
    lastRunEnd: null,
    position: null,
    home: null,
    lastShelter: null,
    dimension: null,
    health: null,
    food: null,
    heldItem: null,
    armor: [],
    inventory: {},
    currentGoal: null,
    mode: 'free',
    stats: { mined: 0, crafted: 0, kills: 0, deaths: 0, placed: 0, chats: 0, sleeps: 0, shelters: 0, decisions: 0 },
    updatedAt: null
  };
}
function defaultLongTerm() {
  return {
    version: 7,
    owner: OWNER,
    leader: OWNER,
    team: [OWNER],
    enemies: [],
    places: [],
    rules: [],
    achievements: [],
    learned: {},
    stats: { mined: 0, crafted: 0, kills: 0, deaths: 0, placed: 0, sleeps: 0, shelters: 0 },
    bestTools: {},
    lastWords: '',
    updatedAt: null
  };
}
function defaultMemory() {
  return {
    version: 7,
    summary: '',
    events: [],
    chat: [],
    updatedAt: null
  };
}

let brainState = defaultState();
let brainLong = defaultLongTerm();
let brainMem = defaultMemory();

function readLocalJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeLocalAtomic(file, text) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, file);
  } catch (e) {
    console.log('[brain] local write failed', file, e.message);
  }
}

function ghHeaders(extra) {
  return {
    accept: 'application/vnd.github+json',
    authorization: 'Bearer ' + GH_TOKEN,
    'user-agent': 'aria-bot-v7',
    'x-github-api-version': '2022-11-28',
    ...(extra || {})
  };
}
async function ghFetch(p, { timeoutMs = 20000, ...opts } = {}) {
  const url = p.startsWith('http') ? p : GH_API + p;
  const t = timeoutSignal(timeoutMs);
  try {
    return await fetch(url, { ...opts, headers: { ...ghHeaders(), ...(opts.headers || {}) }, signal: t.signal });
  } finally {
    t.cancel();
  }
}

async function ghGetFile(filePath) {
  if (!GH_TOKEN) return { ok: false, missing: true, reason: 'no-token' };
  try {
    const res = await ghFetch(`/repos/${GH_REPO}/contents/${encodePath(filePath)}?ref=${encodeURIComponent(GH_BRANCH)}`);
    if (res.status === 404) return { ok: false, missing: true, reason: 'not-found' };
    if (!res.ok) {
      console.log('[gh] read failed', filePath, res.status, cleanText(await res.text().catch(() => ''), 160));
      return { ok: false, reason: 'http-' + res.status };
    }
    const j = await res.json();
    if (!j || Array.isArray(j) || typeof j.content !== 'string') return { ok: false, reason: 'bad-file' };
    const buf = Buffer.from(j.content.replace(/\n/g, ''), j.encoding === 'base64' ? 'base64' : 'utf8');
    const text = buf.toString('utf8');
    return { ok: true, sha: j.sha, text, json: safeJson(text), size: j.size };
  } catch (e) {
    console.log('[gh] read error', filePath, e.message);
    return { ok: false, reason: e.message };
  }
}

// One atomic commit for all changed brain files via Git Data API.
async function ghCommitFiles(files, message) {
  if (!GH_TOKEN) return false;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const refRes = await ghFetch(`/repos/${GH_REPO}/git/ref/heads/${encodeURIComponent(GH_BRANCH)}`);
      if (!refRes.ok) {
        console.log('[gh] ref read failed', refRes.status, cleanText(await refRes.text().catch(() => ''), 160));
        if (refRes.status === 401 || refRes.status === 403 || refRes.status === 404) return false;
        await sleep(800 * (attempt + 1));
        continue;
      }
      const refJson = await refRes.json();
      const commitSha = refJson && refJson.object && refJson.object.sha;
      if (!commitSha) return false;

      const commitRes = await ghFetch(`/repos/${GH_REPO}/git/commits/${commitSha}`);
      if (!commitRes.ok) { console.log('[gh] commit read failed', commitRes.status); await sleep(600); continue; }
      const commitJson = await commitRes.json();
      const baseTree = commitJson && commitJson.tree && commitJson.tree.sha;
      if (!baseTree) return false;

      const blobs = [];
      for (const f of files) {
        const blobRes = await ghFetch(`/repos/${GH_REPO}/git/blobs`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ content: f.text, encoding: 'utf-8' })
        });
        if (!blobRes.ok) {
          console.log('[gh] blob failed', f.path, blobRes.status, cleanText(await blobRes.text().catch(() => ''), 160));
          throw new Error('blob-failed');
        }
        const bj = await blobRes.json();
        blobs.push({ path: f.path, mode: '100644', type: 'blob', sha: bj.sha });
      }

      const treeRes = await ghFetch(`/repos/${GH_REPO}/git/trees`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ base_tree: baseTree, tree: blobs })
      });
      if (!treeRes.ok) {
        console.log('[gh] tree failed', treeRes.status, cleanText(await treeRes.text().catch(() => ''), 160));
        throw new Error('tree-failed');
      }
      const treeJson = await treeRes.json();

      const newCommitRes = await ghFetch(`/repos/${GH_REPO}/git/commits`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message, tree: treeJson.sha, parents: [commitSha] })
      });
      if (!newCommitRes.ok) {
        console.log('[gh] commit failed', newCommitRes.status, cleanText(await newCommitRes.text().catch(() => ''), 160));
        throw new Error('commit-failed');
      }
      const newCommitJson = await newCommitRes.json();

      const patchRes = await ghFetch(`/repos/${GH_REPO}/git/refs/heads/${encodeURIComponent(GH_BRANCH)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sha: newCommitJson.sha, force: false })
      });
      if (patchRes.ok) {
        console.log('[gh] committed', newCommitJson.sha.slice(0, 8), message);
        return true;
      }
      const patchText = cleanText(await patchRes.text().catch(() => ''), 180);
      console.log('[gh] ref update failed', patchRes.status, patchText);
      if (patchRes.status === 401 || patchRes.status === 403) return false;
      // 422 = ref moved (non-fast-forward): retry from fresh head below.
      await sleep(500 * (attempt + 1));
    } catch (e) {
      console.log('[gh] commit error', e.message);
      await sleep(700 * (attempt + 1));
    }
  }
  return false;
}

// Fallback: per-file Contents API with current sha (handles missing file and sha conflicts).
async function ghPutFile(filePath, text, message) {
  if (!GH_TOKEN) return false;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      let sha = null;
      const cur = await ghGetFile(filePath);
      if (cur.ok) sha = cur.sha;
      else if (!cur.missing) { /* transient read issue; try PUT anyway */ }
      const body = {
        message,
        content: Buffer.from(text, 'utf8').toString('base64'),
        branch: GH_BRANCH
      };
      if (sha) body.sha = sha;
      const res = await ghFetch(`/repos/${GH_REPO}/contents/${encodePath(filePath)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (res.ok) { console.log('[gh] put ok', filePath); return true; }
      const status = res.status;
      console.log('[gh] put failed', filePath, status, cleanText(await res.text().catch(() => ''), 180));
      if (status === 401 || status === 403) return false;
      if (status === 409 || status === 422) { await sleep(400 * (attempt + 1)); continue; } // sha changed / stale
      await sleep(600 * (attempt + 1));
    } catch (e) {
      console.log('[gh] put error', filePath, e.message);
      await sleep(600 * (attempt + 1));
    }
  }
  return false;
}

function brainFiles() {
  return [
    { path: 'brain/state.json', text: JSON.stringify(brainState, null, 2) + '\n' },
    { path: 'brain/long-term.json', text: JSON.stringify(brainLong, null, 2) + '\n' },
    { path: 'brain/memory.json', text: JSON.stringify(brainMem, null, 2) + '\n' }
  ];
}

const committedTexts = new Map();
let lastRemoteSaveAt = 0;
let saveChain = Promise.resolve(true);

function saveBrain(reason = 'auto', opts = {}) {
  const files = brainFiles();
  // Always keep a local copy first (cheap and works offline).
  for (const f of files) writeLocalAtomic(path.join(__dirname, f.path), f.text);
  const run = async () => {
    if (opts.localOnly) return true;
    const now = Date.now();
    const force = opts.forceRemote === true;
    if (!force && now - lastRemoteSaveAt < REMOTE_SAVE_MIN_MS) return false;
    if (!GH_TOKEN) {
      console.log('[brain] local save only (GITHUB_TOKEN missing)');
      lastRemoteSaveAt = now;
      return false;
    }
    const changed = files.filter((f) => committedTexts.get(f.path) !== f.text);
    if (!changed.length) { lastRemoteSaveAt = now; return true; }
    let ok = await ghCommitFiles(changed, `aria: ${reason} [skip ci]`);
    if (!ok) {
      console.log('[gh] atomic commit failed; trying per-file Contents API');
      ok = true;
      for (const f of changed) {
        const one = await ghPutFile(f.path, f.text, `aria: ${reason} [skip ci]`);
        if (!one) ok = false;
      }
    }
    if (ok) {
      for (const f of changed) committedTexts.set(f.path, f.text);
      lastRemoteSaveAt = Date.now();
      console.log('[brain] saved', reason, '->', changed.map((f) => f.path).join(', '));
    } else {
      // retry soon without hammering
      lastRemoteSaveAt = Date.now() - REMOTE_SAVE_MIN_MS + 30000;
      console.log('[brain] remote save failed; local copy kept');
    }
    return ok;
  };
  saveChain = saveChain.then(run, run);
  return saveChain;
}

function pickNewer(a, b) {
  const ta = a && a.updatedAt ? Date.parse(a.updatedAt) || 0 : 0;
  const tb = b && b.updatedAt ? Date.parse(b.updatedAt) || 0 : 0;
  return tb > ta ? b : a;
}
function mergePlaces(a, b) {
  const map = new Map();
  for (const p of [...(a || []), ...(b || [])]) {
    if (!p || typeof p !== 'object') continue;
    const key = `${p.type || 'place'}:${p.name || ''}`;
    const old =
