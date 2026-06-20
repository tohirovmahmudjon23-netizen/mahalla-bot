// src/mahallaScraper.js
// mahalla.ijro.uz - ACCESS TOKEN bilan login, JSHSHIR kiritish

const puppeteer = require('puppeteer');
const XLSX = require('xlsx');
const logger = require('./logger');

const BASE_URL = process.env.MAHALLA_BASE_URL || 'https://mahalla.ijro.uz';
const TIMEOUT = parseInt(process.env.BROWSER_TIMEOUT) || 60000;

class MahallaScraper {
  constructor(userId = 'default') {
    this.userId = userId;
    this.browser = null;
    this.page = null;
    this.isLoggedIn = false;
    this.successList = [];
    this.onSuccessCallback = null;
  }

  // =============================================
  // JSHSHIR DAN TUG'ILGAN SANANI CHIQARISH
  // =============================================
  parseBirthDate(jshshir) {
    const j = String(jshshir).trim();
    if (j.length !== 14) return null;
    const day = j.substring(1, 3);
    const month = j.substring(3, 5);
    const yearShort = parseInt(j.substring(5, 7));
    const year = yearShort <= 24 ? 2000 + yearShort : 1900 + yearShort;
    return `${day}.${month}.${year}`;
  }

  // =============================================
  // BRAUZER ISHGA TUSHIRISH
  // =============================================
  async init() {
    logger.info('Chrome brauzer ishga tushirilmoqda...');
    const headless = process.env.HEADLESS !== 'false';

    this.browser = await puppeteer.launch({
      headless: headless,
      defaultViewport: null,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--start-maximized'
      ]
    });

