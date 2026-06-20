// src/bot.js
require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { parseExcelFile, getSummary, getPreview } = require('./excelParser');
const MahallaScraper = require('./mahallaScraper');
const logger = require('./logger');

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
if (!TOKEN) { logger.error('TELEGRAM_BOT_TOKEN topilmadi!'); process.exit(1); }

const ALLOWED_USERS = process.env.ALLOWED_USER_IDS
  ? process.env.ALLOWED_USER_IDS.split(',').map(id => parseInt(id.trim()))
  : [];

const TEMP_DIR = path.join(__dirname, '../temp');
if (!fs.existsSync(TEMP_DIR)) fs.mkdirSync(TEMP_DIR, { recursive: true });
const LOGS_DIR = path.join(__dirname, '../logs');
if (!fs.existsSync(LOGS_DIR)) fs.mkdirSync(LOGS_DIR, { recursive: true });

// ==========================================
// PROXY sozlamalari
// ==========================================
const botOptions = {};

if (process.env.SOCKS_PROXY) {
  try {
    const { SocksProxyAgent } = require('socks-proxy-agent');
    botOptions.request = { agent: new SocksProxyAgent(process.env.SOCKS_PROXY) };
    logger.info(`SOCKS proxy: ${process.env.SOCKS_PROXY}`);
  } catch(e) { logger.warn('socks-proxy-agent o\'rnatilmagan'); }
}

if (process.env.HTTP_PROXY && !process.env.SOCKS_PROXY) {
  try {
    const { HttpsProxyAgent } = require('https-proxy-agent');
    botOptions.request = { agent: new HttpsProxyAgent(process.env.HTTP_PROXY) };
    logger.info(`HTTP proxy: ${process.env.HTTP_PROXY}`);
  } catch(e) { logger.warn('https-proxy-agent o\'rnatilmagan'); }
}

// ==========================================
// Sessiyalar
// ==========================================
const sessions = {};
const activeScrapers = {}; // Har bir user uchun alohida scraper

function getSession(chatId) {
  if (!sessions[chatId]) sessions[chatId] = { state: 'idle', data: {} };
  return sessions[chatId];
}
function setState(chatId, state, data = {}) {
  sessions[chatId] = { state, data: { ...sessions[chatId]?.data, ...data } };
}
function isAllowed(userId) {
  if (ALLOWED_USERS.length === 0) return true;
  return ALLOWED_USERS.includes(userId);
}

// ==========================================
// Xavfsiz xabar yuborish/tahrirlash
// ==========================================
let bot;

async function safeSend(chatId, text, opts = {}) {
  try {
    return await bot.sendMessage(chatId, text, { parse_mode: 'Markdown', ...opts });
  } catch(e) {
    logger.warn(`sendMessage xato: ${e.message}`);
    try { return await bot.sendMessage(chatId, text.replace(/[*_`[\]]/g, ''), opts); } catch(e2) {}
  }
}

async function safeEdit(chatId, msgId, text) {
  try {
    await bot.editMessageText(text, { chat_id: chatId, message_id: msgId, parse_mode: 'Markdown' });
  } catch(e) {
    if (!e.message.includes("can't be edited") && !e.message.includes('not modified')) {
      logger.warn(`editMessage xato: ${e.message}`);
    }
    // Tahrirlab bo'lmasa yangi xabar
    try { await bot.sendMessage(chatId, text.replace(/[*_`[\]]/g, '')); } catch(e2) {}
  }
}

async function downloadFile(fileId, destPath) {
  const file = await bot.getFile(fileId);
  const url = `https://api.telegram.org/file/bot${TOKEN}/${file.file_path}`;
  const resp = await axios({ url, method: 'GET', responseType: 'stream', timeout: 60000 });
  return new Promise((res, rej) => {
    const w = fs.createWriteStream(destPath);
    resp.data.pipe(w);
    w.on('finish', res);
    w.on('error', rej);
  });
}

function cleanTemp(chatId) {
  try {
    fs.readdirSync(TEMP_DIR).forEach(f => {
      if (f.startsWith(`${chatId}_`)) fs.unlinkSync(path.join(TEMP_DIR, f));
    });
  } catch(e) {}
}

