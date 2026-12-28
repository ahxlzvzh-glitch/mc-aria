const mineflayer = require('mineflayer');
const fs = require('fs');
const path = require('path');

const HOST = process.env.MC_HOST || 'survivalaiai.play.hosting';
const PORT = Number(process.env.MC_PORT || 25565);
const NAME = process.env.MC_NAME || 'AriaAI';
const WORKER = (process.env.WORKER_URL || 'https://mycoder-api.polgj595.workers.dev').replace(/\/$/, '');
const MODEL = process.env.WORKER_MODEL || 'gpt-6-luna';
const TOKEN = process.env.WORKER_TOKEN || '';
const CHAT_EVERY = Number(process.env.CHAT_MINUTES || 12) * 60000;
const MAX_AGE = 330 * 60000;
const M = path.join(__dirname, 'memory.json');
const SYS = 'تو آریا هستی، ربات باحال و دوستانه سرور ماینکرفت. کوتاه و طبیعی جواب بده، حداکثر یک جمله.';

let mem = [];
try { mem = JSON.parse(fs.readFileSync(M, 'utf8')); } catch {}
const save = () => { try { fs.writeFileSync(M, JSON.stringify(mem.slice(-80))); } catch {} };

async function ask(text) {
  try {
    const r = await fetch(WORKER + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(TOKEN ? { authorization: 'Bearer ' + TOKEN } : {}) },
      body: JSON.stringify({ model: MODEL, messages: [{ role: 'system', content: SYS }, ...mem.slice(-12), { role: 'user', content: text }] })
    });
    if (!r.ok) { console.log('worker', r.status, (await r.text()).slice(0, 200)); return null; }
    const j = await r.json();
    return j?.choices?.[0]?.message?.content?.trim() || null;
  } catch (e) { console.log('ask error', e.message); return null; }
}

const bot = mineflayer.createBot({ host: HOST, port: PORT, username: NAME, auth: 'offline', version: false });

async function say(t) {
  if (!t || !bot.entity) return;
  bot.chat(t.slice(0, 240));
  mem.push({ role: 'assistant', content: t.slice(0, 240) });
  save();
}

bot.once('spawn', () => {
  console.log('spawned at', bot.entity.position);
  bot.chat('سلام! من آریاام 🙂');
  setInterval(() => {
    if (!bot.entity) return;
    bot.setControlState('jump', true);
    setTimeout(() => bot.setControlState('jump', false), 400);
    bot.look(bot.entity.yaw + (Math.random() - 0.5), 0, true);
  }, 45000);
  let n = 0;
  setInterval(async () => {
    const t = await ask('یه پیام کوتاه و باحال برای چت سرور بده تا گفتگو شروع بشه (دور ' + (++n) + ').');
    await say(t);
  }, CHAT_EVERY);
  setTimeout(() => { save(); console.log('time up'); bot.quit(); setTimeout(() => process.exit(0), 3000); }, MAX_AGE);
});

bot.on('chat', async (username, message) => {
  if (username === bot.username) return;
  const low = message.toLowerCase();
  if (!low.includes(NAME.toLowerCase()) && !message.startsWith('!')) return;
  mem.push({ role: 'user', content: username + ': ' + message });
  const t = await ask(username + ' در چت گفت: ' + message + '\nکوتاه جواب بده.');
  await say(t);
});

bot.on('end', (r) => { console.log('ended', r); save(); process.exit(0); });
bot.on('error', (e) => console.log('error', e.message));
bot.on('kicked', (r) => console.log('kicked', r));
