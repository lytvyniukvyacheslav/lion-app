import {broadcast,subscription} from '../lib/broadcast.js';
import {financeDay,financeReport} from '../lib/finance.js';
import {recordDirectGift,recheckDirectGift} from '../lib/direct-gifts.js';
import {staking} from '../lib/staking.js';
import {adjust,settings,levels,games} from '../lib/rtp.js';
import {nftStake,takeStake} from '../lib/nft-stake.js';
import {playPlinko} from '../lib/plinko.js';
import {catalog} from '../lib/gift-catalog.js';
import {marketKey,refreshMarket,readMarket} from '../lib/market.js';
import {upgrade,nftEnabled} from '../lib/upgrade.js';
import {sharedArena} from '../lib/arena.js';
import {sharedRocket} from '../lib/flight.js';
import {controls, ledger} from '../lib/control.js';
import { createHmac, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const ADMIN_TELEGRAM_ID = Number(process.env.ADMIN_TELEGRAM_ID || 1962010342);
const REDIS_URL =
  process.env.KV_REST_API_URL ||
  process.env.STORAGE_REST_API_URL ||
  process.env.UPSTASH_REDIS_REST_URL ||
  '';
const REDIS_TOKEN =
  process.env.KV_REST_API_TOKEN ||
  process.env.STORAGE_REST_API_TOKEN ||
  process.env.UPSTASH_REDIS_REST_TOKEN ||
  '';

const CASE_COST = 30;
const DAILY_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const validTopup = amount => Number.isInteger(amount) && amount >= 10 && amount <= 10000;
const ROCKET_GROWTH = 0.18;
const PREMIUM_ROULETTE_COST = 70;
const MINES_CELLS = 9;

const PREMIUM_PRIZES = [
  { slot: 0, key: 'premium-cake', name: 'Торт', price: 50, chance: 22, emoji: '🎂' },
  { slot: 1, key: 'premium-champagne', name: 'Шампанское', price: 50, chance: 22, emoji: '🍾' },
  { slot: 2, key: 'premium-bouquet', name: 'Букет', price: 50, chance: 22, emoji: '💐' },
  { slot: 3, key: 'premium-zero', name: 'Ничего', price: 0, chance: 12, emoji: 'ZERO', nothing: true },
  { slot: 4, key: 'premium-diamond', name: 'Алмаз', price: 100, chance: 10, emoji: '💎' },
  { slot: 5, key: 'premium-trophy', name: 'Кубок', price: 100, chance: 10, emoji: '🏆' },
  { slot: 6, key: 'premium-nft', name: 'Random NFT', price: 0, chance: 2, emoji: '🖼️', withdrawOnly: true },
];

const TASK_REWARD = 5;
const SHARE_TASK_REWARD = 2;
const SHARE_TASK_COOLDOWN_MS = 12 * 60 * 60 * 1000;
const TASKS = {
  channel: { chatId: '@Liongiftsnews', field: 'task_channel' },
  chat: { chatId: '@Liongiftchat', field: 'task_chat' },
};

// Exactly 100% total, as requested.
const PRIZES = [
  { slot: 0, key: 'none', name: 'Ничего', price: 0, chance: 16, emoji: 'ZERO' },
  { slot: 1, key: 'bear-1', name: 'Мишка', price: 15, chance: 20, emoji: '🧸' },
  { slot: 2, key: 'bear-2', name: 'Мишка', price: 15, chance: 20, emoji: '🧸' },
  { slot: 3, key: 'bear-3', name: 'Мишка', price: 15, chance: 21, emoji: '🧸' },
  { slot: 4, key: 'rose', name: 'Роза', price: 25, chance: 12, emoji: '🌹' },
  { slot: 5, key: 'cake', name: 'Торт', price: 50, chance: 5, emoji: '🎂' },
  { slot: 6, key: 'trophy', name: 'Кубок', price: 100, chance: 5, emoji: '🏆' },
  { slot: 7, key: 'torch', name: 'Факел', price: 385, chance: 1, emoji: '🔥' },
];

// Free daily case: always gives a reward; total = 100%.
const DAILY_PRIZES = [
  { key: 'daily-star-1', type: 'stars', name: '1 звезда', amount: 1, chance: 37.5, emoji: '⭐' },
  { key: 'daily-star-2', type: 'stars', name: '2 звезды', amount: 2, chance: 25, emoji: '⭐' },
  { key: 'daily-star-3', type: 'stars', name: '3 звезды', amount: 3, chance: 18.75, emoji: '⭐' },
  { key: 'daily-star-4', type: 'stars', name: '4 звезды', amount: 4, chance: 12.5, emoji: '⭐' },
  { key: 'daily-bear', type: 'gift', name: 'Мишка', price: 15, chance: 6.25, emoji: '🧸' },
];

export async function readObject(request, limit = 16384) {
  if (Number(request.headers.get('content-length')) > limit) throw new Error('BODY_LIMIT');
  const chunks = [];
  let size = 0;
  if (request.body) {
    for await (const chunk of request.body) {
      size += chunk.length;
      if (size > limit) throw new Error('BODY_LIMIT');
      chunks.push(chunk);
    }
  }
  if (!size) return {};
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {}
  throw new Error('INVALID_JSON');
}

export async function allowRequest(key, limit) {
  const script = "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],10) end; return n";
  const count = await redis(['EVAL',script,1,'lion:rate:' + key]);
  return Number.isSafeInteger(count) && count > 0 && count <= limit;
}

function reply(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { 'cache-control': 'no-store' },
  });
}

function safeHexEqual(a, b) {
  try {
    const aa = Buffer.from(String(a), 'hex');
    const bb = Buffer.from(String(b), 'hex');
    return aa.length === bb.length && timingSafeEqual(aa, bb);
  } catch {
    return false;
  }
}

function verifyInitData(raw) {
  if (!BOT_TOKEN || !raw || raw.length > 16384) throw new Error('UNAUTHORIZED');

  const params = new URLSearchParams(raw);
  const receivedHash = params.get('hash');
  if (params.size !== new Set(params.keys()).size || !/^[a-f0-9]{64}$/.test(receivedHash || '')) throw new Error('UNAUTHORIZED');
  params.delete('hash');

  const authDate = Number(params.get('auth_date') || 0);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(authDate) || authDate > now + 60 || now - authDate > 24 * 60 * 60) {
    throw new Error('EXPIRED');
  }

  const dataCheckString = [...params.entries()]
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join('\n');

  const secretKey = createHmac('sha256', 'WebAppData')
    .update(BOT_TOKEN)
    .digest();
  const calculatedHash = createHmac('sha256', secretKey)
    .update(dataCheckString)
    .digest('hex');

  if (!safeHexEqual(calculatedHash, receivedHash)) {
    throw new Error('UNAUTHORIZED');
  }

  const userRaw = params.get('user');
  if (!userRaw) throw new Error('NO_USER');
  const user = JSON.parse(userRaw);
  if (!Number.isSafeInteger(user?.id) || user.id <= 0) throw new Error('NO_USER');
  return user;
}

function authUser(request) {
  const header = request.headers.get('authorization') || '';
  if (!header.startsWith('tma ')) throw new Error('UNAUTHORIZED');
  return verifyInitData(header.slice(4));
}

const moderation = controls(redis, telegram, ADMIN_TELEGRAM_ID);

async function redis(command) {
  if (command[0] === 'EVAL' && command[1].startsWith(ledger)) {
    const now=Date.now();
    command = [...command, financeDay(now), now];
  }
  if (!REDIS_URL || !REDIS_TOKEN) throw new Error('REDIS_NOT_CONFIGURED');
  const response = await fetch(REDIS_URL, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${REDIS_TOKEN}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(command),
  });
  const data = await response.json();
  if (!response.ok || data.error) {
    throw new Error(data.error || `Redis ${response.status}`);
  }
  return data.result;
}

async function telegram(method, body = {}) {
  if (!BOT_TOKEN) throw new Error('BOT_TOKEN_NOT_CONFIGURED');
  const response = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!data.ok) throw Object.assign(new Error(data.description || `Telegram ${method} failed`),{status:data.error_code});
  return data.result;
}

function userKey(id) {
  return `lion:user:${id}`;
}

function paymentKey(chargeId) {
  return `lion:payment:${chargeId}`;
}

function refundKey(chargeId) {
  return `lion:refund:${chargeId}`;
}

function withdrawalKey(id) {
  return `lion:withdrawal:${id}`;
}

function webhookSecret() {
  return createHash('sha256').update(`lion-webhook:${BOT_TOKEN}`).digest('hex');
}

function productionOrigin(request) {
  const production = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (production) return `https://${production}`;
  const configured = process.env.TELEGRAM_WEBHOOK_ORIGIN;
  if (!configured) throw new Error('WEBHOOK_ORIGIN_REQUIRED');
  const url = new URL(configured);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('WEBHOOK_ORIGIN_INVALID');
  return url.origin;
}

async function ensureWebhook(request) {
  const origin = productionOrigin(request);
  const fingerprint = createHash('sha256').update(BOT_TOKEN).digest('hex').slice(0, 12);
  // v4 forces one fresh setWebhook after deploying this version.
  const marker = `lion:webhook:v4:${fingerprint}:${origin}`;
  const existing = await redis(['GET', marker]);
  if (existing === '1') return;

  await telegram('setWebhook', {
    url: `${origin}/api/index?action=webhook`,
    secret_token: webhookSecret(),
    allowed_updates: ['message', 'pre_checkout_query', 'callback_query','business_connection'],
  });
  await redis(['SET', marker, '1', 'EX', 86400]);
}

function parsePayload(payload) {
  const match = /^lion:(\d+):([1-9]\d{1,4}):([a-f0-9]{16})$/.exec(String(payload || ''));
  if (!match) return null;
  return {
    userId: Number(match[1]),
    amount: Number(match[2]),
    nonce: match[3],
  };
}

function secureRandom() {
  const buf = randomBytes(6);
  const n = buf.readUIntBE(0, 6);
  return n / 281474976710656; // 2^48
}

function pickPrize(pct) {
  const r = secureRandom() * 100;
  let sum = 0;
  for (const prize of adjust(PRIZES,pct)) {
    sum += prize.chance;
    if (r < sum) {
      return {
        id: prize.price > 0 ? randomBytes(8).toString('hex') : null,
        slot: prize.slot,
        key: prize.key,
        name: prize.name,
        price: prize.price,
        emoji: prize.emoji,
        nothing: prize.price === 0,
      };
    }
  }
  return { id: null, slot: 0, key: 'none', name: 'Ничего', price: 0, emoji: 'ZERO', nothing: true };
}

function pickDailyPrize() {
  const r = secureRandom() * 100;
  let sum = 0;
  for (const reward of DAILY_PRIZES) {
    sum += reward.chance;
    if (r < sum) {
      if (reward.type === 'stars') {
        return {
          id: null,
          key: reward.key,
          type: 'stars',
          name: reward.name,
          price: reward.amount,
          dailyStars: reward.amount,
          emoji: reward.emoji,
          creditOnly: true,
          nothing: false,
        };
      }
      return {
        id: randomBytes(8).toString('hex'),
        key: reward.key,
        type: 'gift',
        name: reward.name,
        price: reward.price,
        emoji: reward.emoji,
        creditOnly: false,
        nothing: false,
      };
    }
  }
  return { id: null, key: 'daily-star-1', type: 'stars', name: '1 звезда', price: 1, dailyStars: 1, emoji: '⭐', creditOnly: true, nothing: false };
}