// ==========================================
// Upload jarayoni
// ==========================================
async function processUpload(chatId, session) {
  const { filePath, parseResult, access_token } = session.data;
  const mahalla_login = access_token; // token orqali login
  const mahalla_password = '';
  setState(chatId, 'uploading');

  const statusMsg = await safeSend(chatId, '🌐 Platformaga ulanilmoqda...', {
    reply_markup: { remove_keyboard: true }
  });
  const msgId = statusMsg?.message_id;

  // Agar bu user allaqachon jarayonda bo'lsa
  if (activeScrapers[chatId]) {
    await safeSend(chatId, '⚠️ Siz hozir boshqa fayl yuklayapsiz! Tugashini kuting.');
    return;
  }

  const scraper = new MahallaScraper(String(chatId));
  activeScrapers[chatId] = scraper;
  try {
    await scraper.init();
    await safeEdit(chatId, msgId, '🔐 Login qilinmoqda...');

    // Token ni scraper ga uzatish
    process.env.MAHALLA_ACCESS_TOKEN = access_token;

    const loginResult = await scraper.login('', '');
    if (!loginResult.success) {
      await safeEdit(chatId, msgId, `❌ Token xatosi:\n${loginResult.error}\n\n/token orqali yangi token kiriting.`);
      return;
    }

    // Excel fayldan JSHSHIR (14 raqamli) larni ajratish
    const jshshirList = scraper.extractJshshirFromExcel(filePath);
    if (jshshirList.length === 0) {
      await safeEdit(chatId, msgId, '❌ Excel faylda JSHSHIR (14 raqamli) topilmadi!\n\nFaylni tekshiring va qayta yuboring.');
      return;
    }
    const dataRows = jshshirList;
    await safeEdit(chatId, msgId, `✅ Login muvaffaqiyatli!\n📊 ${jshshirList.length} ta JSHSHIR topildi\n📤 Platforma ga kiritilmoqda...`);

    // Har bir muvaffaqiyatli JSHSHIR uchun Telegramga xabar
    scraper.onSuccessCallback = async (pinfl, successCount, total) => {
      await safeSend(chatId, `✅ *Kiritildi!* \`${pinfl}\`\n📊 ${successCount}/${total} ta`, { parse_mode: 'Markdown' });
    };

    let lastPercent = -1;
    const uploadResult = await scraper.uploadDataToRoles(dataRows, async (current, total) => {
      const percent = Math.floor((current / total) * 100);
      if (percent - lastPercent >= 25) {
        lastPercent = percent;
        const bar = '▓'.repeat(Math.floor(percent/10)) + '░'.repeat(10 - Math.floor(percent/10));
        await safeEdit(chatId, msgId, `📤 *Yuklanmoqda...*\n\n${bar} ${percent}%\n✅ ${current}/${total}`);
        await new Promise(r => setTimeout(r, 800));
      }
    });

    let msg = uploadResult.failed === 0
      ? `✅ *Yuklash muvaffaqiyatli!*`
      : `⚠️ *Yuklash yakunlandi*`;
    msg += `\n\n━━━━━━━━━━━━\n`;
    msg += `✅ Muvaffaqiyatli: *${uploadResult.success}* ta\n`;
    msg += `❌ Xato: *${uploadResult.failed}* ta\n`;
    msg += `📊 Jami: *${dataRows.length}* ta`;

    if (uploadResult.errors?.length > 0) {
      msg += `\n\n⚠️ *Xatolar:*\n`;
      uploadResult.errors.slice(0, 3).forEach(e => { msg += `• Qator ${e.row}: ${e.error}\n`; });
    }

    await safeEdit(chatId, msgId, msg);

    try {
      const ss = await scraper.takeScreenshot(`ss_${chatId}.png`);
      if (ss && fs.existsSync(ss)) {
        await bot.sendPhoto(chatId, ss, { caption: '📸 Platforma holati' });
        fs.unlinkSync(ss);
      }
    } catch(e) {}

  } catch(error) {
    logger.error(`Upload xatosi: ${error.message}`);
    await safeEdit(chatId, msgId, `❌ Xato:\n${error.message}`);
  } finally {
    await scraper.close();
    delete activeScrapers[chatId];
    cleanTemp(chatId);
    setState(chatId, 'idle');
    await safeSend(chatId, '🏠 /upload — Yangi fayl\n/status — Holat');
  }
}

