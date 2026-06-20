# 🏛 Mahalla Ijro Bot

**Excel fayldan `mahalla.ijro.uz` ga avtomatik ma'lumot yuklash uchun Telegram Bot**

---

## 📋 Imkoniyatlar

- 📥 Excel (.xlsx / .xls) fayl qabul qilish
- 📊 Ma'lumotlarni o'qib preview ko'rsatish
- 🔐 `mahalla.ijro.uz` ga avtomatik login
- 🚀 Exceldan ma'lumotlarni platformaga yuklash
- 📸 Platforma screenshot'ini jo'natish
- 📈 Real-time progress ko'rsatish

---

## 🛠 O'rnatish

### 1. Talablar
- Node.js 18+
- npm 9+

### 2. Loyihani yuklab olish

```bash
git clone <repo-url>
cd mahalla-bot
```

### 3. Kutubxonalarni o'rnatish

```bash
npm install
```

### 4. Sozlamalarni o'rnatish

```bash
cp .env.example .env
```

`.env` faylini oching va to'ldiring:

```env
TELEGRAM_BOT_TOKEN=your_bot_token
MAHALLA_LOGIN=your_login
MAHALLA_PASSWORD=your_password
ALLOWED_USER_IDS=123456789
```

### 5. Botni ishga tushirish

```bash
npm start
```

---

## 🤖 Telegram Bot yaratish

1. [@BotFather](https://t.me/BotFather) ga yozing
2. `/newbot` buyrug'ini yuboring
3. Bot nomini kiriting
4. Token oling va `.env` ga joylashtiring

---

## 📁 Loyiha tuzilishi

```
mahalla-bot/
├── src/
│   ├── bot.js           # Asosiy bot fayli
│   ├── excelParser.js   # Excel o'qish moduli
│   ├── mahallaScraper.js # Platforma avtomatlashtirish
│   └── logger.js        # Log tizimi
├── temp/                # Vaqtinchalik fayllar
├── logs/                # Log fayllar
├── .env.example         # Sozlamalar namunasi
├── package.json
└── README.md
```

---

## 🔄 Foydalanish tartibi

```
1. /start   → Botni boshlash
2. /login   → Platforma login o'rnatish
3. /upload  → Excel fayl yuborish
4. Preview  → Ma'lumotlarni tekshirish
5. ✅ Tasdiqlash → Avtomatik yuklash
```

---

## ⚠️ Muhim eslatmalar

- Excel faylning **birinchi qatori** sarlavha (header) bo'lishi kerak
- Maksimal **1000 qator** qo'llab-quvvatlanadi
- Login ma'lumotlari faqat xotirada saqlanadi (disk ga yozilmaydi)
- Platforma API o'zgarganda `mahallaScraper.js` ni yangilash kerak

---

## 📦 Ishlatilgan texnologiyalar

| Kutubxona | Maqsad |
|-----------|--------|
| `node-telegram-bot-api` | Telegram Bot |
| `xlsx` | Excel o'qish |
| `puppeteer` | Brauzer avtomatlashtirish |
| `winston` | Logging |
| `axios` | HTTP so'rovlar |
| `dotenv` | Sozlamalar |

---

## 🐛 Muammolar

**Login ishlamayapti?**
- Login/parol to'g'riligini tekshiring
- `mahalla.ijro.uz` ochiq ekanini tekshiring

**Fayl o'qilmayapti?**
- Fayl `.xlsx` yoki `.xls` formatda ekanini tekshiring
- Birinchi qatorda sarlavhalar borligini tekshiring

---

*© 2024 Mahalla Ijro Bot*