const binaryCases=[{"id":"cup","name":"Кубок","cover":"trophy","tint":"#c77c26","cost":72,"oneIn":2},
{"id":"snake","name":"Lunar Snake","cover":"lunar-snake","tint":"#218e75","cost":209,"oneIn":4},
{"id":"skull","name":"Electric Skull","cover":"electric-skull","tint":"#3462be","cost":469,"oneIn":10},
{"id":"locket","name":"Heart Locket","cover":"heart-locket","tint":"#ba4273","cost":1837,"oneIn":100},
{"id":"pepe","name":"Plush Pepe","cover":"plush-pepe","tint":"#539436","cost":4891,"oneIn":200}];
const nftCases=[{"id":"glow","name":"Сияние","cover":"electric-skull","tint":"#5251ac","cost":1178,"gifts":[["fresh-socks",35],["lunar-snake",30],["mood-pack",15],["evil-eye",12],["crystal-ball",6],["electric-skull",2]]},
{"id":"dessert","name":"Десерт","cover":"whip-cupcake","tint":"#b94e81","cost":901,"gifts":[["whip-cupcake",40],["ice-cream",30],["lol-pop",20],["mousse-cake",7],["bunny-muffin",3]]},
{"id":"orbit","name":"Орбита","cover":"stellar-rocket","tint":"#216c9e","cost":1503,"gifts":[["stellar-rocket",40],["moon-pendant",30],["hanging-star",20],["crystal-ball",8],["ion-gem",2]]},
{"id":"lux","name":"Люкс","cover":"diamond-ring","tint":"#ad742b","cost":3360,"gifts":[["top-hat",40],["valentine-box",30],["eternal-rose",15],["diamond-ring",10],["mini-oscar",5]]},
{"id":"frost","name":"Мороз","cover":"snow-globe","tint":"#247ba8","cost":1256,"gifts":[["xmas-stocking",42],["winter-wreath",28],["snow-mittens",14],["snow-globe",9],["jingle-bells",5],["santa-hat",2]]},
{"id":"magic","name":"Магия","cover":"magic-potion","tint":"#8746be","cost":1312,"gifts":[["hex-pot",30],["witch-hat",30],["spy-agaric",20],["flying-broom",15],["love-potion",3],["magic-potion",2]]},
{"id":"knight","name":"Рыцарь","cover":"heroic-helmet","tint":"#996032","cost":2640,"gifts":[["victory-medal",30],["light-sword",30],["myth-mask",20],["neko-helmet",14],["ion-gem",5],["heroic-helmet",1]]},
{"id":"cup-nft","name":"Кубок или NFT","cover":"victory-medal","tint":"#c98523","cost":399,"gifts":[["trophy",70],["lunar-snake",15],["victory-medal",8],["stellar-rocket",5],["crystal-ball",2]]},
{"id":"beach","name":"Пляж","cover":"surge-board","tint":"#157fa7","cost":994,"gifts":[["pool-float",40],["ice-cream",25],["vice-cream",18],["surge-board",10],["holiday-drink",5],["sky-stilettos",2]]},
{"id":"garden","name":"Сакура","cover":"sakura-flower","tint":"#ba578d","cost":1102,"gifts":[["easter-egg",40],["pretty-posy",25],["spring-basket",18],["lush-bouquet",10],["sakura-flower",5],["eternal-rose",2]]},
{"id":"party","name":"Вечеринка","cover":"record-player","tint":"#8248c9","cost":1256,"gifts":[["b-day-candle",40],["jester-hat",25],["party-sparkler",18],["bow-tie",10],["record-player",5],["mini-oscar",2]]},
{"id":"fortune","name":"Фортуна","cover":"lucky-locket","tint":"#14996f","cost":1780,"gifts":[["money-pot",40],["clover-pin",25],["faith-amulet",18],["lucky-locket",10],["genie-lamp",5],["loot-bag",2]]},
{"id":"heart","name":"Амур","cover":"cupid-charm","tint":"#bd365e","cost":2078,"gifts":[["cookie-heart",40],["love-candle",25],["valentine-box",18],["trapped-heart",10],["cupid-charm",5],["diamond-ring",2]]},
{"id":"shadow","name":"Полночь","cover":"voodoo-doll","tint":"#604494","cost":1468,"gifts":[["hex-pot",40],["witch-hat",25],["mad-pumpkin",18],["skull-flower",10],["electric-skull",5],["voodoo-doll",2]]},
{"id":"tech","name":"Импульс","cover":"tama-gadget","tint":"#3063d1","cost":1644,"gifts":[["tama-gadget",40],["input-key",25],["light-sword",18],["ionic-dryer",10],["neko-helmet",5],["ion-gem",2]]},
{"id":"jewel","name":"Сокровища","cover":"gem-signet","tint":"#0e9287","cost":3411,"gifts":[["moon-pendant",40],["hanging-star",25],["signet-ring",18],["diamond-ring",10],["gem-signet",5],["nail-bracelet",2]]},
{"id":"animals","name":"Сафари","cover":"rare-bird","tint":"#51893a","cost":2574,"gifts":[["pet-snake",40],["jolly-chimp",25],["jelly-bunny",18],["rare-bird",10],["kissed-frog",5],["scared-cat",2]]},
{"id":"cosmos","name":"Галактика","cover":"astral-shard","tint":"#5145b7","cost":3412,"gifts":[["stellar-rocket",40],["moon-pendant",25],["hanging-star",18],["ion-gem",10],["astral-shard",5],["heroic-helmet",2]]},
{"id":"start","name":"Старт","cover":"stellar-rocket","tint":"#3865bc","cost":500,"gifts":[["trophy",53],["big-year",21],["star-notepad",13],["stellar-rocket",9],["hanging-star",4]],"fresh":true},
{"id":"cupcake","name":"Кондитер","cover":"whip-cupcake","tint":"#bd5784","cost":600,"gifts":[["trophy",43],["vice-cream",22],["whip-cupcake",17],["mousse-cake",12],["bunny-muffin",6]],"fresh":true},
{"id":"team","name":"Команда","cover":"ufc-strike","tint":"#b47725","cost":700,"gifts":[["trophy",52],["victory-medal",19],["bow-tie",12],["light-sword",12],["ufc-strike",5]],"fresh":true},
{"id":"picnic","name":"Пикник","cover":"spring-basket","tint":"#308377","cost":800,"gifts":[["trophy",25],["easter-egg",30],["spring-basket",24],["pretty-posy",15],["bunny-muffin",6]],"fresh":true},
{"id":"calendar","name":"Каникулы","cover":"big-year","tint":"#6d52b5","cost":820,"gifts":[["big-year",40],["vice-cream",27],["ice-cream",18],["pool-float",11],["holiday-drink",4]],"fresh":true},
{"id":"sugar","name":"Карамель","cover":"hypno-lollipop","tint":"#b34767","cost":900,"gifts":[["vice-cream",39],["hypno-lollipop",27],["lol-pop",18],["candy-cane",13],["jelly-bunny",3]],"fresh":true},
{"id":"serpent","name":"Серпантин","cover":"pet-snake","tint":"#47905e","cost":1000,"gifts":[["lunar-snake",40],["snake-box",29],["pet-snake",19],["evil-eye",10],["lucky-locket",2]],"fresh":true},
{"id":"trick","name":"Фокус","cover":"jack-in-the-box","tint":"#3886a4","cost":1050,"gifts":[["jack-in-the-box",37],["mirage-lamp",28],["jester-hat",19],["top-hat",11],["crystal-ball",5]],"fresh":true},
{"id":"study","name":"Академия","cover":"timeless-book","tint":"#b47725","cost":1060,"gifts":[["star-notepad",40],["desk-calendar",27],["timeless-book",16],["fine-pen",13],["record-player",4]],"fresh":true},
{"id":"noodle","name":"Рамен","cover":"instant-ramen","tint":"#3865bc","cost":1100,"gifts":[["instant-ramen",39],["happy-brownie",27],["creamy-bowl",17],["holiday-drink",11],["ionic-dryer",6]],"fresh":true},
{"id":"zodiac","name":"Зодиак","cover":"moon-pendant","tint":"#308377","cost":1150,"gifts":[["lunar-snake",39],["stellar-rocket",25],["moon-pendant",16],["hanging-star",14],["crystal-ball",6]],"fresh":true},
{"id":"froze","name":"Ледник","cover":"chill-flame","tint":"#bd5784","cost":1200,"gifts":[["chill-flame",39],["fresh-socks",26],["snow-mittens",19],["snow-globe",11],["sleigh-bell",5]],"fresh":true},
{"id":"wave","name":"Прибой","cover":"pool-float","tint":"#b34767","cost":1230,"gifts":[["pool-float",38],["liberty-figure",27],["surge-board",18],["holiday-drink",13],["rare-bird",4]],"fresh":true},
{"id":"presents","name":"Сюрприз","cover":"joyful-bundle","tint":"#3886a4","cost":1250,"gifts":[["jack-in-the-box",38],["b-day-candle",26],["homemade-cake",18],["joyful-bundle",13],["toy-bear",5]],"fresh":true},
{"id":"carnival","name":"Карнавал","cover":"jester-hat","tint":"#bd5784","cost":1260,"gifts":[["jester-hat",38],["bow-tie",28],["myth-mask",18],["top-hat",12],["sky-stilettos",4]],"fresh":true},
{"id":"forest","name":"Леший","cover":"spy-agaric","tint":"#6d52b5","cost":1300,"gifts":[["hex-pot",39],["witch-hat",28],["spy-agaric",18],["flying-broom",11],["voodoo-doll",4]],"fresh":true},
{"id":"dawn","name":"Рассвет","cover":"eternal-candle","tint":"#47905e","cost":1350,"gifts":[["chill-flame",40],["eternal-candle",24],["party-sparkler",18],["love-candle",13],["eternal-rose",5]],"fresh":true},
{"id":"cherry","name":"Вишня","cover":"berry-box","tint":"#3865bc","cost":1400,"gifts":[["pretty-posy",38],["spring-basket",24],["lush-bouquet",17],["berry-box",15],["eternal-rose",6]],"fresh":true},
{"id":"lantern","name":"Фонарь","cover":"mirage-lamp","tint":"#b47725","cost":1450,"gifts":[["mirage-lamp",37],["eternal-candle",26],["moon-pendant",20],["crystal-ball",13],["genie-lamp",4]],"fresh":true},
{"id":"date","name":"Свидание","cover":"cookie-heart","tint":"#3886a4","cost":1600,"gifts":[["cookie-heart",39],["lush-bouquet",28],["love-candle",18],["valentine-box",11],["cupid-charm",4]],"fresh":true},
{"id":"snowfall","name":"Снегопад","cover":"snow-mittens","tint":"#308377","cost":1700,"gifts":[["xmas-stocking",38],["winter-wreath",26],["snow-mittens",20],["sleigh-bell",12],["magic-potion",4]],"fresh":true},
{"id":"baker","name":"Пекарня","cover":"homemade-cake","tint":"#47905e","cost":1750,"gifts":[["homemade-cake",38],["ginger-cookie",25],["bunny-muffin",18],["joyful-bundle",15],["perfume-bottle",4]],"fresh":true},
{"id":"street","name":"Улица","cover":"swag-bag","tint":"#6d52b5","cost":2000,"gifts":[["swag-bag",37],["snoop-dogg",28],["record-player",20],["snoop-cigar",11],["low-rider",4]],"fresh":true},
{"id":"concert","name":"Концерт","cover":"snoop-cigar","tint":"#b34767","cost":2350,"gifts":[["snoop-dogg",41],["party-sparkler",28],["record-player",16],["snoop-cigar",11],["westside-sign",4]],"fresh":true},
{"id":"totem","name":"Тотем","cover":"faith-amulet","tint":"#3865bc","cost":2400,"gifts":[["faith-amulet",41],["myth-mask",27],["evil-eye",18],["skull-flower",10],["heroic-helmet",4]],"fresh":true},
{"id":"fashion","name":"Подиум","cover":"sky-stilettos","tint":"#b47725","cost":2500,"gifts":[["bow-tie",39],["top-hat",28],["sky-stilettos",17],["bling-binky",12],["perfume-bottle",4]],"fresh":true},
{"id":"blizzard","name":"Метель","cover":"sleigh-bell","tint":"#bd5784","cost":2550,"gifts":[["snow-globe",40],["jingle-bells",28],["sleigh-bell",17],["ionic-dryer",11],["astral-shard",4]],"fresh":true},
{"id":"boxing","name":"Чемпион","cover":"khabib-s-papakha","tint":"#6d52b5","cost":2650,"gifts":[["victory-medal",41],["light-sword",25],["ufc-strike",18],["khabib-s-papakha",12],["mighty-arm",4]],"fresh":true},
{"id":"phantom","name":"Призрак","cover":"skull-flower","tint":"#308377","cost":2750,"gifts":[["skull-flower",38],["mad-pumpkin",27],["trapped-heart",17],["electric-skull",13],["voodoo-doll",5]],"fresh":true},
{"id":"paws","name":"Лапки","cover":"toy-bear","tint":"#3886a4","cost":4000,"gifts":[["jolly-chimp",40],["jelly-bunny",26],["toy-bear",17],["neko-helmet",13],["scared-cat",4]],"fresh":true},
{"id":"royal","name":"Династия","cover":"signet-ring","tint":"#3865bc","cost":4700,"gifts":[["lucky-locket",40],["sky-stilettos",26],["signet-ring",19],["gem-signet",11],["nail-bracelet",4]],"fresh":true},
{"id":"garage","name":"Гараж","cover":"low-rider","tint":"#b34767","cost":5400,"gifts":[["input-key",39],["ionic-dryer",28],["low-rider",17],["artisan-brick",12],["durov-s-glasses",4]],"fresh":true},
{"id":"silk","name":"Шёлк","cover":"perfume-bottle","tint":"#47905e","cost":5500,"gifts":[["love-candle",40],["cupid-charm",28],["eternal-rose",18],["perfume-bottle",10],["precious-peach",4]],"fresh":true},
{"id":"swamp","name":"Болото","cover":"kissed-frog","tint":"#bd5784","cost":6200,"gifts":[["spy-agaric",38],["pet-snake",27],["kissed-frog",18],["magic-potion",13],["resistance-dog",4]],"fresh":true},
{"id":"gala","name":"Премьера","cover":"mini-oscar","tint":"#b47725","cost":8000,"gifts":[["top-hat",40],["vintage-cigar",28],["swiss-watch",15],["mini-oscar",13],["durov-s-cap",4]],"fresh":true},
{"id":"oath","name":"Клятва","cover":"bonded-ring","tint":"#6d52b5","cost":11600,"gifts":[["valentine-box",37],["bonded-ring",27],["diamond-ring",18],["eternal-rose",14],["heart-locket",4]],"fresh":true},
{"id":"titan","name":"Титан","cover":"mighty-arm","tint":"#308377","cost":12000,"gifts":[["ufc-strike",40],["khabib-s-papakha",26],["mighty-arm",17],["heroic-helmet",13],["resistance-dog",4]],"fresh":true},
{"id":"chrono","name":"Хронос","cover":"swiss-watch","tint":"#3886a4","cost":12500,"gifts":[["timeless-book",39],["swiss-watch",27],["gem-signet",19],["astral-shard",11],["algorithm-cup",4]],"fresh":true},
{"id":"legacy","name":"Наследие","cover":"durov-s-glasses","tint":"#47905e","cost":25800,"gifts":[["signet-ring",41],["loot-bag",28],["durov-s-glasses",16],["durov-s-cap",11],["intelligence-cup",4]],"fresh":true},
{"id":"apex","name":"Вершина","cover":"plush-pepe","tint":"#b34767","cost":65200,"gifts":[["ion-gem",37],["scared-cat",31],["precious-peach",18],["durov-s-cap",10],["plush-pepe",4]],"fresh":true}];
function casePool(entry){
 if(entry.oneIn){
   const key=entry.id==='cup'?'trophy':'nft-'+entry.cover;
   const gift=catalog.find(g=>g.key===key);
   if(!gift)throw Error('Unknown case prize');
   const chance=100/entry.oneIn;
   return [{...gift,slot:0,chance},{key:'none',name:'Ничего',slot:1,price:0,emoji:'—',nothing:true,chance:100-chance}];
 }
 return entry.gifts.map(([slug,chance],slot)=>{
   const gift=slug==='trophy'?catalog.find(g=>g.key==='trophy'):catalog.find(g=>g.key==='nft-'+slug && g.withdrawOnly);
   if(!gift)throw Error('Unknown case gift '+slug);
   return {...gift,slot,chance};
 });
}
// Oracle pays 90% of the Premium win frequency. Slot 3 is the empty outcome.
function oraclePool(base){
 const tenths=base.map((g,i)=>i===3?0:Math.round(g.chance*9));
 tenths[3]=1000-tenths.reduce((a,b)=>a+b,0);
 return base.map((g,i)=>({...g,chance:tenths[i]/10}));
}
const ORACLE_PRIZES=oraclePool(PREMIUM_PRIZES);

function pickPremiumPrize(pool=PREMIUM_PRIZES,source='premium-roulette',pct) {
  const r = secureRandom() * 100;
  let sum = 0;
  for (const prize of adjust(pool,pct)) {
    sum += prize.chance;
    if (r < sum) {
      return {
        id: prize.nothing ? null : randomBytes(8).toString('hex'),
        slot: prize.slot,
        key: prize.key,
        name: prize.name,
        price: Number(prize.price || 0),
        emoji: prize.emoji,
        nothing: Boolean(prize.nothing),
        withdrawOnly: Boolean(prize.withdrawOnly),
        source,
      };
    }
  }
  return { id: null, slot: 3, key: 'premium-zero', name: 'Ничего', price: 0, emoji: 'ZERO', nothing: true, source: 'premium-roulette' };
}