    const pages = await this.browser.pages();
    this.page = pages.length > 0 ? pages[0] : await this.browser.newPage();
    logger.info('Brauzer tayyor');
  }

  // =============================================
  // EXCEL DAN JSHSHIR AJRATISH
  // =============================================
  extractJshshirFromExcel(filePath) {
    logger.info(`Excel fayldan JSHSHIR ajratilmoqda: ${filePath}`);
    const workbook = XLSX.readFile(filePath);
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    const data = XLSX.utils.sheet_to_json(sheet, { header: 1 });

    const jshshirList = [];
    for (let i = 0; i < data.length; i++) {
      const row = data[i];
      if (!row) continue;
      for (const cell of row) {
        if (cell) {
          const str = String(cell).replace(/\D/g, '').trim();
          if (str.length === 14) {
            jshshirList.push({ rowIndex: i + 1, pinfl: str });
            break;
          }
        }
      }
    }
    logger.info(`${jshshirList.length} ta JSHSHIR topildi`);
    return jshshirList;
  }

  // =============================================
  // TOKEN BILAN LOGIN (login/parol emas!)
  // =============================================
  async login(username, password) {
    try {
      const accessToken = process.env.MAHALLA_ACCESS_TOKEN;
      const refreshToken = process.env.MAHALLA_REFRESH_TOKEN;

      if (!accessToken) {
        throw new Error('.env faylida MAHALLA_ACCESS_TOKEN topilmadi!');
      }

      logger.info('Token bilan login qilinmoqda...');

      // Saytga kirish
      await this.page.goto(BASE_URL, {
        waitUntil: 'networkidle2',
        timeout: TIMEOUT
      });

      // Tokenlarni localStorage ga qo'yish
      await this.page.evaluate((aToken, rToken) => {
        localStorage.setItem('access_token', aToken);
        if (rToken) localStorage.setItem('refresh_token', rToken);
        localStorage.setItem('periodic_alert_last_shown_anonymous', '2026-06-20');
      }, accessToken, refreshToken || '');

      // Sahifani qayta yuklash
      await this.page.reload({ waitUntil: 'networkidle2', timeout: TIMEOUT });
      await new Promise(r => setTimeout(r, 1500));

      // Login muvaffaqiyatli ekanligini tekshirish
      const currentUrl = this.page.url();
      const pageText = await this.page.evaluate(() => document.body.innerText);

      if (currentUrl.includes('sign-in') || currentUrl.includes('login')) {
        throw new Error('Token muddati tugagan! Brauzerdan yangi token oling.');
      }

      this.isLoggedIn = true;
      logger.info('Token bilan login muvaffaqiyatli!');
      return { success: true };

    } catch (error) {
      logger.error(`Login xatosi: ${error.message}`);
      return { success: false, error: error.message };
    }
  }

  // =============================================
  // SAHIFADA STATUS PANEL
  // =============================================
  async updateStatus(msg) {
    try {
      await this.page.evaluate((m) => {
        let panel = document.getElementById('bot-status-panel');
        if (!panel) {
          panel = document.createElement('div');
          panel.id = 'bot-status-panel';
          panel.style.cssText = `
            position:fixed; bottom:20px; right:20px; width:350px;
            background:rgba(0,0,0,0.88); color:#00ff00; padding:15px;
            border-radius:10px; z-index:999999; font-family:monospace; font-size:13px;
          `;
          panel.innerHTML = '<h3 style="margin:0 0 8px;color:#fff">🤖 Telegram Bot</h3><p id="bot-status-text"></p>';
          document.body.appendChild(panel);
        }
        const el = document.getElementById('bot-status-text');
        if (el) el.innerText = m;
      }, msg);
    } catch (e) {}
  }

  // =============================================
  // ASOSIY: JSHSHIR LARNI KIRITISH
  // =============================================
  async uploadDataToRoles(dataRows, onProgress) {
    if (!this.isLoggedIn) throw new Error('Avval login qiling');

    const results = { success: 0, failed: 0, errors: [] };

    try {
      // Target sahifaga o'tish
      const targetUrl = process.env.MAHALLA_ROLES_URL || `${BASE_URL}/dashboard/list/population`;
      logger.info(`Sahifaga o'tilmoqda: ${targetUrl}`);

      await this.page.goto(targetUrl, { waitUntil: 'networkidle2', timeout: TIMEOUT });
      await new Promise(r => setTimeout(r, 2000));
      await this.updateStatus('Bot ishga tushdi...');

      const totalRows = dataRows.length;

      for (let i = 0; i < dataRows.length; i++) {
        const row = dataRows[i];

        // JSHSHIR ni olish
        let pinfl = '';
        if (row.pinfl) {
          pinfl = String(row.pinfl).replace(/\D/g, '');
        } else {
          for (const val of Object.values(row)) {
            const str = String(val).replace(/\D/g, '');
            if (str.length === 14) { pinfl = str; break; }
          }
        }

        if (pinfl.length !== 14) {
          results.failed++;
          results.errors.push({ row: i + 1, error: 'JSHSHIR topilmadi' });
          continue;
        }

        logger.info(`Qator ${i + 1}/${totalRows}: JSHSHIR = ${pinfl}`);
        await this.updateStatus(`${i + 1}/${totalRows}: ${pinfl} kiritilmoqda...`);

        if (onProgress) await onProgress(i + 1, totalRows, row);

        try {
          const ok = await this._processOneJshshir(pinfl, row.rowIndex || i + 1);

          if (ok) {
            results.success++;
            this.successList.push({ rowIndex: row.rowIndex, pinfl });
            logger.info(`✅ ${pinfl} muvaffaqiyatli kiritildi!`);
            await this.updateStatus(`✅ Kiritildi! Jami: ${results.success}`);

            // Telegram ga xabar (agar callback berilgan bo'lsa)
            if (this.onSuccessCallback) {
              await this.onSuccessCallback(pinfl, results.success, totalRows).catch(() => {});
            }
          } else {
            results.failed++;
            results.errors.push({ row: i + 1, error: 'Topilmadi yoki xato' });
          }
        } catch (rowErr) {
          logger.error(`Qator ${i + 1} xato: ${rowErr.message}`);
          results.failed++;
          results.errors.push({ row: i + 1, error: rowErr.message });
          await this._closeDialogs();
        }

        await new Promise(r => setTimeout(r, 1500));
      }

      await this.updateStatus(`✅ Tugadi! ${results.success}/${totalRows} ta kiritildi`);

    } catch (error) {
      logger.error(`Upload xatosi: ${error.message}`);
      results.mainError = error.message;
    }

    return results;
  }

  // =============================================
  // BITTA JSHSHIR NI KIRITISH
  // =============================================
  async _processOneJshshir(pinfl, rowIndex) {

    // Sahifa tayyor bo'lishini kutish
    await this.page.waitForFunction(() => document.readyState === 'complete',
      { timeout: 8000 }).catch(() => {});
    await new Promise(r => setTimeout(r, 800));

    // 1. "+ Қўшиш" tugmasini bosish
    await this.page.evaluate(() => {
      // Barcha tugmalardan Қўшиш ni topish
      const allBtns = Array.from(document.querySelectorAll('button, .p-button, [class*="btn"]'));
      const addBtn = allBtns.find(b => {
        const text = (b.innerText || b.textContent || '').trim();
        return text.includes('Қўшиш') || text.includes("Qo'shish") || text.includes('Добавить');
      });
      if (addBtn) {
        addBtn.click();
        return;
      }
      // pi-plus ikonkali tugma
      const iconBtn = document.querySelector('[class*="pi-plus"]');
      if (iconBtn) {
        const parent = iconBtn.closest('button') || iconBtn.parentElement;
        if (parent) parent.click();
      }
    });

    // 2. Dialog ochilishini kutish
    try {
      await this.page.waitForSelector('.p-dialog', { visible: true, timeout: 8000 });
    } catch (e) {
      await this.page.evaluate(() => {
        const allBtns = Array.from(document.querySelectorAll('button, .p-button'));
        const addBtn = allBtns.find(b => {
          const text = (b.innerText || b.textContent || '').trim();
          return text.includes('Қўшиш') || text.includes("Qo'shish");
        });
        if (addBtn) addBtn.click();
      });
      await this.page.waitForSelector('.p-dialog', { visible: true, timeout: 8000 });
    }

    await new Promise(r => setTimeout(r, 1000));

    // 3. JSHSHIR inputini topib id berish
    await this.page.evaluate(() => {
      let jshshirInput = null;
      const labels = Array.from(document.querySelectorAll('.p-dialog label'));
      const jshshirLabel = labels.find(l =>
        l.innerText.includes('ЖШШИР') || l.innerText.includes('JSHSHIR') ||
        l.innerText.includes('ПИНФЛ') || l.innerText.includes('PINFL')
      );

      if (jshshirLabel) {
        let sibling = jshshirLabel.nextElementSibling;
        while (sibling) {
          if (sibling.tagName === 'INPUT') { jshshirInput = sibling; break; }
          const inside = sibling.querySelector('input');
          if (inside) { jshshirInput = inside; break; }
          sibling = sibling.nextElementSibling;
        }
        if (!jshshirInput && jshshirLabel.parentElement) {
          jshshirInput = jshshirLabel.parentElement.querySelector('input');
        }
      }

      if (!jshshirInput) {
        const allInputs = document.querySelectorAll('.p-dialog input');
        if (allInputs.length > 0) jshshirInput = allInputs[0];
      }

      const old = document.getElementById('bot-jshshir-target-input');
      if (old) old.removeAttribute('id');
      if (jshshirInput) jshshirInput.id = 'bot-jshshir-target-input';
    });

    // 4. JSHSHIR kiritish
    const jshshirInput = await this.page.$('#bot-jshshir-target-input');
    if (!jshshirInput) throw new Error('JSHSHIR input topilmadi');

    await this.page.click('#bot-jshshir-target-input', { clickCount: 3 });
    await this.page.keyboard.press('Backspace');
    await this.page.type('#bot-jshshir-target-input', pinfl, { delay: 40 });
    await new Promise(r => setTimeout(r, 500));

    // 5. Tug'ilgan sanani kiritish
    const birthDate = this.parseBirthDate(pinfl);
    if (birthDate) {
      await this.page.evaluate((date) => {
        const inputs = Array.from(document.querySelectorAll('.p-dialog input'));
        const dateInput = inputs.find(inp => {
          const ph = (inp.placeholder || '').toLowerCase();
          const name = (inp.name || '').toLowerCase();
          return ph.includes('kk') || ph.includes('dd') || ph.includes('сана') ||
                 name.includes('date') || name.includes('birth') || name.includes('sana');
        });
        const old2 = document.getElementById('bot-date-target-input');
        if (old2) old2.removeAttribute('id');
        if (dateInput) dateInput.id = 'bot-date-target-input';
      }, birthDate);

      const dateInput = await this.page.$('#bot-date-target-input');
      if (dateInput) {
        await this.page.click('#bot-date-target-input', { clickCount: 3 });
        await this.page.keyboard.press('Backspace');
        await this.page.type('#bot-date-target-input', birthDate, { delay: 50 });
        logger.info(`Sana kiritildi: ${birthDate}`);
        await new Promise(r => setTimeout(r, 500));
      }
    }

    // 6. Qidirish tugmasini bosish
    await this.page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('.p-dialog button'));
      const searchBtn = btns.find(b =>
        b.innerText.includes('Қидириш') || b.innerText.includes('Qidirish') ||
        b.innerText.includes('Поиск') || b.innerText.includes('Search')
      );
      if (searchBtn) searchBtn.click();
    });

    // 7. Natijani kutish (max 60 soniya)
    let foundResult = false;
    let isError = false;

    for (let attempt = 0; attempt < 30; attempt++) {
      await new Promise(r => setTimeout(r, 1000));

      const state = await this.page.evaluate(() => {
        const dialog = document.querySelector('.p-dialog');
        if (!dialog) return 'no_dialog';
        const text = dialog.innerText;
        const textLower = text.toLowerCase();

        // Muvaffaqiyatli topildi
        if (textLower.includes('оила маълумотлари') || textLower.includes('реестрдан') ||
            textLower.includes('телефон рақами') || textLower.includes('telefon') ||
            textLower.includes('хонадон') || textLower.includes('аъзо')) return 'found';
        // Allaqachon qo'shilgan
        if (text.includes('аллақачон') || text.includes('мавжуд')) return 'already_exists';

        // Topilmadi xabarlari
        if (text.includes('Фуқаро ушбу ҳудудда топилмади') ||
            text.includes('топилмади') || text.includes('topilmadi') ||
            text.includes('тизимда мавжуд эмас') || text.includes('не найден')) return 'not_found';

        return 'waiting';
      });

      if (state === 'found') { foundResult = true; break; }
      if (state === 'already_exists') {
        logger.info('Fuqaro allaqachon mavjud, keyingisiga o\'tilmoqda');
        await this._closeDialogs();
        await new Promise(r => setTimeout(r, 1500));
        return 'already_exists';
      }
      if (state === 'not_found' || state === 'no_dialog') { isError = true; break; }
    }

    if (!foundResult || isError) {
      await this._closeDialogs();
      await new Promise(r => setTimeout(r, 1500));
      return false;
    }

    // 8. Telefon raqami (tasodifiy)
    await this.page.evaluate(() => {
      const inputs = Array.from(document.querySelectorAll('.p-dialog input[type="text"]'));
      let phoneInp = inputs.find(inp => {
        const container = inp.closest('.field') || inp.parentElement;
        if (container) {
          const label = container.querySelector('label');
          if (label && (label.innerText.toLowerCase().includes('телефон') ||
                        label.innerText.toLowerCase().includes('telefon'))) return true;
        }
        return false;
      });
      const old = document.getElementById('bot-phone-target-input');
      if (old) old.removeAttribute('id');
      if (phoneInp) phoneInp.id = 'bot-phone-target-input';
    });

    const hasPhone = await this.page.$('#bot-phone-target-input');
    if (hasPhone) {
      const prefixes = ['90', '91', '93', '94', '99', '88', '33', '97'];
      const prefix = prefixes[Math.floor(Math.random() * prefixes.length)];
      const suffix = Math.floor(Math.random() * 9000000 + 1000000).toString();
      await this.page.click('#bot-phone-target-input', { clickCount: 3 });
      await this.page.keyboard.press('Backspace');
      await this.page.type('#bot-phone-target-input', prefix + suffix, { delay: 40 });
    }

    await new Promise(r => setTimeout(r, 1000));

    // 9. Dropdownlarni tanlash (Хонадон, Оила, Оила аъзо тури)
    await new Promise(r => setTimeout(r, 1000));

    // 9a. Хонадон dropdown
    const hasHonadon = await this.page.evaluate(() => {
      const allDropdowns = Array.from(document.querySelectorAll('.p-dialog .p-dropdown'));
      const labels = Array.from(document.querySelectorAll('.p-dialog label'));
      const honadonLabel = labels.find(l => l.innerText.includes('Хонадон'));
      if (!honadonLabel) return false;
      let dp = honadonLabel.closest('.field')?.querySelector('.p-dropdown') ||
               honadonLabel.parentElement?.querySelector('.p-dropdown') ||
               honadonLabel.parentElement?.parentElement?.querySelector('.p-dropdown');
      if (dp) { dp.id = 'bot-dd-honadon'; return true; }
      return false;
    });
    if (hasHonadon) {
      await this.page.click('#bot-dd-honadon');
      await new Promise(r => setTimeout(r, 1500));
      await this.page.evaluate(() => {
        const items = document.querySelectorAll('.p-dropdown-panel .p-dropdown-item');
        if (items.length > 0) items[0].click();
      });
      await new Promise(r => setTimeout(r, 1000));
    }

    // 9b. Оила dropdown (Хонадон tanlanganida yuklanadi)
    const hasOila = await this.page.evaluate(() => {
      const labels = Array.from(document.querySelectorAll('.p-dialog label'));
      const oilaLabel = labels.find(l => {
        const t = l.innerText.trim();
        return t === 'Оила *' || t === 'Оила';
      });
      if (!oilaLabel) return false;
      let dp = oilaLabel.closest('.field')?.querySelector('.p-dropdown') ||
               oilaLabel.parentElement?.querySelector('.p-dropdown') ||
               oilaLabel.parentElement?.parentElement?.querySelector('.p-dropdown');
      if (dp) { dp.id = 'bot-dd-oila'; return true; }
      return false;
    });
    if (hasOila) {
      await this.page.click('#bot-dd-oila');
      await new Promise(r => setTimeout(r, 1500));
      await this.page.evaluate(() => {
        const items = document.querySelectorAll('.p-dropdown-panel .p-dropdown-item');
        if (items.length > 0) items[0].click();
      });
      await new Promise(r => setTimeout(r, 1000));
    }

    // 9c. Оила аъзо тури dropdown (majburiy!)
    const hasAzoTuri = await this.page.evaluate(() => {
      const labels = Array.from(document.querySelectorAll('.p-dialog label'));
      const azoLabel = labels.find(l => {
        const t = l.innerText.trim();
        return t.includes('аъзо тури') || t.includes('аъзо');
      });
      if (!azoLabel) return false;
      let dp = azoLabel.closest('.field')?.querySelector('.p-dropdown') ||
               azoLabel.parentElement?.querySelector('.p-dropdown') ||
               azoLabel.parentElement?.parentElement?.querySelector('.p-dropdown');
      if (dp) { dp.id = 'bot-dd-azoturl'; return true; }
      return false;
    });
    if (hasAzoTuri) {
      await this.page.click('#bot-dd-azoturl');
      await new Promise(r => setTimeout(r, 1500));
      // "Оила бошлиғи" ni tanlash (birinchi variant)
      await this.page.evaluate(() => {
        const items = document.querySelectorAll('.p-dropdown-panel .p-dropdown-item');
        if (items.length > 0) items[0].click();
      });
      await new Promise(r => setTimeout(r, 1500));
    }

    await new Promise(r => setTimeout(r, 500));

    // 10. Saqlash
    await this.page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('.p-dialog button'));
      const saveBtn = btns.find(b => {
        const t = b.innerText.toLowerCase();
        return t.includes('сақлаш') || t.includes('saqlash') ||
               t.includes('қўшиш') || t.includes('сохранить');
      });
      if (saveBtn) saveBtn.click();
    });

    // 11. Dialog yopilishini kutish
    try {
      await this.page.waitForFunction(
        () => !document.querySelector('.p-dialog'),
        { timeout: 20000 }
      );
      await new Promise(r => setTimeout(r, 1500));
      return true;
    } catch (err) {
      await this._closeDialogs();
      await new Promise(r => setTimeout(r, 1500));
      return false;
    }
  }

  // =============================================
  // DIALOGLARNI YOPISH
  // =============================================
  async _closeDialogs() {
    try {
      // Sahifa tayyor bo'lishini kutish
      await this.page.waitForFunction(() => document.readyState === 'complete', 
        { timeout: 5000 }).catch(() => {});
      await new Promise(r => setTimeout(r, 500));

      await this.page.evaluate(() => {
        // 1. "Бекор қилиш" tugmasini bosish (asosiy)
        const allBtns = Array.from(document.querySelectorAll('button, span, a'));
        const cancelBtn = allBtns.find(b => {
          const t = (b.innerText || b.textContent || '').trim();
          return t === 'Бекор қилиш' || t === 'Bekor qilish' ||
                 t.includes('Бекор') || t.includes('bekor');
        });
        if (cancelBtn) { cancelBtn.click(); return; }

        // 2. X tugmasi (dialog header close)
        const closeBtn = document.querySelector('.p-dialog-header-close') ||
                         document.querySelector('[aria-label="Close"]') ||
                         document.querySelector('.p-dialog-header-icon');
        if (closeBtn) { closeBtn.click(); return; }

        // 3. Agar swal dialog bo'lsa
        const swal = document.querySelector('.swal2-cancel') || document.querySelector('.swal2-confirm');
        if (swal) swal.click();
      });

      // Dialog yopilishini kutish
      await this.page.waitForFunction(
        () => !document.querySelector('.p-dialog'),
        { timeout: 8000 }
      ).catch(() => {});

      await new Promise(r => setTimeout(r, 1000));
    } catch (e) {
      logger.warn('Dialog yopishda xato: ' + e.message);
    }
  }

  // =============================================
  // SCREENSHOT
  // =============================================
  async takeScreenshot(filename = 'screenshot.png') {
    if (!this.page) return null;
    const filepath = `/tmp/${filename}`;
    await this.page.screenshot({ path: filepath, fullPage: false });
    return filepath;
  }

  // =============================================
  // BRAUZERNI YOPISH
  // =============================================
  async close() {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
      this.page = null;
      this.isLoggedIn = false;
      logger.info('Brauzer yopildi');
    }
  }
}

module.exports = MahallaScraper;