// ==========================================
// Bot va handlerlar
// ==========================================
function createBot() {
  bot = new TelegramBot(TOKEN, {
    polling: { interval: 2000, autoStart: true, params: { timeout: 10 } },
    ...botOptions
  });

  // /start
  bot.onText(/\/start/, async (msg) => {
    if (!isAllowed(msg.from.id)) return;
    setState(msg.chat.id, 'idle');
    await safeSend(msg.chat.id, `👋 Salom, *${msg.from.first_name || 'Foydalanuvchi'}*!\n\n🏛 *Mahalla Ijro Bot*\n\nExcel → mahalla.ijro.uz ga avtomatik yuklash\n\n📋 *Buyruqlar:*\n/token — OneID tokeningizni kiriting\n/upload — Excel fayl yuklash\n/status — Holat\n/help — Yordam`);
  });

  // /help
  bot.onText(/\/help/, async (msg) => {
    await safeSend(msg.chat.id,
      `📖 *Foydalanish qo'llanmasi:*\n\n` +
      `1️⃣ /token → OneID tokeningizni kiriting\n` +
      `2️⃣ /upload → Excel fayl yuboring\n` +
      `3️⃣ Bot JSHSHIR larni ajratadi\n` +
      `4️⃣ ✅ Tasdiqlang → bot mahalla.ijro.uz ga kiritadi\n\n` +
      `⚠️ Token 2 kunda bir yangilanadi\n` +
      `Token olish: mahalla.ijro.uz → OneID → Inspect → Local Storage → access_token`,
      { parse_mode: 'Markdown' }
    );
  });

  // /token
  bot.onText(/\/token/, async (msg) => {
    if (!isAllowed(msg.from.id)) return;
    setState(msg.chat.id, 'waiting_token');
    await safeSend(msg.chat.id,
      '🔐 *OneID Token kiriting*\n\n' +
      'Qanday olish:\n' +
      '1. mahalla.ijro.uz ga kiring (OneID)\n' +
      '2. O\'ng klik → Inspect\n' +
      '3. Application → Local Storage\n' +
      '4. access_token → nusxa oling → shu yerga yuboring\n\n' +
      '⚠️ Token 2 kun ishlaydi',
      { parse_mode: 'Markdown' }
    );
  });

  // /upload
  bot.onText(/\/upload/, async (msg) => {
    if (!isAllowed(msg.from.id)) return;
    const s = getSession(msg.chat.id);
    if (!s.data.access_token) return safeSend(msg.chat.id, '⚠️ Avval /token buyrug\'i bilan OneID tokeningizni kiriting.');
    setState(msg.chat.id, 'waiting_file');
    await safeSend(msg.chat.id, '📂 Excel faylni yuboring (.xlsx yoki .xls):');
  });

  // /status
  bot.onText(/\/status/, async (msg) => {
    const s = getSession(msg.chat.id);
    await safeSend(msg.chat.id, `🤖 *Holat*\n\n🔐 Token: ${s.data.access_token ? '✅ Kiritilgan' : '❌ Kiritilmagan'}\n📊 Jarayon: ${s.state}`, { parse_mode: 'Markdown' });
  });

  // Matn xabarlar
  bot.on('message', async (msg) => {
    if (!msg.text || msg.text.startsWith('/')) return;
    const chatId = msg.chat.id;
    if (!isAllowed(msg.from.id)) return;
    const s = getSession(chatId);
    const text = msg.text.trim();

    if (s.state === 'waiting_token') {
      if (!text.startsWith('eyJ')) {
        return safeSend(chatId, '❌ Token noto\'g\'ri ko\'rinadi!\n\nToken *eyJ* bilan boshlanishi kerak.\n\nQaytadan /token yozing.', { parse_mode: 'Markdown' });
      }
      setState(chatId, 'idle', { access_token: text });
      try { await bot.deleteMessage(chatId, msg.message_id); } catch(e) {}
      return safeSend(chatId, '✅ *Token saqlandi!*\n\nEndi /upload bilan Excel faylni yuboring.', { parse_mode: 'Markdown' });
    }

    if (s.state === 'waiting_login') {
      setState(chatId, 'waiting_password', { mahalla_login: text });
      return safeSend(chatId, '🔑 *Parolni* yuboring:');
    }
    if (s.state === 'waiting_password') {
      setState(chatId, 'idle', { mahalla_password: text });
      try { await bot.deleteMessage(chatId, msg.message_id); } catch(e) {}
      return safeSend(chatId, '✅ Login saqlandi!\n\n/upload bilan fayl yuboring.');
    }
    if (s.state === 'confirming') {
      if (text === '✅ Ha, yuborish') return processUpload(chatId, s);
      if (text === '❌ Bekor qilish') {
        setState(chatId, 'idle');
        cleanTemp(chatId);
        return safeSend(chatId, '🚫 Bekor qilindi.', { reply_markup: { remove_keyboard: true } });
      }
    }
  });

  // Fayl
  bot.on('document', async (msg) => {
    const chatId = msg.chat.id;
    if (!isAllowed(msg.from.id)) return;
    const s = getSession(chatId);
    if (s.state !== 'waiting_file') return safeSend(chatId, 'Fayl yuborish uchun /upload yozing.');

    const ext = path.extname(msg.document.file_name || '').toLowerCase();
    if (!['.xlsx', '.xls'].includes(ext)) return safeSend(chatId, `❌ Noto'g'ri format: ${ext}\n.xlsx yoki .xls yuboring.`);

    const statusMsg = await safeSend(chatId, '⏳ Yuklanmoqda...');
    const msgId = statusMsg?.message_id;

    try {
      const localPath = path.join(TEMP_DIR, `${chatId}_${Date.now()}${ext}`);
      await downloadFile(msg.document.file_id, localPath);
      await safeEdit(chatId, msgId, '📊 O\'qilmoqda...');

      const parseResult = await parseExcelFile(localPath);
      if (!parseResult.success) return safeEdit(chatId, msgId, `❌ ${parseResult.error}`);
      if (parseResult.totalRows === 0) return safeEdit(chatId, msgId, '⚠️ Fayl bo\'sh.');

      setState(chatId, 'confirming', { filePath: localPath, parseResult });

      await safeEdit(chatId, msgId, getSummary(parseResult));
      await safeSend(chatId, getPreview(parseResult, 3));
      await safeSend(chatId, `🚀 *${parseResult.totalRows} ta qatorni yuborasizmi?*`, {
        reply_markup: {
          keyboard: [['✅ Ha, yuborish'], ['❌ Bekor qilish']],
          resize_keyboard: true, one_time_keyboard: true
        }
      });
    } catch(e) {
      logger.error(`Fayl xatosi: ${e.message}`);
      await safeEdit(chatId, msgId, `❌ Xato: ${e.message}`);
    }
  });

  // Polling xato
  bot.on('polling_error', (error) => {
    if (error.message.includes('ENOTFOUND') || error.message.includes('ECONNRESET') || error.message.includes('EFATAL')) {
      logger.error(`Tarmoq xatosi (VPN kerakmi?): ${error.message}`);
      setTimeout(() => {
        try { bot.stopPolling(); setTimeout(() => bot.startPolling(), 3000); } catch(e) {}
      }, 5000);
    } else {
      logger.error(`Polling: ${error.message}`);
    }
  });

  logger.info('✅ Bot ishga tushdi!');
}

process.on('uncaughtException', (e) => logger.error(`Kutilmagan: ${e.message}`));
process.on('SIGINT', () => { logger.info('Bot to\'xtatildi'); process.exit(0); });

createBot();