function minesMultiplier(mineCount, openedCount,rate=0) {
  mineCount = Number(mineCount);
  openedCount = Number(openedCount);
  if (!Number.isInteger(mineCount) || mineCount < 1 || mineCount > 8 || openedCount <= 0) return 1;
  let mult = 1;
  for (let i = 0; i < openedCount; i++) {
    mult *= (MINES_CELLS - i) / (MINES_CELLS - mineCount - i);
  }
  return Math.floor(mult * (100+rate)) / 100;
}

function generateMinePositions(mineCount) {
  const cells = Array.from({ length: MINES_CELLS }, (_, i) => i);
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(secureRandom() * (i + 1));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  return cells.slice(0, mineCount).sort((a, b) => a - b);
}

function safeMines(round) {
  if (!round) return null;
  const opened = Array.isArray(round.opened) ? round.opened.map(Number) : [];
  const out = {
    id: String(round.id || ''),
    bet: Number(round.bet || 0),
    stakeName:round.stakeName,
    mineCount: Number(round.mineCount || 1),
    opened,
    status: String(round.status || 'running'),
    rate:round.rate||0, multiplier: minesMultiplier(round.mineCount, opened.length,round.rate),
  };
  if (out.status === 'lost') {
    out.hit = Number(round.hit);
    out.mines = Array.isArray(round.minePositions) ? round.minePositions.map(Number) : [];
  }
  if (out.status === 'cashedout') {
    out.payout = Number(round.payout || 0);
    out.cashoutMultiplier = Number(round.cashoutMultiplier || out.multiplier);
  }
  return out;
}

async function minesStart(userId, bet, mineCount, refs,rate) {
  const nft=nftStake(refs,bet);
  if(nft.error)return nft;
  bet = Number(bet);
  mineCount = Number(mineCount);
  if (!Number.isSafeInteger(bet) || bet < 1) return { error: 'BAD_BET' };

  const round = {
    id: randomBytes(8).toString('hex'),
    bet,
    mineCount,
    stakeName:nft.name,
    rate, minePositions: generateMinePositions(mineCount),
    opened: [],
    status: 'running',
    startedAt: Date.now(),
  };

  const script = ledger + `
    local bal = tonumber(redis.call('HGET', KEYS[1], 'balance') or '0')
    local oldRaw = redis.call('HGET', KEYS[1], 'mines')
    if oldRaw and oldRaw ~= '' then
      local old = cjson.decode(oldRaw)
      if old.status == 'running' then return cjson.encode({code='ACTIVE'}) end
    end
    ${takeStake}
    if ARGV[3]~='' then
      if not takeStake(KEYS[1],ARGV[3]) then return cjson.encode({code='NFT_UNAVAILABLE'}) end
    else
      if bal<tonumber(ARGV[1]) then return cjson.encode({code='NO_BALANCE', balance=bal}) end
      bal=change(KEYS[1],-tonumber(ARGV[1]),'mines')
    end
    redis.call('HSET', KEYS[1], 'mines', ARGV[2])
    return cjson.encode({code='OK', balance=bal})
  `;
  const raw = await redis(['EVAL', script, 1, userKey(userId), bet, JSON.stringify(round),nft.encoded]);
  const result = JSON.parse(raw);
  if(result.code==='NFT_UNAVAILABLE')return {error:result.code};
  if (result.code === 'ACTIVE') return { error: 'MINES_ACTIVE' };
  if (result.code === 'NO_BALANCE') return { error: 'INSUFFICIENT_BALANCE', balance: Number(result.balance || 0) };
  return { balance: Number(result.balance || 0), mines: safeMines(round) };
}

async function minesOpen(userId, roundId, cell) {
  cell = Number(cell);
  if (!/^[a-f0-9]{16}$/.test(String(roundId || ''))) return { error: 'BAD_ROUND' };
  if (!Number.isInteger(cell) || cell < 0 || cell >= MINES_CELLS) return { error: 'BAD_CELL' };
  const now = Date.now();

  const script = `
    local raw = redis.call('HGET', KEYS[1], 'mines')
    if not raw or raw == '' then return cjson.encode({code='NO_ROUND'}) end
    local r = cjson.decode(raw)
    if r.id ~= ARGV[1] then return cjson.encode({code='BAD_ROUND'}) end
    if r.status ~= 'running' then return cjson.encode({code='NOT_RUNNING', round=r}) end
    local cell = tonumber(ARGV[2])
    for _,v in ipairs(r.opened or {}) do
      if tonumber(v) == cell then return cjson.encode({code='ALREADY', round=r}) end
    end
    local isMine = false
    for _,v in ipairs(r.minePositions or {}) do
      if tonumber(v) == cell then isMine = true break end
    end
    if isMine then
      r.status = 'lost'
      r.hit = cell
      r.finishedAt = tonumber(ARGV[3])
      local histRaw = redis.call('HGET', KEYS[1], 'betHistory') or '[]'
      local hist = cjson.decode(histRaw)
      table.insert(hist, 1, {
        game='mines', stakeName=r.stakeName, outcome='loss', bet=tonumber(r.bet), mineCount=tonumber(r.mineCount),
        opened=#(r.opened or {}), multiplier=0, payout=0, profit=-tonumber(r.bet),
        startedAt=tonumber(r.startedAt), finishedAt=tonumber(ARGV[3])
      })
      if #hist > 50 then table.remove(hist) end
      redis.call('HSET', KEYS[1], 'betHistory', cjson.encode(hist))
    else
      table.insert(r.opened, cell)
    end
    redis.call('HSET', KEYS[1], 'mines', cjson.encode(r))
    return cjson.encode({code=isMine and 'MINE' or 'SAFE', round=r})
  `;
  const raw = await redis(['EVAL', script, 1, userKey(userId), roundId, cell, now]);
  const result = JSON.parse(raw);
  if (result.round) result.mines = safeMines(result.round);
  return result;
}

async function minesCashout(userId, roundId) {
  const now = Date.now();
  const script = ledger + `
    local raw = redis.call('HGET', KEYS[1], 'mines')
    if not raw or raw == '' then return cjson.encode({code='NO_ROUND'}) end
    local r = cjson.decode(raw)
    if r.id ~= ARGV[1] then return cjson.encode({code='BAD_ROUND'}) end
    if r.status ~= 'running' then return cjson.encode({code='NOT_RUNNING'}) end
    local opened = #(r.opened or {})
    if opened < 1 then return cjson.encode({code='OPEN_FIRST'}) end

    local mult = 1
    for i=0,opened-1 do
      mult = mult * ((9-i) / (9-tonumber(r.mineCount)-i))
    end
    mult = math.floor(mult * (100+(r.rate or 0))) / 100
    local payout = math.floor(tonumber(r.bet) * mult)
    change(KEYS[1], payout, 'minesWin')
    r.status = 'cashedout'
    r.cashoutMultiplier = mult
    r.payout = payout
    r.finishedAt = tonumber(ARGV[2])
    redis.call('HSET', KEYS[1], 'mines', cjson.encode(r))

    local histRaw = redis.call('HGET', KEYS[1], 'betHistory') or '[]'
    local hist = cjson.decode(histRaw)
    table.insert(hist, 1, {
      game='mines', stakeName=r.stakeName, outcome='win', bet=tonumber(r.bet), mineCount=tonumber(r.mineCount),
      opened=opened, multiplier=mult, payout=payout, profit=payout-tonumber(r.bet),
      startedAt=tonumber(r.startedAt), finishedAt=tonumber(ARGV[2])
    })
    if #hist > 50 then table.remove(hist) end
    redis.call('HSET', KEYS[1], 'betHistory', cjson.encode(hist))
    local bal = tonumber(redis.call('HGET', KEYS[1], 'balance') or '0')
    return cjson.encode({code='OK', balance=bal, multiplier=mult, payout=payout, round=r})
  `;
  const raw = await redis(['EVAL', script, 1, userKey(userId), roundId, now]);
  const result = JSON.parse(raw);
  if (result.round) result.mines = safeMines(result.round);
  delete result.round;
  return result;
}

function generateCrashAt(pct=0) {
  const u = secureRandom();
  const instant=pct?Math.max(0,1-.92*(1+pct/100)):.08;
  if (u < instant) return 1.0; // instant crash is possible
  const v = (u - instant) / (1-instant);
  const raw = 0.97 * Math.max(1,.92*(1+pct/100)) / Math.max(0.000001, 1 - v);
  return Math.min(100, Math.max(1.01, Math.floor(raw * 100) / 100));
}

function currentRocketMultiplier(round, nowMs = Date.now()) {
  if (!round?.startedAt) return 1;
  const elapsed = Math.max(0, (nowMs - Number(round.startedAt)) / 1000);
  return Math.max(1, Math.exp(ROCKET_GROWTH * elapsed));
}

function safeRocket(round, nowMs = Date.now()) {
  if (!round) return null;
  const current = currentRocketMultiplier(round, nowMs);
  const status = round.status || 'running';
  const out = {
    id: round.id,
    bet: Number(round.bet || 0),
    status,
    startedAt: Number(round.startedAt || 0),
    current: Number((status === 'running' ? Math.min(current, Number(round.crashAt || current)) : Number(round.finalMultiplier || round.crashAt || current)).toFixed(2)),
  };
  if (status === 'crashed') out.crashAt = Number(round.crashAt || 1);
  if (status === 'cashedout') {
    out.cashoutMultiplier = Number(round.cashoutMultiplier || 1);
    out.payout = Number(round.payout || 0);
  }
  return out;
}

async function getState(userId) {
  const values = await redis([
    'HMGET',
    userKey(userId),
    'balance',
    'opened',
    'sold',
    'inventory',
    'pending',
    'withdrawals',
    'rocket',
    'betHistory',
    'dailyLastOpened',
    'task_channel',
    'task_chat',
    'shareLastClaimed',
    'mines', 'upgradeLog', 'nextBonus', 'staking', 'stakingCarry', 'directGifts',
  ]);
  const [balance, opened, sold, inventoryRaw, pendingRaw, withdrawalsRaw, rocketRaw, betHistoryRaw, dailyLastOpenedRaw, taskChannelRaw, taskChatRaw, shareLastClaimedRaw, minesRaw, upgradeRaw, nextBonus, stakingRaw, stakingCarry, directRaw] = Array.isArray(values) ? values : [];
  let inventory = [];
  let pending = null;
  let withdrawals = [];
  let rocket = null;
  let betHistory = [];
  let mines = null;
  const dailyLastOpened = Number(dailyLastOpenedRaw || 0);
  const dailyNextAt = dailyLastOpened > 0 ? dailyLastOpened + DAILY_COOLDOWN_MS : 0;
  const shareLastClaimed = Number(shareLastClaimedRaw || 0);
  const shareNextAt = shareLastClaimed > 0 ? shareLastClaimed + SHARE_TASK_COOLDOWN_MS : 0;
  try { inventory = inventoryRaw ? JSON.parse(inventoryRaw) : []; } catch {}
  try { pending = pendingRaw ? JSON.parse(pendingRaw) : null; } catch {}
  try { withdrawals = withdrawalsRaw ? JSON.parse(withdrawalsRaw) : []; } catch {}
  try { rocket = rocketRaw ? JSON.parse(rocketRaw) : null; } catch {}
  try { betHistory = betHistoryRaw ? JSON.parse(betHistoryRaw) : []; } catch {}
  try { mines = minesRaw ? JSON.parse(minesRaw) : null; } catch {}
  return {
    directGifts:JSON.parse(directRaw||'[]'),
    staking:JSON.parse(stakingRaw||'[]'), stakingCarry:Number(stakingCarry||0), stakingNow:Date.now(),
    nextBonus:Number(nextBonus||0), rates:await readRates(), upgradeLog: JSON.parse(upgradeRaw || '[]'), nftEnabled,
    balance: Number(balance || 0),
    opened: Number(opened || 0),
    sold: Number(sold || 0),
    inventory: Array.isArray(inventory) ? inventory : [],
    pending,
    withdrawals: Array.isArray(withdrawals) ? withdrawals : [],
    rocket: safeRocket(rocket),
    mines: safeMines(mines),
    betHistory: Array.isArray(betHistory) ? betHistory : [],
    dailyNextAt,
    dailyAvailable: !dailyNextAt || Date.now() >= dailyNextAt,
    shareNextAt,
    shareAvailable: !shareNextAt || Date.now() >= shareNextAt,
    isAdmin: Number(userId) === ADMIN_TELEGRAM_ID,
    arcadeBeta: Number(userId) === ADMIN_TELEGRAM_ID ? {funds:1000000,items:{'instant-ramen':4,'lunar-snake':2,'ion-gem':2,'toy-bear':2},mult:[6,2,1,.5,.3,.5,1,2,6],levels:[1.2,1.6,2.1,2.8,3.7,5,6.6,8.8],targets:['toy-bear','diamond-ring','ion-gem','loot-bag','heart-locket']} : undefined,
    cowBeta: Number(userId) === ADMIN_TELEGRAM_ID ? {
      points: [100,120,150,185,230,290,370,480,640,850,1000],
      card: "<button type=\"button\" data-game=\"openCow\" style=\"--glow:#309a87\">Коровка<span>Бета ↗</span><img src=\"cow.svg\" alt=\"\"></button>",
      room: `<button hidden id="openCow"></button>
<div id="cowRoom">
 <div id="cowScore"><span id="cowPoints"></span><span id="cowBest"></span></div>
 <div id="cowField"><div id="cowRoad"></div><img id="cowRunner" src="cow.svg" alt="Коровка"></div>
 <div id="cowTip" role="status"></div>
 <button id="cowTap" class="primary"></button>
 <button id="cowTake">Забрать очки</button>
 <p>Нажимай «Шаг», когда следующая полоса свободна. Машина сбивает коровку — очки раунда сгорают. Можно забрать их после любого перехода. Тестовый NFT списывается на первом шаге. При выходе или столкновении сгорает. Выплата только в тестовых ⭐.</p>
</div>`
    } : undefined,
    tasks: {
      channel: String(taskChannelRaw || '') === '1',
      chat: String(taskChatRaw || '') === '1',
    },
  };
}

function isTelegramMember(member) {
  const status = String(member?.status || '');
  if (['creator', 'administrator', 'member'].includes(status)) return true;
  if (status === 'restricted') return member?.is_member !== false;
  return false;
}

