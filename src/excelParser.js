// src/excelParser.js
// Excel faylini o'qib, ma'lumotlarni qaytaradi

const XLSX = require('xlsx');
const path = require('path');
const fs = require('fs');
const logger = require('./logger');

/**
 * Excel faylini o'qiydi va JSON formatda qaytaradi
 * @param {string} filePath - Excel fayl yo'li
 * @returns {Object} - { success, data, sheets, errors }
 */
async function parseExcelFile(filePath) {
  try {
    logger.info(`Excel fayl o'qilmoqda: ${filePath}`);

    if (!fs.existsSync(filePath)) {
      throw new Error(`Fayl topilmadi: ${filePath}`);
    }

    const ext = path.extname(filePath).toLowerCase();
    if (!['.xlsx', '.xls', '.csv'].includes(ext)) {
      throw new Error(`Noto'g'ri fayl turi: ${ext}. Faqat .xlsx, .xls, .csv qabul qilinadi`);
    }

    const workbook = XLSX.readFile(filePath, {
      cellDates: true,
      cellNF: false,
      cellText: false
    });

    const result = {
      success: true,
      sheets: {},
      totalRows: 0,
      errors: []
    };

    // Barcha sheet'larni o'qiydi
    for (const sheetName of workbook.SheetNames) {
      const worksheet = workbook.Sheets[sheetName];
      const jsonData = XLSX.utils.sheet_to_json(worksheet, {
        header: 1,
        defval: '',
        blankrows: false
      });

      if (jsonData.length === 0) {
        logger.warn(`Sheet bo'sh: ${sheetName}`);
        continue;
      }

      // Birinchi qator - sarlavhalar (headers)
      const headers = jsonData[0].map(h => String(h).trim());
      const rows = [];

      for (let i = 1; i < jsonData.length; i++) {
        const row = {};
        const rowData = jsonData[i];

        let hasData = false;
        headers.forEach((header, idx) => {
          if (header) {
            const value = rowData[idx] !== undefined ? rowData[idx] : '';
            row[header] = value;
            if (value !== '') hasData = true;
          }
        });

        if (hasData) rows.push(row);
      }

      result.sheets[sheetName] = {
        headers,
        rows,
        rowCount: rows.length
      };
      result.totalRows += rows.length;

      logger.info(`Sheet "${sheetName}": ${rows.length} qator o'qildi`);
    }

    return result;

  } catch (error) {
    logger.error(`Excel parse xatosi: ${error.message}`);
    return {
      success: false,
      error: error.message,
      sheets: {},
      totalRows: 0
    };
  }
}

/**
 * Ma'lumotlarni chiroyli ko'rsatish uchun summary
 */
function getSummary(parseResult) {
  if (!parseResult.success) {
    return `❌ Xato: ${parseResult.error}`;
  }

  let summary = `📊 *Excel fayl ma'lumotlari:*\n\n`;
  summary += `📋 Jami sheet'lar: ${Object.keys(parseResult.sheets).length}\n`;
  summary += `📝 Jami qatorlar: ${parseResult.totalRows}\n\n`;

  for (const [sheetName, sheet] of Object.entries(parseResult.sheets)) {
    summary += `*Sheet: ${sheetName}*\n`;
    summary += `  • Ustunlar: ${sheet.headers.filter(h => h).join(', ')}\n`;
    summary += `  • Qatorlar soni: ${sheet.rowCount}\n\n`;
  }

  return summary;
}

/**
 * Birinchi sheet'ning preview'ini qaytaradi
 */
function getPreview(parseResult, maxRows = 5) {
  if (!parseResult.success || Object.keys(parseResult.sheets).length === 0) {
    return 'Ma\'lumot topilmadi';
  }

  const firstSheet = Object.values(parseResult.sheets)[0];
  const previewRows = firstSheet.rows.slice(0, maxRows);

  let preview = `*Birinchi ${maxRows} qator:*\n\`\`\`\n`;

  previewRows.forEach((row, idx) => {
    preview += `${idx + 1}. `;
    const values = Object.entries(row)
      .slice(0, 3) // Faqat birinchi 3 ustun
      .map(([k, v]) => `${k}: ${v}`)
      .join(' | ');
    preview += values + '\n';
  });

  preview += '```';
  return preview;
}

module.exports = { parseExcelFile, getSummary, getPreview };