async function claimTask(userId, taskId) {
  const task = Object.hasOwn(TASKS,taskId) ? TASKS[taskId] : null;
  if (!task) return { error: 'BAD_TASK' };

  let member;
  try {
    member = await telegram('getChatMember', {
      chat_id: task.chatId,
      user_id: userId,
    });
  } catch (error) {
    console.error('Task membership check failed:', taskId);
    return { error: 'TASK_CHECK_FAILED' };
  }

  if (!isTelegramMember(member)) {
    return { error: 'NOT_SUBSCRIBED' };
  }

  const script = ledger + `
    local claimed = redis.call('HGET', KEYS[1], ARGV[1])
    if claimed == '1' then
      local bal = tonumber(redis.call('HGET', KEYS[1], 'balance') or '0')
      return cjson.encode({already=true, balance=bal})
    end
    redis.call('HSET', KEYS[1], ARGV[1], '1')
    local bal = tonumber(change(KEYS[1], tonumber(ARGV[2]), 'task'))
    return cjson.encode({already=false, balance=bal})
  `;
  const raw = await redis([
    'EVAL', script, 1,
    userKey(userId),
    task.field,
    TASK_REWARD,
  ]);
  return JSON.parse(raw);
}


async function prepareShareTaskMessage(userId) {
  const prepared = await telegram('savePreparedInlineMessage', {
    user_id: userId,
    result: {
      type: 'article',
      id: randomBytes(8).toString('hex'),
      title: 'Lion Gift',
      description: 'Открой Lion и получай подарки ⭐',
      input_message_content: {
        message_text: '🦁 Lion Gift\n🎁 Кейсы и игры в Telegram\n⭐ Открыть Lion: https://t.me/Lion_app_bot',
      },
    },
    allow_user_chats: true,
    allow_group_chats: true,
    allow_channel_chats: true,
  });
  if (!prepared?.id) throw new Error('SHARE_PREPARE_FAILED');
  await redis(['SET',userKey(userId)+':share', '1','EX',300]);
  return prepared;
}

async function claimShareTask(userId) {
  const now = Date.now();
  const script = ledger + `
    local now = tonumber(ARGV[1])
    local cooldown = tonumber(ARGV[2])
    local reward = tonumber(ARGV[3])
    local last = tonumber(redis.call('HGET', KEYS[1], 'shareLastClaimed') or '0')
    if last > 0 and (now - last) < cooldown then
      local bal = tonumber(redis.call('HGET', KEYS[1], 'balance') or '0')
      return cjson.encode({code='COOLDOWN', nextAt=last+cooldown, balance=bal})
    end
    if redis.call('DEL', KEYS[1] .. ':share') ~= 1 then
      return cjson.encode({code='NOT_PREPARED'})
    end
    redis.call('HSET', KEYS[1], 'shareLastClaimed', now)
    local bal = tonumber(change(KEYS[1], reward, 'share'))
    return cjson.encode({code='OK', nextAt=now+cooldown, balance=bal})
  `;
  const raw = await redis(['EVAL', script, 1, userKey(userId), now, SHARE_TASK_COOLDOWN_MS, SHARE_TASK_REWARD]);
  return JSON.parse(raw);
}

async function creditSuccessfulPayment(payment, fromUserId) {
  if (!payment || payment.currency !== 'XTR') return false;
  const parsed = parsePayload(payment.invoice_payload);
  if (!parsed) return false;
  if (parsed.userId !== Number(fromUserId)) return false;
  if (parsed.amount !== Number(payment.total_amount)) return false;
  if (!validTopup(parsed.amount)) return false;

  const chargeId = String(payment.telegram_payment_charge_id || '');
  if (!chargeId) return false;

  // Keep the Telegram charge ID and payment metadata. Telegram explicitly
  // requires telegram_payment_charge_id for future Stars refunds.
  const paymentRecord = {
    chargeId,
    userId: parsed.userId,
    amount: parsed.amount,
    currency: 'XTR',
    invoicePayload: String(payment.invoice_payload || ''),
    createdAt: Date.now(),
    refundedAt: 0,
  };

  const script = ledger + `
    if redis.call('EXISTS', KEYS[1]) == 1 then
      return -1
    end
    local pct=tonumber(redis.call('HGET',KEYS[2],'nextBonus') or '0')
    local bonus=math.floor(tonumber(ARGV[1])*pct/100)
    local record=ARGV[2]
    if bonus>0 then
      local data=cjson.decode(record)
      data.bonus=bonus
      data.bonusPercent=pct
      data.bonusCode=redis.call('HGET',KEYS[2],'nextBonusCode')
      record=cjson.encode(data)
    end
    redis.call('SET', KEYS[1], record)
    redis.call('LPUSH', KEYS[3], ARGV[3])
    local recent=KEYS[2]..':topups'
    local prev=redis.call('HGET',KEYS[2],'lastTopup')
    if prev and redis.call('LLEN',recent)==0 then redis.call('LPUSH',recent,prev) end
    redis.call('LPUSH',recent,ARGV[3])
    redis.call('LTRIM',recent,0,9)
    redis.call('HSET',KEYS[2],'lastTopup',ARGV[3])
    redis.call('LTRIM', KEYS[3], 0, 499)
    local bal=change(KEYS[2], ARGV[1], 'payment')
    if bonus>0 then
      redis.call('HDEL',KEYS[2],'nextBonus','nextBonusCode')
      bal=change(KEYS[2],bonus,'topupBonus')
    end
    return bal
  `;

  await redis([
    'EVAL', script, 3,
    paymentKey(chargeId),
    userKey(parsed.userId),
    'lion:payments',
    parsed.amount,
    JSON.stringify(paymentRecord),
    chargeId,
  ]);
  return true;
}

async function getStoredPayment(chargeId) {
  const raw = await redis(['GET', paymentKey(chargeId)]);
  if (!raw || raw === '1') return null; // old payments were stored only as a marker
  try {
    const payment = JSON.parse(raw);
    return payment && typeof payment === 'object' ? payment : null;
  } catch {
    return null;
  }
}

async function listRecentPayments(limit = 50) {
  limit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 50)));
  const chargeIds = await redis(['LRANGE', 'lion:payments', 0, limit - 1]);
  if (!Array.isArray(chargeIds)) return [];

  const payments = [];
  for (const id of chargeIds) {
    const chargeId = String(id || '');
    if (!chargeId) continue;
    const payment = await getStoredPayment(chargeId);
    if (payment) payments.push(payment);
  }
  return payments;
}

// Build missing history once per player, including payments no longer in the
// 500-entry shared feed. Merge under the same lock as incoming payments.
async function recentTopups(id){
 const key=userKey(id);
 const cursorKey=key+':paymentIndex:v1';
 let cursor=String(await redis(['GET',cursorKey])??'0');
 const deadline=Date.now()+3500;
 for(let page=0;page<16;page++){
   const [next,keys]=cursor==='done'?['0',[]]:await redis(['SCAN',cursor,'MATCH','lion:payment:*','COUNT',500]);
   const raw=await redis(['EVAL',`
     local seen,rows={},{}
     local function add(c)
       if not c or seen[c] then return end
       seen[c]=true
       local raw=redis.call('GET','lion:payment:'..c)
       if not raw then return end
       local ok,p=pcall(cjson.decode,raw)
       if ok and type(p)=='table' and p.userId==tonumber(ARGV[1]) and p.chargeId==c and p.currency=='XTR'
          and type(p.amount)=='number' and p.amount>=1 and type(p.createdAt)=='number' then
         table.insert(rows,{chargeId=c,amount=p.amount,bonus=p.bonus or 0,createdAt=p.createdAt,refunded=tonumber(p.refundedAt or 0)>0,seq=#rows})
       end
     end
     local existing=redis.call('LRANGE',KEYS[2],0,9)
     add(redis.call('HGET',KEYS[1],'lastTopup'))
     for _,c in ipairs(existing) do add(c) end
     local actual=redis.call('GET',KEYS[3]) or '0'
     if actual==ARGV[2] and actual~='done' then
       for i=4,#ARGV do add(ARGV[i]) end
       actual=ARGV[3]=='0' and 'done' or ARGV[3]
     end
     table.sort(rows,function(a,b)
       if a.createdAt==b.createdAt then return a.seq<b.seq end
       return a.createdAt>b.createdAt
     end)
     while #rows>10 do table.remove(rows) end
     local changed=#rows~=#existing
     for i,p in ipairs(rows) do
       if existing[i]~=p.chargeId then changed=true end
       p.seq=nil
       p.refunded=p.refunded or redis.call('EXISTS','lion:refund:'..p.chargeId)==1
       p.pending=redis.call('EXISTS','lion:refund-lock:'..p.chargeId)==1
     end
     if changed then
       redis.call('DEL',KEYS[2])
       for _,p in ipairs(rows) do redis.call('RPUSH',KEYS[2],p.chargeId) end
     end
     if actual~=ARGV[2] then redis.call('SET',KEYS[3],actual) end
     return cjson.encode({cursor=actual,rows=rows})
   `,3,key,key+':topups',cursorKey,id,cursor,String(next),...keys.map(k=>k.slice('lion:payment:'.length))]);
   const data=JSON.parse(raw);
   cursor=data.cursor;
   if(cursor==='done')return Array.isArray(data.rows)?data.rows.filter(p=>validTopup(p.amount)):[];
   if(Date.now()>deadline)break;
 }
 return null;
}

async function latestTopup(id){
  const charge=await redis(['EVAL',`
    local last=redis.call('HGET',KEYS[1],'lastTopup')
    if last then return last end
    for _,c in ipairs(redis.call('LRANGE',KEYS[2],0,499)) do
      local raw=redis.call('GET','lion:payment:'..c)
      if raw then
        local ok,p=pcall(cjson.decode,raw)
        if ok and type(p)=='table' and tostring(p.userId)==ARGV[1] then
          redis.call('HSET',KEYS[1],'lastTopup',c)
          return c
        end
      end
    end
    return false
  `,2,userKey(id),'lion:payments',String(id)]);
  if(!charge)return {error:'NO_TOPUP'};
  const p=await getStoredPayment(charge);
  if(!p||p.userId!==id||p.chargeId!==charge||p.currency!=='XTR'||!validTopup(p.amount))
    return {error:'PAYMENT_NOT_VERIFIED'};
  if(p.refundedAt||await redis(['GET',refundKey(charge)]))return {error:'ALREADY_REFUNDED'};
  return {chargeId:charge,amount:p.amount,bonus:p.bonus||0,createdAt:p.createdAt};
}

export async function refundStarsPayment(targetUserId, chargeId, latestOnly=false) {
  targetUserId = Number(targetUserId);
  chargeId = String(chargeId || '').trim();


  if (!Number.isSafeInteger(targetUserId) || targetUserId <= 0) {
    return { error: 'INVALID_USER_ID' };
  }
  if (!chargeId) return { error: 'MISSING_TELEGRAM_PAYMENT_CHARGE_ID' };

  const already = await redis(['GET', refundKey(chargeId)]);
  if (already) return { error: 'ALREADY_REFUNDED' };

  const stored = await getStoredPayment(chargeId);
  if (stored?.refundedAt) return { error: 'ALREADY_REFUNDED' };

  if (stored?.userId && Number(stored.userId) !== targetUserId) {
    return { error: 'PAYMENT_USER_MISMATCH' };
  }

  if (!stored || stored.chargeId !== chargeId || stored.currency !== 'XTR' ||
      stored.userId !== targetUserId || !validTopup(stored.amount)) {
    return {error:'PAYMENT_NOT_VERIFIED'};
  }
  const amount = stored.amount;
  const lock = latestOnly ? await redis(['EVAL',`
    if ARGV[2]=='recent' then
      local found=false
      for _,c in ipairs(redis.call('LRANGE',KEYS[1]..':topups',0,9)) do
        if c==ARGV[1] then found=true end
      end
      if not found then return 'CHANGED' end
    elseif redis.call('HGET',KEYS[1],'lastTopup')~=ARGV[1] then return 'CHANGED' end
    return redis.call('SET',KEYS[2],'1','NX','EX',120)
  `,2,userKey(targetUserId),'lion:refund-lock:'+chargeId,chargeId,latestOnly==='recent'?'recent':'last'])
    : await redis(['SET', 'lion:refund-lock:' + chargeId, '1', 'NX', 'EX', 120]);
  if(lock==='CHANGED')return {error:'TOPUP_CHANGED'};
  if (lock !== 'OK') return {error:'REFUND_PENDING'};
  if (await redis(['GET', refundKey(chargeId)])) return {error:'ALREADY_REFUNDED'};

  // Telegram refunds the original Stars transaction using the charge ID.
  await telegram('refundStarPayment', {
    user_id: targetUserId,
    telegram_payment_charge_id: chargeId,
  });

  const refundedAt = Date.now();
  const updatedRecord = {
    ...(stored || {}),
    chargeId,
    userId: targetUserId,
    amount: amount > 0 ? amount : Number(stored?.amount || 0),
    currency: 'XTR',
    refundedAt,
  };

  // If the original amount is known, reverse the same amount from the
  // internal Lion balance. A negative balance is allowed if the credited
  // Stars had already been spent; this prevents a refunded payment from
  // leaving free in-app value behind.
  {
    const script = ledger + `
      if redis.call('EXISTS', KEYS[1]) == 1 then
        return cjson.encode({code='ALREADY'})
      end
      local balance = tonumber(change(KEYS[2], -tonumber(ARGV[1]), 'refund'))
      if tonumber(ARGV[4])>0 then balance=change(KEYS[2],-tonumber(ARGV[4]),'bonusReversal') end
      redis.call('SET', KEYS[1], ARGV[2])
      redis.call('SET', KEYS[3], ARGV[3])
      return cjson.encode({code='OK', balance=balance})
    `;
    const raw = await redis([
      'EVAL', script, 3,
      refundKey(chargeId),
      userKey(targetUserId),
      paymentKey(chargeId),
      amount,
      JSON.stringify({ userId: targetUserId, chargeId, amount, refundedAt }),
      JSON.stringify(updatedRecord),Number(stored.bonus||0),
    ]);
    const result = JSON.parse(raw);
    if (result.code !== 'OK') return {error:'ALREADY_REFUNDED'};
    return {
      ok: true,
      refunded: true,
      user_id: targetUserId,
      telegram_payment_charge_id: chargeId,
      amount,
      balanceAdjusted: true,
      balance: Number(result.balance || 0),
      refundedAt,
    };
  }

}

async function updateWithdrawal(requestId, status, ticket = '') {
  const raw = await redis(['GET', withdrawalKey(requestId)]);
  if (!raw) return null;
  let req;
  try { req = JSON.parse(raw); } catch { return null; }
  if (req.status !== 'pending') return req;
  if (!Number.isSafeInteger(req.userId) || req.userId < 1 || req.id !== requestId) return null;

  const script = `
    local reqRaw = redis.call('GET', KEYS[2])
    if not reqRaw then return '' end
    local req = cjson.decode(reqRaw)
    if req.status ~= 'pending' then return reqRaw end

    local listRaw = redis.call('HGET', KEYS[1], 'withdrawals') or '[]'
    local list = cjson.decode(listRaw)
    local invRaw = redis.call('HGET', KEYS[1], 'inventory') or '[]'
    local inv = cjson.decode(invRaw)

    local matched = 0
    for _,row in ipairs(list) do
      if row.id == ARGV[1] and row.status == 'pending' and row.userId == req.userId and
         row.gift and req.gift and row.gift.id == req.gift.id and row.gift.price == req.gift.price then
        matched = matched + 1
      end
    end
    if matched ~= 1 or req.id ~= ARGV[1] or req.userId ~= tonumber(ARGV[5]) then return '' end
    for _,item in ipairs(inv) do if item.id == req.gift.id then return '' end end
    local ticketKey = KEYS[2] .. ':review'
    if ARGV[2] ~= 'rejected' then
      if redis.call('EXISTS',KEYS[1] .. ':ban') == 1 or tonumber(redis.call('HGET',KEYS[1],'balance') or '0') < 0 then
        return cjson.encode({status='blocked'})
      end
      if ARGV[2] == 'review' then
        redis.call('SET',ticketKey,ARGV[4],'EX',300)
        return reqRaw
      end
      if ARGV[4] == '' or redis.call('GET',ticketKey) ~= ARGV[4] then return cjson.encode({status='expired'}) end
    end
    redis.call('DEL',ticketKey)
    for i, row in ipairs(list) do
      if row.id == ARGV[1] then
        row.status = ARGV[2]
        row.updatedAt = tonumber(ARGV[3])
        if ARGV[2] == 'rejected' and row.gift then
          table.insert(inv, row.gift)
        end
      end
    end

    req.status = ARGV[2]
    req.updatedAt = tonumber(ARGV[3])
    redis.call('LPUSH',KEYS[1] .. ':history',cjson.encode({at=req.updatedAt,reason=req.status,ref=req.id}))
    redis.call('LTRIM',KEYS[1] .. ':history',0,199)
    redis.call('HSET', KEYS[1], 'withdrawals', cjson.encode(list))
    if ARGV[2] == 'rejected' then
      redis.call('HSET', KEYS[1], 'inventory', cjson.encode(inv))
    end
    redis.call('SET', KEYS[2], cjson.encode(req))
    return cjson.encode(req)
  `;

  const result = await redis([
    'EVAL', script, 2,
    userKey(req.userId),
    withdrawalKey(requestId),
    requestId,
    status,
    Date.now(),
    ticket,
    req.userId,
  ]);
  if (!result) return null;
  try { return JSON.parse(result); } catch { return req; }
}

async function handleAdminCallback(q) {
  if (Number(q.from?.id) !== ADMIN_TELEGRAM_ID) {
    await telegram('answerCallbackQuery', { callback_query_id: q.id, text: 'Нет доступа', show_alert: true });
    return;
  }

  const m = /^wd:(review|done|reject|confirm):([a-f0-9]{12})(?::([a-f0-9]{12}))?$/.exec(String(q.data || ''));
  if (!m) {
    await telegram('answerCallbackQuery', { callback_query_id: q.id, text: 'Неизвестная команда' });
    return;
  }

  const status = m[1] === 'confirm' ? 'done' : m[1] === 'reject' ? 'rejected' : 'review';
  const ticket = status === 'review' ? randomBytes(6).toString('hex') : m[3];
  const requestId = m[2];
  const req = await updateWithdrawal(requestId, status, ticket);
  if (!req) {
    await telegram('answerCallbackQuery', { callback_query_id: q.id, text: 'Заявка не найдена', show_alert: true });
    return;
  }

  if (req.status === 'pending' && status === 'review') {
    await telegram('answerCallbackQuery',{callback_query_id:q.id,text:'Проверено'}).catch(()=>{});
    await moderation.send([
      'Проверена заявка #'+requestId,'Получатель ID '+req.userId,
      req.gift.name+' · '+req.gift.price+' ⭐','Убедись, что подарок ещё не отправлен.',
      'Отправь вручную и отметь отправку в течение 5 минут. Кнопка сама подарок не отправляет.'
    ].join('\n'),[
      [{text:'Уже отправил',callback_data:'wd:confirm:'+requestId+':'+ticket}],
      [{text:'Отклонить',callback_data:'wd:reject:'+requestId}]
    ]);
    return;
  }
  if (!['done','rejected'].includes(req.status)) {
    await telegram('answerCallbackQuery',{callback_query_id:q.id,show_alert:true,
      text:req.status==='blocked'?'Вывод запрещён. Проверь блокировку и баланс.':'Срок проверки истёк. Проверь заявку заново.'});
    return;
  }
  const statusText = req.status === 'done' ? '✅ ОТПРАВЛЕНО' : '❌ ОТКЛОНЕНО — подарок возвращён пользователю';
  await telegram('answerCallbackQuery', { callback_query_id: q.id, text: statusText });

  if (q.message?.chat?.id && q.message?.message_id) {
    const original = String(q.message.text || '').replace(/\n\nСтатус:[\s\S]*$/, '');
    await telegram('editMessageText', {
      chat_id: q.message.chat.id,
      message_id: q.message.message_id,
      text: `${original}\n\nСтатус: ${statusText}`,
      reply_markup: { inline_keyboard: [] },
    }).catch(() => {});
  }
}

// Separate /start from opening the Mini App. Keep visit metadata out of the ledger.
async function recordVisitor(user,kind) {
  const id=String(user.id);
  if(!/^[1-9][0-9]{0,15}$/.test(id))return;
  const name=[user.first_name,user.last_name].filter(Boolean).join(' ').replace(/[\r\n\u202a-\u202e\u2066-\u2069]/g,' ').slice(0,120);
  const added=await redis(['EVAL',`
    local now=tonumber(ARGV[1])
    local old=tonumber(redis.call('ZSCORE',KEYS[1],ARGV[2]) or '0')
    local added=0
    if now>=old then
      added=redis.call('ZADD',KEYS[1],now,ARGV[2])
      redis.call('HSET',KEYS[2],'name',ARGV[3],'username',ARGV[4])
    end
    local field=ARGV[5]
    if field=='start' and redis.call('SISMEMBER','lion:news:off',ARGV[2])==0 then
      redis.call('SADD','lion:news:users',ARGV[2])
    end
    if now>tonumber(redis.call('HGET',KEYS[2],field) or '0') then
      redis.call('HSET',KEYS[2],field,now)
    end
    if field=='last' and now<tonumber(redis.call('HGET',KEYS[2],'first') or '9999999999999') then
      redis.call('HSET',KEYS[2],'first',now)
    end
    return added
  `,2,'lion:visitors','lion:visitor:'+id,Date.now(),id,name,String(user.username||'').slice(0,64),kind])
    .catch(()=>console.error('Visitor tracking unavailable'));
  if(Number(added)!==1 || Number(id)===ADMIN_TELEGRAM_ID || user.is_bot)return;
  const handle=/^[a-zA-Z0-9_]{1,32}$/.test(user.username||'')?'@'+user.username:'Без юзернейма';
  const text=['🦁 Новый игрок в Lion Gift',name,handle,'ID '+id,
    kind==='start'?'Отправил /start':'Открыл мини-приложение'].filter(Boolean).join('\n');
  await telegram('sendMessage',{chat_id:ADMIN_TELEGRAM_ID,text})
    .catch(()=>console.error('New player notification unavailable'));
}

async function listVisitors(offset) {
  const raw=await redis(['EVAL',`
    local ids=redis.call('ZREVRANGE',KEYS[1],ARGV[1],tonumber(ARGV[1])+24)
    local rows={}
    for _,id in ipairs(ids) do
      local p=redis.call('HMGET','lion:visitor:'..id,'name','username','first','last','start')
      table.insert(rows,{id=id,name=p[1],username=p[2],first=tonumber(p[3] or '0'),last=tonumber(p[4] or '0'),
        start=tonumber(p[5] or '0'),balance=tonumber(redis.call('HGET','lion:user:'..id,'balance') or '0')})
    end
    return cjson.encode({total=redis.call('ZCARD',KEYS[1]),rows=rows})
  `,1,'lion:visitors',offset]);
  const data=JSON.parse(raw);
  if(!Array.isArray(data.rows))data.rows=[];
  return data;
}

async function welcome(request, update) {
  const m = update.message;
  if (m?.chat?.type !== 'private' || m.from?.is_bot || m.chat.id !== m.from?.id ||
      !/^\/start(?:@Lion_app_bot)?(?:\s+.*)?$/i.test(m.text?.trim() || '')) return false;
  const origin = productionOrigin(request);
  const muted=await redis(['SISMEMBER','lion:news:off',m.from.id]);
  const keyboard = { inline_keyboard: [
    [{text:'🦁 Открыть бота', web_app:{url:origin + '/'}}],
    [{text:'💬 Наш чат', url:'https://t.me/' + TASKS.chat.chatId.slice(1)},
     {text:'📢 Наш канал', url:'https://t.me/' + TASKS.channel.chatId.slice(1)}],
    [{text:'🎬 Расценки в TikTok',callback_data:'tiktok_rates'}],
    ...(muted?[[{text:'🔔 Подписаться на новости',callback_data:'news:on'}]]:[])
  ]};
  const text = '🦁 Добро пожаловать в Lion!\n\nОткрывай кейсы, играй на арене и выполняй задания. В чате можно пообщаться с игроками, а в канале — следить за новостями.';
  const common = {chat_id:m.chat.id, reply_markup:keyboard};
  const key = 'lion:welcome:' + update.update_id;
  if (!await redis(['SET',key,'1','NX','EX',86400])) return true;
  await recordVisitor(m.from,'start');
  try {
    await telegram('sendVideo', {...common, video:origin+'/lion-banner-6s.mp4', supports_streaming:true, caption:text});
  } catch {
    try {
      await telegram('sendMessage', {...common, text});
    } catch (error) {
      await redis(['DEL',key]);
      throw error;
    }
  }
  return true;
}


const tiktokKey='lion:tiktok:rates';
async function tiktokMenu({message:m,callback_query:q,update_id}){
  if(m?.chat?.type==='private'&&m.chat.id===ADMIN_TELEGRAM_ID&&m.from?.id===ADMIN_TELEGRAM_ID&&
     /^\/ttrates(?:@Lion_app_bot)?(?:\s|$)/i.test(m.text||'')){
    const rates=m.text.replace(/^\S+\s*/,'').trim();
    if(!rates||rates.length>3500){
      await telegram('sendMessage',{chat_id:m.chat.id,text:'После /ttrates укажи сумму за просмотры, валюту и условия выплаты одним сообщением до 3500 символов.'});
    }else{
      await redis(['SET',tiktokKey,rates]);
      await telegram('sendMessage',{chat_id:m.chat.id,text:'Расценки в TikTok обновлены.'});
    }
    return true;
  }
  if(q?.data!=='tiktok_rates')return false;
  await telegram('answerCallbackQuery',{callback_query_id:q.id}).catch(()=>{});
  if(q.message?.chat?.type!=='private'||q.message.chat.id!==q.from?.id)return true;
  const key='lion:tiktok:click:'+update_id;
  if(!await redis(['SET',key,'1','NX','EX',86400]))return true;
  try{
    const rates=await redis(['GET',tiktokKey]);
    await telegram('sendMessage',{chat_id:q.from.id,
      text:'🎬 TikTok · Выплаты авторам за просмотры\n\n'+(rates||'За 1 000 просмотров ролика с геймплеем Lion Gift платим эквивалент 1 доллара США в криптовалюте GRAM.\n\nВопросы о выплатах можно задать в чате Lion Gift.'),
      reply_markup:{inline_keyboard:[[{text:'💬 Наш чат',url:'https://t.me/'+TASKS.chat.chatId.slice(1)}]]}});
  }catch(e){await redis(['DEL',key]);throw e}
  return true;
}

async function handleWebhook(request) {
  const secret = request.headers.get('x-telegram-bot-api-secret-token') || '';
  if (!BOT_TOKEN || !/^[a-f0-9]{64}$/.test(secret) || !safeHexEqual(secret, webhookSecret())) return reply({ ok: false }, 403);

  const update = await readObject(request, 262144);
  if (!Number.isSafeInteger(update.update_id)) return reply({error:'INVALID_UPDATE'},400);

  if(update.message?.unique_gift){
    await recordDirectGift(redis,telegram,update.message,ADMIN_TELEGRAM_ID);
    return reply({ok:true});
  }
  if(update.business_connection){
    const bc=update.business_connection;
    if(bc.user?.username?.toLowerCase()==='lion_ralayer'&&bc.id&&bc.is_enabled){
      await redis(['SET','lion:relay:connection',bc.id]);
    }
    return reply({ok:true});
  }
  if(await subscription(redis,telegram,update))return reply({ok:true});
  if(await tiktokMenu(update))return reply({ok:true});
  if (update.message?.text && await welcome(request, update)) return reply({ok:true});
  if (update.message?.text) await moderation.message(update.message,update.update_id);
  if (update.callback_query) {
    if (await moderation.callback(update.callback_query,update.update_id)) return reply({ok:true});
    await handleAdminCallback(update.callback_query);
    return reply({ ok: true });
  }

  if (update.pre_checkout_query) {
    const q = update.pre_checkout_query;
    const parsed = parsePayload(q.invoice_payload);
    const valid = Boolean(
      parsed &&
      q.currency === 'XTR' &&
      validTopup(Number(q.total_amount)) &&
      parsed.amount === Number(q.total_amount) &&
      parsed.userId === Number(q.from?.id)
    );

    await telegram('answerPreCheckoutQuery', valid
      ? { pre_checkout_query_id: q.id, ok: true }
      : {
          pre_checkout_query_id: q.id,
          ok: false,
          error_message: 'Не удалось проверить платёж. Попробуйте снова.',
        }
    );
    return reply({ ok: true });
  }

  const payment = update.message?.successful_payment;
  if (payment) {
    await creditSuccessfulPayment(payment, update.message?.from?.id);
  }

  return reply({ ok: true });
}

async function createWithdrawal(user, itemId, request) {
  try { await ensureWebhook(request); }
  catch { return {error:'UNAVAILABLE'}; }
  const userId = Number(user.id);
  const requestId = randomBytes(6).toString('hex');
  const createdAt = Date.now();
  const displayName = [user.first_name, user.last_name].filter(Boolean).join(' ').replace(/[\r\n\u202a-\u202e\u2066-\u2069]/g,' ').slice(0,100) || 'Пользователь';
  const username = user.username ? `@${user.username}` : 'нет username';

  const script = `
    local invRaw = redis.call('HGET', KEYS[1], 'inventory') or '[]'
    local inv = cjson.decode(invRaw)
    local found = nil
    local out = {}
    for i, item in ipairs(inv) do
      if not found and item.id == ARGV[1] then
        found = item
      else
        table.insert(out, item)
      end
    end
    if not found then return '' end
    for _,item in ipairs(out) do
      if item.id == found.id then return 'CONFLICT' end
    end

    local listRaw = redis.call('HGET', KEYS[1], 'withdrawals') or '[]'
    local list = cjson.decode(listRaw)
    if tonumber(redis.call('HGET',KEYS[1],'balance') or '0') < 0 then return 'DEBT' end
    if redis.call('EXISTS',KEYS[1] .. ':ban') == 1 then return 'BLOCKED' end
    if redis.call('EXISTS',KEYS[2]) == 1 then return 'CONFLICT' end
    local randomNFT=found.key=='premium-nft' and found.withdrawOnly and found.price==0
    if not randomNFT and (not tonumber(found.price) or tonumber(found.price)<=0) then return 'INVALID_GIFT' end
    for _,row in ipairs(list) do
      if row.status == 'pending' then return 'PENDING' end
      if row.status == 'done' and row.gift and row.gift.id == found.id then return 'CONFLICT' end
    end
    local req = {
      id = ARGV[2],
      userId = tonumber(ARGV[3]),
      username = ARGV[4],
      displayName = ARGV[5],
      gift = found,
      status = 'pending',
      createdAt = tonumber(ARGV[6])
    }
    table.insert(list, 1, req)
    redis.call('LPUSH',KEYS[1] .. ':history',cjson.encode({at=req.createdAt,reason='request',ref=req.id}))
    redis.call('LTRIM',KEYS[1] .. ':history',0,199)
    redis.call('HSET', KEYS[1], 'inventory', cjson.encode(out))
    redis.call('HSET', KEYS[1], 'withdrawals', cjson.encode(list))
    redis.call('SET', KEYS[2], cjson.encode(req))
    return cjson.encode(req)
  `;

  const raw = await redis([
    'EVAL', script, 2,
    userKey(userId),
    withdrawalKey(requestId),
    itemId,
    requestId,
    userId,
    username,
    displayName,
    createdAt,
  ]);
  if (!raw) return null;
  if (['DEBT','BLOCKED','PENDING','CONFLICT','INVALID_GIFT'].includes(raw)) {
    if (raw !== 'PENDING') await moderation.alert(userId,'Вывод остановлен — '+raw);
    return {error:raw};
  }
  const req = JSON.parse(raw);

  const text = [
    '🎁 НОВАЯ ЗАЯВКА НА ВЫВОД',
    '',
    `Пользователь: ${displayName}`,
    `Username: ${username}`,
    `Telegram ID: ${userId}`,
    `Подарок: ${req.gift?.emoji || '🎁'} ${req.gift?.name || 'Gift'}`,
    `Стоимость: ${Number(req.gift?.price || 0)} ⭐`,
    `ID заявки: #${requestId}`,
  ].join('\n');

  try {
    await telegram('sendMessage', {
      chat_id: ADMIN_TELEGRAM_ID,
      text,
      reply_markup: {
        inline_keyboard: [[
          { text: 'Проверить заявку', callback_data: `wd:review:${requestId}` },
          { text: '❌ Отклонить', callback_data: `wd:reject:${requestId}` },
        ]],
      },
    });
  } catch (error) {
    // Return gift if admin notification could not be delivered.
    const restored=await updateWithdrawal(requestId,'rejected').catch(()=>null);
    return {error:restored?.status==='rejected'?'RETURNED':'CHECK_STATUS'};
  }

  return req;
}

async function rocketCashout(userId, roundId) {
  const now = Date.now();
  const script = ledger + `
    local raw = redis.call('HGET', KEYS[1], 'rocket')
    if not raw or raw == '' then return cjson.encode({code='NO_ROUND'}) end
    local round = cjson.decode(raw)
    if round.id ~= ARGV[1] then return cjson.encode({code='ROUND_MISMATCH'}) end
    if round.status ~= 'running' then return cjson.encode({code='NOT_RUNNING', status=round.status, crashAt=round.crashAt}) end

    local elapsed = math.max(0, (tonumber(ARGV[2]) - tonumber(round.startedAt)) / 1000)
    local current = math.exp(tonumber(ARGV[3]) * elapsed)
    if current >= tonumber(round.crashAt) then
      round.status = 'crashed'
      round.finalMultiplier = tonumber(round.crashAt)
      round.crashedAt = tonumber(ARGV[2])
      redis.call('HSET', KEYS[1], 'rocket', cjson.encode(round))
      return cjson.encode({code='CRASHED', crashAt=round.crashAt})
    end

    local mult = math.floor(current * 100) / 100
    if mult < 1 then mult = 1 end
    local payout = math.floor(tonumber(round.bet) * mult)
    round.status = 'cashedout'
    round.cashoutMultiplier = mult
    round.finalMultiplier = mult
    round.payout = payout
    round.cashedOutAt = tonumber(ARGV[2])
    change(KEYS[1], payout, 'rocketWin')
    if not round.historyRecorded then
      local histRaw = redis.call('HGET', KEYS[1], 'betHistory') or '[]'
      local hist = cjson.decode(histRaw)
      table.insert(hist, 1, {
        game = 'rocket',
        outcome = 'win',
        bet = tonumber(round.bet),
        multiplier = tonumber(mult),
        payout = tonumber(payout),
        profit = tonumber(payout) - tonumber(round.bet),
        startedAt = tonumber(round.startedAt),
        finishedAt = tonumber(ARGV[2])
      })
      if #hist > 50 then table.remove(hist) end
      redis.call('HSET', KEYS[1], 'betHistory', cjson.encode(hist))
      round.historyRecorded = true
    end
    redis.call('HSET', KEYS[1], 'rocket', cjson.encode(round))
    local bal = tonumber(redis.call('HGET', KEYS[1], 'balance') or '0')
    return cjson.encode({code='OK', payout=payout, multiplier=mult, balance=bal})
  `;
  const raw = await redis(['EVAL', script, 1, userKey(userId), roundId, now, ROCKET_GROWTH]);
  return JSON.parse(raw);
}


function normalizePromoCode(value) {
  return String(value || '').trim().toUpperCase();
}
function promoKey(code) {
  return `lion:promo:${code}`;
}
function promoUsersKey(code) {
  return `lion:promo:${code}:users`;
}
function assertAdmin(userId) {
  if (Number(userId) !== ADMIN_TELEGRAM_ID) throw new Error('FORBIDDEN');
}
async function getPromo(code) {
  const values = await redis(['HMGET', promoKey(code), 'reward', 'limit', 'used', 'expiresAt', 'active', 'createdAt', 'kind']);
  if (!Array.isArray(values) || values.every(v => v === null || typeof v === 'undefined')) return null;
  const [reward, limit, used, expiresAt, active, createdAt, kind] = values;
  return {
    code,
    kind:kind||'fixed', reward: Number(reward || 0),
    limit: Number(limit || 0),
    used: Number(used || 0),
    expiresAt: Number(expiresAt || 0),
    active: String(active || '0') === '1',
    createdAt: Number(createdAt || 0),
  };
}
async function listPromos() {
  const codesRaw = await redis(['SMEMBERS', 'lion:promos']);
  const codes = Array.isArray(codesRaw) ? codesRaw.map(normalizePromoCode).filter(Boolean) : [];
  const promos = [];
  for (const code of codes) {
    const promo = await getPromo(code);
    if (promo) promos.push(promo);
  }
  return promos.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
}
async function activatePromo(userId, rawCode) {
  const code = normalizePromoCode(rawCode);
  if (!/^[A-Z0-9_-]{3,24}$/.test(code)) return { error: 'BAD_PROMO_CODE' };
  const now = Date.now();
  const script = ledger + `
    local reward = tonumber(redis.call('HGET', KEYS[1], 'reward') or '0')
    if reward <= 0 then return cjson.encode({code='PROMO_NOT_FOUND'}) end
    local active = redis.call('HGET', KEYS[1], 'active') or '0'
    if active ~= '1' then return cjson.encode({code='PROMO_INACTIVE'}) end
    local expiresAt = tonumber(redis.call('HGET', KEYS[1], 'expiresAt') or '0')
    if expiresAt > 0 and tonumber(ARGV[2]) >= expiresAt then return cjson.encode({code='PROMO_EXPIRED'}) end
    local lim = tonumber(redis.call('HGET', KEYS[1], 'limit') or '0')
    local used = tonumber(redis.call('HGET', KEYS[1], 'used') or '0')
    if lim > 0 and used >= lim then return cjson.encode({code='PROMO_LIMIT'}) end
    if redis.call('SISMEMBER', KEYS[3], ARGV[1]) == 1 then return cjson.encode({code='PROMO_ALREADY_USED'}) end
    local percent=redis.call('HGET',KEYS[1],'kind')=='percent'
    if percent and redis.call('HEXISTS',KEYS[2],'nextBonus')==1 then
      return cjson.encode({code='BONUS_PENDING'})
    end
    redis.call('SADD', KEYS[3], ARGV[1])
    redis.call('HINCRBY', KEYS[1], 'used', 1)
    if percent then
      redis.call('HSET',KEYS[2],'nextBonus',reward,'nextBonusCode',ARGV[3])
      return cjson.encode({code='OK',percent=reward})
    end
    local bal = change(KEYS[2], reward, 'promo')
    return cjson.encode({code='OK', reward=reward, balance=bal})
  `;
  const raw = await redis(['EVAL', script, 3, promoKey(code), userKey(userId), promoUsersKey(code), String(userId), now, code]);
  const result = JSON.parse(raw);
  if (result.code !== 'OK') return { error: result.code };
  return { code, percent:Number(result.percent||0), reward: Number(result.reward || 0), balance: Number(result.balance || 0) };
}

const ratesKey='lion:rtp:v1';
async function readRates(){return settings(await redis(['GET',ratesKey]))}
async function handleAction(request, action) {
  const user = authUser(request);
  const userId = Number(user.id);
  if (action.startsWith('admin-') && userId !== ADMIN_TELEGRAM_ID) {
    await moderation.alert(userId, 'Запрос к административной команде без прав');
    return reply({error:'FORBIDDEN'},403);
  }
  const read = ['state','arena-status','rocket-status','admin-list-payments','admin-list-promos'].includes(action);
  if (request.method !== (read ? 'GET' : 'POST')) return reply({error:'METHOD'},405);
  const bucket = action.startsWith('admin-') ? 'admin' : read ? 'read' : 'write';
  const denied = await moderation.check(userId,bucket,read ? 120 : bucket === 'admin' ? 10 : 40);
  if (denied) return reply({error:denied},denied==='BLOCKED'?403:429);

  if(action==='staking-start'||action==='staking-close'){
    const result=await staking(redis,userKey(userId),action,await readObject(request));
    if(result.error)return reply(result,409);
    return reply({...await getState(userId),stakingResult:result});
  }
  if(action==='admin-broadcast'){
    const result=await broadcast(redis,telegram,await readObject(request));
    return reply(result,result.error?409:200);
  }
  if(action==='admin-finance')return reply(await financeReport(redis));
  if(action==='admin-relay-check'){
    await ensureWebhook(request);
    const id=await redis(['GET','lion:relay:connection']);
    if(!id)return reply({connected:false});
    const bc=await telegram('getBusinessConnection',{business_connection_id:id});
    if(!bc.is_enabled||bc.id!==id||bc.user?.username?.toLowerCase()!=='lion_ralayer')
      return reply({connected:false});
    if(!bc.rights?.can_view_gifts_and_stars)return reply({connected:true,readable:false});
    const page=await telegram('getBusinessAccountGifts',{business_connection_id:id,limit:1,
      exclude_unlimited:true,exclude_limited_upgradable:true,exclude_limited_non_upgradable:true});
    return reply({connected:true,readable:true,count:page.total_count});
  }
  if(action==='my-collectibles'){
    const {offset=''}=await readObject(request);
    if(typeof offset!=='string'||offset.length>1024)return reply({error:'BAD_OFFSET'},400);
    try{
      const page=await telegram('getUserGifts',{user_id:userId,offset,limit:24,
        exclude_unlimited:true,exclude_limited_upgradable:true,exclude_limited_non_upgradable:true});
      const gifts=[];
      for(const item of page.gifts){
        if(item.type!=='unique'||!item.gift)continue;
        const {base_name,name,number}=item.gift;
        const ref=catalog.find(g=>g.withdrawOnly&&g.name===base_name);
        gifts.push({title:base_name,name,number,key:ref?.key,estimate:ref?.baseStars,
          paid:item.last_resale_currency==='XTR'?item.last_resale_amount:undefined});
      }
      return reply({gifts,next:page.next_offset||''});
    }catch{return reply({error:'GIFTS_UNAVAILABLE'},502)}
  }
  if(action==='admin-rtp'){
    const {game,value}=await readObject(request);
    if(!levels.includes(value)||!(game==='all'||games.includes(game)))return reply({error:'BAD_RATE'},400);
    const keys=game==='all'?games:[game];
    const raw=await redis(['EVAL',`
      local r=cjson.decode(redis.call('GET',KEYS[1]) or '{}')
      for i=2,#ARGV do r[ARGV[i]]=tonumber(ARGV[1]) end
      local out=cjson.encode(r)
      redis.call('SET',KEYS[1],out)
      return out`,1,ratesKey,value,...keys]);
    return reply({rates:settings(raw)});
  }
  const mode=({'open-case':'cases','triple-case':'cases','premium-roulette':'cases','oracle-case':'cases','nft-case':'cases','upgrade-gift':'upgrade','mines-start':'mines',plinko:'plinko'})[action];
  const rates=mode||action.startsWith('rocket-')||action.includes('arena')||action==='state'?await readRates():{};
  if(mode&&Number(request.headers.get('x-lion-rate')||0)!==rates[mode])
    return reply({error:'Условия изменились. Обновите игру.',rates},409);
  if (['arena-status','arena-join','admin-arena-fund'].includes(action)) {
    const result=await sharedArena(redis,user,action.split('-').pop(),read?{}:await readObject(request),userId===ADMIN_TELEGRAM_ID,rates.arena);
    return reply(result,result.error?409:200);
  }

  if (action === 'state') {
    if (await redis(['EXISTS','lion:arena:v1:room'])) await sharedArena(redis,user,'status',{},false,rates.arena);
    // A returning bettor may have reached an automatic exit with the app closed.
    if (await redis(['HEXISTS','lion:flight:v1:seats',userKey(userId)])) {
      await sharedRocket(redis,user,'status',{},ROCKET_GROWTH,generateCrashAt(rates.rocket),rates.rocket);
    }
    if (userId === ADMIN_TELEGRAM_ID && process.env.VERCEL_ENV === 'production') {
      await ensureWebhook(request).catch(() => console.error('Admin webhook setup failed'));
    }
    const state=await getState(userId);
    if(request.headers.get('x-lion-launch')==='1'){
      await recordVisitor(user,'last');
      await recheckDirectGift(redis,telegram,userId,state.directGifts).catch(()=>{});
    }
    return reply(state);
  }

  if(action==='plinko'){
    const result=await playPlinko(redis,userKey(userId),await readObject(request),rates.plinko);
    return reply(result,result.error==='INSUFFICIENT_BALANCE'?402:result.error?400:200);
  }

  if(action==='admin-visitors'){
    assertAdmin(userId);
    const {offset=0}=await readObject(request);
    if(!Number.isSafeInteger(offset)||offset<0||offset>100000000)return reply({error:'INVALID_OFFSET'},400);
    return reply(await listVisitors(offset));
  }

  if (action === 'admin-list-payments') {
    assertAdmin(userId);
    const url = new URL(request.url);
    const limit = Number(url.searchParams.get('limit') || 50);
    return reply({ payments: await listRecentPayments(limit) });
  }

  if(action==='admin-reset-my-stats'){
    assertAdmin(userId);
    const body=await readObject(request);
    if(body.confirm!==true||body.userId!==undefined)return reply({error:'INVALID'},400);
    const key=userKey(userId);
    await redis(['EVAL',`
      local old=redis.call('HMGET',KEYS[1],'opened','sold','betHistory','upgradeLog')
      redis.call('LPUSH',KEYS[2],cjson.encode({at=ARGV[1],data=old}))
      redis.call('LTRIM',KEYS[2],0,9)
      redis.call('HDEL',KEYS[1],'opened','sold','betHistory','upgradeLog')
      return 1
    `,2,key,key+':statsResets',Date.now()]);
    return reply(await getState(userId));
  }

  if(['admin-last-topup','admin-refund-last','admin-recent-topups','admin-refund-selected'].includes(action)){
    assertAdmin(userId);
    const body=await readObject(request);
    const id=Number(body.userId);
    if(!/^[1-9]\d*$/.test(String(body.userId))||!Number.isSafeInteger(id))
      return reply({error:'INVALID_USER_ID'},400);
    if(action==='admin-recent-topups'||action==='admin-refund-selected'){
      const payments=await recentTopups(id);
      if(!payments)return reply({error:'INDEXING'},409);
      if(action==='admin-recent-topups')return reply({userId:String(id),payments});
      const selected=payments.find(p=>p.chargeId===body.chargeId);
      if(!selected||selected.amount!==body.amount||selected.bonus!==body.bonus)
        return reply({error:'TOPUP_CHANGED'},409);
      const result=await refundStarsPayment(id,selected.chargeId,'recent');
      return reply(result,result.error?409:200);
    }
    const p=await latestTopup(id);
    if(p.error)return reply(p,409);
    if(action==='admin-last-topup')return reply(p);
    if(p.chargeId!==body.chargeId||p.amount!==body.amount)return reply({error:'TOPUP_CHANGED'},409);
    const result=await refundStarsPayment(id,p.chargeId,true);
    return reply(result,result.error?409:200);
  }

  if (action === 'admin-refund-stars') {
    assertAdmin(userId);
    if (request.method !== 'POST') return reply({ error: 'METHOD' }, 405);
    const body = await readObject(request);
    const result = await refundStarsPayment(
      body.user_id,
      body.telegram_payment_charge_id,
    );
    if (result.error === 'INVALID_USER_ID' || result.error === 'MISSING_TELEGRAM_PAYMENT_CHARGE_ID') {
      return reply({ error: result.error }, 400);
    }
    if (result.error) return reply({ error: result.error }, 409);

    return reply(result);
  }

  if (action === 'activate-promo') {
    if (request.method !== 'POST') return reply({ error: 'METHOD' }, 405);
    const body = await readObject(request);
    const result = await activatePromo(userId, body.code);
    if (result.error) {
      const status = result.error === 'BAD_PROMO_CODE' ? 400 : result.error === 'PROMO_NOT_FOUND' ? 404 : 409;
      return reply({ error: result.error }, status);
    }
    const state = await getState(userId);
    return reply({ ...state, promoCode: result.code, promoReward: result.reward, promoPercent:result.percent });
  }

  if (action === 'admin-list-promos') {
    assertAdmin(userId);
    return reply({ promos: await listPromos() });
  }

  if (action === 'admin-create-promo') {
    assertAdmin(userId);
    if (request.method !== 'POST') return reply({ error: 'METHOD' }, 405);
    const body = await readObject(request);
    const code = normalizePromoCode(body.code);
    const kind=body.kind??'fixed';
    if(!['fixed','percent'].includes(kind))return reply({error:'BAD_PROMO_KIND'},400);
    const reward = Number(body.reward);
    const limit = Math.floor(Number(body.limit || 0));
    const expiresAt = Math.floor(Number(body.expiresAt || 0));
    const now = Date.now();
    if (!/^[A-Z0-9_-]{3,24}$/.test(code)) return reply({ error: 'BAD_PROMO_CODE' }, 400);
    if (!Number.isInteger(reward) || reward < 1 || reward > (kind==='percent'?100:10000000)) return reply({ error: 'BAD_PROMO_REWARD' }, 400);
    if (!Number.isInteger(limit) || limit < 0 || limit > 1000000) return reply({ error: 'BAD_PROMO_LIMIT' }, 400);
    if (expiresAt && (!Number.isFinite(expiresAt) || expiresAt <= now)) return reply({ error: 'BAD_PROMO_EXPIRY' }, 400);
    const existing = await redis(['EXISTS', promoKey(code)]);
    if (Number(existing) === 1) return reply({ error: 'PROMO_EXISTS' }, 409);
    await redis(['HSET', promoKey(code), 'kind',kind,'reward', reward, 'limit', limit, 'used', 0, 'expiresAt', expiresAt || 0, 'active', 1, 'createdAt', now, 'createdBy', userId]);
    await redis(['SADD', 'lion:promos', code]);
    return reply({ promo: await getPromo(code) });
  }

  if (action === 'admin-set-promo-active') {
    assertAdmin(userId);
    if (request.method !== 'POST') return reply({ error: 'METHOD' }, 405);
    const body = await readObject(request);
    const code = normalizePromoCode(body.code);
    if (!/^[A-Z0-9_-]{3,24}$/.test(code)) return reply({ error: 'BAD_PROMO_CODE' }, 400);
    const exists = await redis(['EXISTS', promoKey(code)]);
    if (Number(exists) !== 1) return reply({ error: 'PROMO_NOT_FOUND' }, 404);
    await redis(['HSET', promoKey(code), 'active', body.active ? 1 : 0]);
    return reply({ promo: await getPromo(code) });
  }

  if (action === 'create-invoice') {
    const body = await readObject(request);
    const amount = body.amount;
    if (!validTopup(amount)) return reply({ error: 'BAD_AMOUNT' }, 400);

    await ensureWebhook(request);
    const nonce = randomBytes(8).toString('hex');
    const invoiceUrl = await telegram('createInvoiceLink', {
      title: `Пополнение Lion — ${amount} ⭐`,
      description: `Внутренний баланс Lion: +${amount} ⭐`,
      payload: `lion:${userId}:${amount}:${nonce}`,
      provider_token: '',
      currency: 'XTR',
      prices: [{ label: `${amount} ⭐`, amount }],
    });
    return reply({ invoiceUrl });
  }

  if (action === 'prepare-share-task') {
    if (request.method !== 'POST') return reply({ error: 'METHOD' }, 405);
    const state = await getState(userId);
    if (!state.shareAvailable) {
      return reply({ error: 'SHARE_COOLDOWN', nextAt: Number(state.shareNextAt || 0), balance: Number(state.balance || 0) }, 409);
    }
    try {
      const prepared = await prepareShareTaskMessage(userId);
      return reply({ preparedMessageId: prepared.id, expirationDate: Number(prepared.expiration_date || 0) });
    } catch (error) {
      console.error('prepare share task failed:');
      return reply({ error: 'SHARE_PREPARE_FAILED' }, 502);
    }
  }

  if (action === 'claim-share-task') {
    if (request.method !== 'POST') return reply({ error: 'METHOD' }, 405);
    const result = await claimShareTask(userId);
    if (result.code === 'NOT_PREPARED') return reply({error:'SHARE_NOT_PREPARED'},409);
    if (result.code === 'COOLDOWN') return reply({ error: 'SHARE_COOLDOWN', nextAt: Number(result.nextAt || 0), balance: Number(result.balance || 0) }, 409);
    const state = await getState(userId);
    return reply({ ...state, rewarded: true, reward: SHARE_TASK_REWARD });
  }

  if (action === 'check-task') {
    if (request.method !== 'POST') return reply({ error: 'METHOD' }, 405);
    const body = await readObject(request);
    const taskId = String(body.task || '');
    const result = await claimTask(userId, taskId);

    if (result.error === 'BAD_TASK') return reply({ error: 'BAD_TASK' }, 400);
    if (result.error === 'NOT_SUBSCRIBED') return reply({ error: 'NOT_SUBSCRIBED' }, 409);
    if (result.error === 'TASK_CHECK_FAILED') return reply({ error: 'TASK_CHECK_FAILED' }, 502);

    const state = await getState(userId);
    return reply({ ...state, taskAlready: Boolean(result.already), task: taskId, reward: TASK_REWARD });
  }

  if (action === 'triple-case') {
    const {kind,caseId,total,attempt}=await readObject(request);
    if(typeof attempt!=='string'||!/^([a-f0-9]{32})$/.test(attempt))return reply({error:'INVALID'},400);
    const entry=kind==='nft-case'?[...nftCases,...binaryCases].find(c=>c.id===caseId):null;
    const base=kind==='open-case';
    if(!entry&&!base&&!['oracle-case','premium-roulette'].includes(kind))return reply({error:'INVALID'},400);
    const cost=3*(entry?entry.cost:base?CASE_COST:PREMIUM_ROULETTE_COST);
    if(total!==cost)return reply({error:'CASE_PRICE_CHANGED'},409);
    const pool=entry?casePool(entry):kind==='oracle-case'?ORACLE_PRIZES:PREMIUM_PRIZES;
    const prizes=Array.from({length:3},()=>{
      const prize=base?pickPrize(rates.cases):pickPremiumPrize(pool,kind,rates.cases);
      if(entry)prize.caseId=entry.id;
      return prize;
    });
    const key=userKey(userId);
    const result=await redis(['EVAL',ledger+`
      if redis.call('EXISTS',KEYS[2])==1 then return -3 end
      local pending=redis.call('HGET',KEYS[1],'pending')
      if pending and pending~='' then return -2 end
      if tonumber(redis.call('HGET',KEYS[1],'balance') or '0')<tonumber(ARGV[1]) then return -1 end
      local inv=cjson.decode(redis.call('HGET',KEYS[1],'inventory') or '[]')
      for _,gift in ipairs(cjson.decode(ARGV[2])) do
        if not gift.nothing then table.insert(inv,gift) end
      end
      local items=#inv>0 and cjson.encode(inv) or '[]'
      local bal=change(KEYS[1],-tonumber(ARGV[1]),ARGV[3])
      redis.call('HSET',KEYS[1],'inventory',items)
      redis.call('HINCRBY',KEYS[1],'opened',3)
      redis.call('SET',KEYS[2],'1','EX',86400)
      return bal
    `,2,key,key+':triple:'+attempt,cost,JSON.stringify(prizes),base?'box':'premium']);
    const balance=Number(result);
    if(balance<0)return reply({error:['','INSUFFICIENT_BALANCE','PENDING_PRIZE','ALREADY_OPENED'][-balance]},balance===-1?402:409);
    return reply({prizes,balance});
  }

  if (action === 'open-case') {
    const prize = pickPrize(rates.cases);
    const prizeJson = JSON.stringify(prize);
    const script = ledger + `
      local bal = tonumber(redis.call('HGET', KEYS[1], 'balance') or '0')
      local pending = redis.call('HGET', KEYS[1], 'pending')
      if pending and pending ~= '' then return -2 end
      if bal < tonumber(ARGV[1]) then return -1 end
      change(KEYS[1], -tonumber(ARGV[1]), 'box')
      redis.call('HINCRBY', KEYS[1], 'opened', 1)
      if ARGV[3] == '1' then
        redis.call('HDEL', KEYS[1], 'pending')
      else
        redis.call('HSET', KEYS[1], 'pending', ARGV[2])
      end
      return bal - tonumber(ARGV[1])
    `;
    const result = Number(await redis([
      'EVAL', script, 1, userKey(userId), CASE_COST, prizeJson, prize.nothing ? '1' : '0',
    ]));
    if (result === -1) return reply({ error: 'INSUFFICIENT_BALANCE', balance: (await getState(userId)).balance }, 402);
    if (result === -2) return reply({ error: 'PENDING_PRIZE' }, 409);
    return reply({ prize, balance: result });
  }

  if (action === 'daily-case') {
    const prize = pickDailyPrize();
    const prizeJson = JSON.stringify(prize);
    const now = Date.now();
    const rewardType = prize.type === 'stars' ? 'stars' : 'gift';
    const rewardAmount = Number(prize.dailyStars || 0);
    const script = ledger + `
      local now = tonumber(ARGV[1])
      local cooldown = tonumber(ARGV[2])
      local rewardType = ARGV[3]
      local rewardAmount = tonumber(ARGV[4]) or 0
      local prizeJson = ARGV[5]

      local last = tonumber(redis.call('HGET', KEYS[1], 'dailyLastOpened') or '0')
      if last > 0 and (now - last) < cooldown then
        return cjson.encode({code='COOLDOWN', nextAt=last+cooldown})
      end

      if rewardType == 'gift' then
        local pending = redis.call('HGET', KEYS[1], 'pending')
        if pending and pending ~= '' then
          return cjson.encode({code='PENDING_PRIZE'})
        end
      end

      redis.call('HSET', KEYS[1], 'dailyLastOpened', now)
      redis.call('HINCRBY', KEYS[1], 'opened', 1)

      if rewardType == 'stars' then
        change(KEYS[1], rewardAmount, 'daily')
      else
        redis.call('HSET', KEYS[1], 'pending', prizeJson)
      end

      local bal = tonumber(redis.call('HGET', KEYS[1], 'balance') or '0')
      return cjson.encode({code='OK', balance=bal, nextAt=now+cooldown})
    `;
    const raw = await redis([
      'EVAL', script, 1, userKey(userId), now, DAILY_COOLDOWN_MS, rewardType, rewardAmount, prizeJson,
    ]);
    const result = JSON.parse(raw);
    if (result.code === 'COOLDOWN') return reply({ error: 'DAILY_COOLDOWN', nextAt: Number(result.nextAt || 0) }, 409);
    if (result.code === 'PENDING_PRIZE') return reply({ error: 'PENDING_PRIZE' }, 409);
    return reply({ prize, balance: Number(result.balance || 0), nextAt: Number(result.nextAt || 0) });
  }

  if (action === 'keep') {
    const script = `
      local pending = redis.call('HGET', KEYS[1], 'pending')
      if not pending or pending == '' then return 0 end
      local invRaw = redis.call('HGET', KEYS[1], 'inventory') or '[]'
      local inv = cjson.decode(invRaw)
      table.insert(inv, cjson.decode(pending))
      redis.call('HSET', KEYS[1], 'inventory', cjson.encode(inv))
      redis.call('HDEL', KEYS[1], 'pending')
      return 1
    `;
    await redis(['EVAL', script, 1, userKey(userId)]);
    return reply(await getState(userId));
  }

  if (action === 'sell-pending'||action === 'sell-inventory') await readMarket(redis);
  if (action === 'sell-pending') {
    const body=await readObject(request);
    const expected=Number.isSafeInteger(body.expected)?body.expected:0;
    const script = ledger + `
      local pending = redis.call('HGET', KEYS[1], 'pending')
      if not pending or pending == '' then return -1 end
      local prize = cjson.decode(pending)
      if ARGV[1]~='' and prize.id~=ARGV[1] then return -3 end
      if prize.withdrawOnly then
        if prize.source~='nft-case' or string.sub(prize.key or '',1,4)~='nft-' then return -2 end
        if ARGV[1]~=prize.id then return -3 end
        local raw=redis.call('GET',KEYS[2])
        if not raw then return -4 end
        local q=cjson.decode(raw).prices[prize.key]
        if not q or not q.at or (not q.fixed and tonumber(ARGV[#ARGV])-q.at>86400000) or not q.price
           or q.price<=0 or q.price~=tonumber(ARGV[2]) then return -4 end
        prize.price=q.price
      end
      change(KEYS[1], tonumber(prize.price), 'sale')
      redis.call('HINCRBY', KEYS[1], 'sold', 1)
      redis.call('HDEL', KEYS[1], 'pending')
      return tonumber(prize.price)
    `;
    const sale=await redis(['EVAL', script, 2, userKey(userId), marketKey, String(body.id||''),expected]);
    if(Number(sale)===-3)return reply({error:'ITEM_CHANGED'},409);
    if(Number(sale)===-4)return reply({error:'PRICE_CHANGED'},409);
    if(Number(sale)===-2)return reply({error:'KEEP_FIRST'},409);
    return reply(await getState(userId));
  }

  if (action === 'upgrade-gift') {
    const result=await upgrade(redis,userKey(userId),await readObject(request),rates.upgrade);
    if(typeof result==='string')return reply({error:result==='INVALID'?'UPGRADE_UNAVAILABLE':result},409);
    return reply({...await getState(userId),upgrade:result});
  }

  if (action === 'sell-all') {
    const {ids,expected}=await readObject(request,262144);
    if(!Array.isArray(ids)||!ids.length||ids.some(id=>typeof id!=='string'||!/^[a-f0-9]{16}$/.test(id))
      ||new Set(ids).size!==ids.length||!Number.isSafeInteger(expected)||expected<1)return reply({error:'BAD_ITEM'},400);
    await readMarket(redis);
    const script=ledger+`
      local key=KEYS[1]
      local prices=cjson.decode(redis.call('GET',KEYS[2])).prices
      local wanted=cjson.decode(ARGV[1])
      local selected,kept={},{}
      for _,id in ipairs(wanted) do selected[id]=true end
      for _,w in ipairs(cjson.decode(redis.call('HGET',key,'withdrawals') or '[]')) do
        if w.gift and selected[w.gift.id] and w.status~='rejected' then return -1 end
      end
      local total,count=0,0
      for _,g in ipairs(cjson.decode(redis.call('HGET',key,'inventory') or '[]')) do
        if selected[g.id] then
          if selected[g.id]~=true then return -1 end
          selected[g.id]='sold'
          local amount=tonumber(g.price)
          if g.withdrawOnly then
            local p=prices[g.key]
            if (g.source~='upgrade' and g.source~='nft-case' and g.source~='rocket') or
              string.sub(g.key or '',1,4)~='nft-' or not p or not p.fixed then return -1 end
            amount=p.price
          end
          if not amount or amount<1 or amount~=math.floor(amount) then return -1 end
          total=total+amount
          count=count+1
        else table.insert(kept,g) end
      end
      if count~=#wanted or total~=tonumber(ARGV[2]) then return -1 end
      redis.call('HSET',key,'inventory',#kept>0 and cjson.encode(kept) or '[]')
      change(key,total,'sale')
      redis.call('HINCRBY',key,'sold',count)
      return total
    `;
    const result=await redis(['EVAL',script,2,userKey(userId),marketKey,JSON.stringify(ids),expected]);
    if(Number(result)!==expected)return reply({error:'INVENTORY_CHANGED'},409);
    return reply(await getState(userId));
  }

  if (action === 'sell-inventory') {
    const body = await readObject(request);
    const itemId = String(body.id || '');
    if (!/^[a-f0-9]{16}$/.test(itemId)) return reply({ error: 'BAD_ITEM' }, 400);

    const script = ledger + `
      local invRaw = redis.call('HGET', KEYS[1], 'inventory') or '[]'
      local inv = cjson.decode(invRaw)
      local found = nil
      local out = {}
      for i, item in ipairs(inv) do
        if not found and item.id == ARGV[1] then
          found = item
        else
          table.insert(out, item)
        end
      end
      if not found then return -1 end
      for _,item in ipairs(out) do if item.id == found.id then return -2 end end
      local rows = cjson.decode(redis.call('HGET', KEYS[1], 'withdrawals') or '[]')
      for _,row in ipairs(rows) do
        if row.gift and row.gift.id == found.id and row.status ~= 'rejected' then return -2 end
      end
      local amount=tonumber(found.price)
      if found.withdrawOnly then
        if (found.source~='upgrade' and found.source~='nft-case' and found.source~='rocket') or string.sub(found.key or '',1,4)~='nft-' then return -3 end
        local market=redis.call('GET',KEYS[2])
        if not market then return -4 end
        local quote=cjson.decode(market).prices[found.key]
        if not quote or not quote.price or not quote.at or (not quote.fixed and tonumber(ARGV[#ARGV])-quote.at>86400000) then return -4 end
        amount=quote.price
        if amount~=tonumber(ARGV[2]) then return -4 end
      end
      if not amount or amount<=0 or amount~=math.floor(amount) then return -2 end
      redis.call('HSET', KEYS[1], 'inventory', cjson.encode(out))
      change(KEYS[1], amount, 'sale')
      redis.call('HINCRBY', KEYS[1], 'sold', 1)
      return amount
    `;
    const expected=Number.isSafeInteger(body.expected)?body.expected:0;
    const result = Number(await redis(['EVAL', script, 2, userKey(userId), marketKey, itemId, expected]));
    if(result===-3)return reply({error:'WITHDRAW_ONLY'},409);
    if(result===-4)return reply({error:'PRICE_CHANGED'},409);
    if (result === -2) {
      await moderation.alert(userId,'Продажа заблокирована из-за конфликта данных подарка');
      return reply({error:'GIFT_CONFLICT'},409);
    }
    if (result < 0) return reply({ error: 'ITEM_NOT_FOUND' }, 404);
    return reply(await getState(userId));
  }

  if (action === 'withdraw-gift') {
    const body = await readObject(request);
    const itemId = String(body.id || '');
    if (!/^[a-f0-9]{16}$/.test(itemId)) return reply({ error: 'BAD_ITEM' }, 400);
    const req = await createWithdrawal(user, itemId, request);
    if (!req) return reply({ error: 'ITEM_NOT_FOUND' }, 404);
    if (req.error) return reply({error:'WITHDRAW_'+req.error},['UNAVAILABLE','RETURNED','CHECK_STATUS'].includes(req.error)?503:409);
    return reply(await getState(userId));
  }


  if (['premium-roulette','oracle-case','nft-case'].includes(action)) {
    if (request.method !== 'POST') return reply({ error: 'METHOD' }, 405);
    const nft=action==='nft-case';
    const order=nft?await readObject(request):null;
    const entry=nft?[...nftCases,...binaryCases].find(c=>c.id===order.caseId):null;
    if(nft&&(!entry||order.cost!==entry.cost))return reply({error:'CASE_PRICE_CHANGED'},409);
    const cost=nft?entry.cost:PREMIUM_ROULETTE_COST;
    const prize=pickPremiumPrize(nft?casePool(entry):action==='oracle-case'?ORACLE_PRIZES:PREMIUM_PRIZES,action,rates.cases);
    if(nft)prize.caseId=entry.id;
    if(nft && !prize.withdrawOnly && !(prize.key==='trophy'&&entry.gifts?.some(([slug])=>slug==='trophy')) && !(entry.oneIn && (prize.key==='none'||(entry.id==='cup'&&prize.key==='trophy'))))return reply({error:'UNAVAILABLE'},503);
    const prizeJson = JSON.stringify(prize);
    const script = ledger + `
      local bal = tonumber(redis.call('HGET', KEYS[1], 'balance') or '0')
      local pending = redis.call('HGET', KEYS[1], 'pending')
      if pending and pending ~= '' then return -2 end
      if bal < tonumber(ARGV[1]) then return -1 end
      change(KEYS[1], -tonumber(ARGV[1]), 'premium')
      redis.call('HINCRBY', KEYS[1], 'opened', 1)
      if ARGV[3] == '1' then
        redis.call('HDEL', KEYS[1], 'pending')
      else
        redis.call('HSET', KEYS[1], 'pending', ARGV[2])
      end
      return bal - tonumber(ARGV[1])
    `;
    const result = Number(await redis([
      'EVAL', script, 1, userKey(userId), cost, prizeJson, prize.nothing ? '1' : '0',
    ]));
    if (result === -1) return reply({ error: 'INSUFFICIENT_BALANCE', balance: (await getState(userId)).balance }, 402);
    if (result === -2) return reply({ error: 'PENDING_PRIZE' }, 409);
    return reply({ prize, balance: result });
  }

  if (action === 'mines-start') {
    if (request.method !== 'POST') return reply({ error: 'METHOD' }, 405);
    const body = await readObject(request);
    const result = await minesStart(userId, Number(body.bet), 1,body.stakeGift,rates.mines);
    if (result.error === 'BAD_BET' || result.error === 'BAD_MINES') return reply({ error: result.error }, 400);
    if (result.error === 'INSUFFICIENT_BALANCE') return reply({ error: result.error, balance: result.balance }, 402);
    if (result.error) return reply({ error: result.error }, 409);
    return reply(result);
  }

  if (action === 'mines-open') {
    if (request.method !== 'POST') return reply({ error: 'METHOD' }, 405);
    const body = await readObject(request);
    const result = await minesOpen(userId, String(body.roundId || ''), Number(body.cell));
    if (result.error) return reply({ error: result.error }, 400);
    if (result.code === 'MINE') return reply({ code: 'MINE', mines: result.mines });
    if (result.code === 'SAFE' || result.code === 'ALREADY') return reply({ code: result.code, mines: result.mines });
    return reply({ error: result.code || 'MINES_ERROR' }, 409);
  }

  if (action === 'mines-cashout') {
    if (request.method !== 'POST') return reply({ error: 'METHOD' }, 405);
    const body = await readObject(request);
    const result = await minesCashout(userId, String(body.roundId || ''));
    if (result.code === 'OK') return reply(result);
    return reply({ error: result.code || 'MINES_ERROR' }, 409);
  }

  if (['rocket-status','rocket-start','rocket-cashout'].includes(action)) {
    const kind=action.slice(7);
    const body=kind==='status'?{}:await readObject(request);
    if(kind==='start' && (!Number.isSafeInteger(body.bet)||body.bet<1)){
      return reply({error:'BAD_BET'},400);
    }
    if(kind!=='status' && (typeof body.roundId!=='string'||!/^[a-f0-9]{16}$/.test(body.roundId))){
      return reply({error:'ROUND_MISMATCH'},409);
    }
    const result=await sharedRocket(redis,user,kind,body,ROCKET_GROWTH,generateCrashAt(rates.rocket),rates.rocket);
    // Allow a pre-upgrade personal flight to finish, never create a new personal round.
    if(kind==='cashout' && result.error==='ROUND_MISMATCH'){
      const legacy=await rocketCashout(userId,body.roundId);
      if(legacy.code==='OK')return reply(legacy);
    }
    return reply(result,result.error?(result.error==='INSUFFICIENT_BALANCE'?402:409):200);
  }

  return reply({ error: 'UNKNOWN_ACTION' }, 404);
}

export default {
  async fetch(request) {
    try {
      const url = new URL(request.url);
      const action = url.searchParams.get('action') || '';

      if(action==='market' && request.method==='GET')return reply(await refreshMarket(redis));
      if (action === 'webhook') {
        if (request.method !== 'POST') return reply({ error: 'METHOD' }, 405);
        return await handleWebhook(request);
      }

      if (!action) return reply({ ok: true, service: 'lion-api-v2' });
      return await handleAction(request, action);
    } catch (error) {
      const code = String(error?.message || error);
      if (['UNAUTHORIZED', 'EXPIRED', 'NO_USER'].includes(code)) {
        return reply({ error: 'UNAUTHORIZED' }, 401);
      }
      if (code === 'FORBIDDEN') return reply({ error: 'FORBIDDEN' }, 403);
      if (code === 'BODY_LIMIT') return reply({error:code},413);
      if (code === 'INVALID_JSON') return reply({error:code},400);
      console.error('Telegram handler failed');
      return reply({ error: 'SERVER_ERROR' }, 500);
    }
  },
};
