import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const INDEX_PATH = path.join(DATA_DIR, 'index.json');
const LEGACY_DATA_PATH = path.join(ROOT_DIR, 'data.json');
const API_URL = 'https://www.isyatirim.com.tr/_layouts/15/IsYatirim.Website/StockInfo/CompanyInfoAjax.aspx/GetYabanciOranlarXHR';
const START_YEAR = 2025;

function formatDDMMYYYY(date, sep = '.') {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  return `${dd}${sep}${mm}${sep}${yyyy}`;
}

function parseDDMMYYYY(str) {
  const [dd, mm, yyyy] = str.split('.').map(Number);
  return new Date(yyyy, mm - 1, dd);
}

function getIstanbulToday() {
  const trDateStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
  const [yyyy, mm, dd] = trDateStr.split('-').map(Number);
  return new Date(yyyy, mm - 1, dd);
}

function getIstanbulTimestamp() {
  return new Intl.DateTimeFormat('tr-TR', {
    timeZone: 'Europe/Istanbul',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date());
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchDay(payloadDate, retries = 2) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'X-Requested-With': 'XMLHttpRequest',
          'Referer': 'https://www.isyatirim.com.tr/tr-tr/analiz/hisse/Sayfalar/Temel-Degerler-Ve-Oranlar.aspx',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        },
        body: JSON.stringify({
          baslangicTarih: payloadDate,
          bitisTarihi: payloadDate,
          sektor: null,
          endeks: '09',
          hisse: null
        })
      });

      const text = await res.text();
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} - ${text.slice(0, 180)}`);
      }

      let json;
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error(`JSON parse hatası. Dönen içerik: ${text.slice(0, 180)}`);
      }

      return Array.isArray(json.d) ? json.d : [];
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await sleep(1500 * (attempt + 1));
      }
    }
  }
  throw lastError;
}

function loadYearFile(year) {
  const filePath = path.join(DATA_DIR, `${year}.json`);
  if (!fs.existsSync(filePath)) {
    return { tamamlandi: false, hisseler: [], gunler: {} };
  }
  const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').trim();
  const parsed = JSON.parse(raw);
  return {
    tamamlandi: Boolean(parsed.tamamlandi),
    hisseler: Array.isArray(parsed.hisseler) ? parsed.hisseler : [],
    gunler: parsed.gunler && typeof parsed.gunler === 'object' ? parsed.gunler : {}
  };
}

function serializeYearFile(yData) {
  const sortedDates = Object.keys(yData.gunler).sort((a, b) => parseDDMMYYYY(a) - parseDDMMYYYY(b));
  const lines = [];
  lines.push('{');
  lines.push(`"tamamlandi":${Boolean(yData.tamamlandi)},`);
  lines.push(`"hisseler":${JSON.stringify(yData.hisseler)},`);
  lines.push('"gunler":{');
  for (let i = 0; i < sortedDates.length; i++) {
    const dt = sortedDates[i];
    const comma = i < sortedDates.length - 1 ? ',' : '';
    lines.push(`${JSON.stringify(dt)}:${JSON.stringify(yData.gunler[dt])}${comma}`);
  }
  lines.push('}');
  lines.push('}');
  return lines.join('\n') + '\n';
}

function saveYearFile(year, yData) {
  const filePath = path.join(DATA_DIR, `${year}.json`);
  fs.writeFileSync(filePath, serializeYearFile(yData), 'utf8');
}

function buildIndexMap(hisseler) {
  const map = new Map();
  for (let i = 0; i < hisseler.length; i++) {
    map.set(hisseler[i], i);
  }
  return map;
}

function trimTrailingNulls(arr) {
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] === undefined) arr[i] = null;
  }
  while (arr.length > 0 && arr[arr.length - 1] === null) {
    arr.pop();
  }
  return arr;
}

function addDayToYearData(yData, hisseIndex, tabloTarih, oranObj, fiyatObj) {
  const o = [];
  const f = [];
  const kodlar = new Set([
    ...Object.keys(oranObj || {}),
    ...Object.keys(fiyatObj || {})
  ]);

  let hasValue = false;
  for (const kod of kodlar) {
    let idx = hisseIndex.get(kod);
    if (idx === undefined) {
      idx = yData.hisseler.length;
      yData.hisseler.push(kod);
      hisseIndex.set(kod, idx);
    }

    if (oranObj && oranObj[kod] !== undefined && oranObj[kod] !== null && oranObj[kod] !== '') {
      const val = Number(oranObj[kod]);
      if (!Number.isNaN(val)) {
        o[idx] = Math.round(val * 1e6) / 1e6;
        hasValue = true;
      }
    }

    if (fiyatObj && fiyatObj[kod] !== undefined && fiyatObj[kod] !== null && fiyatObj[kod] !== '') {
      const val = Number(fiyatObj[kod]);
      if (!Number.isNaN(val) && val > 0) {
        f[idx] = Math.round(val * 1e4) / 1e4;
        hasValue = true;
      }
    }
  }

  if (!hasValue) return false;

  yData.gunler[tabloTarih] = {
    o: trimTrailingNulls(o),
    f: trimTrailingNulls(f)
  };
  return true;
}

function migrateLegacyData(yearDataMap, dirtyYears) {
  if (!fs.existsSync(LEGACY_DATA_PATH)) return false;

  console.log('Eski data.json bulundu, yıllık kompakt yapıya aktarılıyor...');
  const raw = fs.readFileSync(LEGACY_DATA_PATH, 'utf8').replace(/^\uFEFF/, '').trim();
  const legacy = JSON.parse(raw);

  const oranlar = legacy.oranlar || {};
  const fiyatlar = legacy.fiyatlar || {};
  const allDates = new Set([
    ...(Array.isArray(legacy.tarihler) ? legacy.tarihler : []),
    ...Object.keys(oranlar),
    ...Object.keys(fiyatlar)
  ]);

  const sortedDates = Array.from(allDates).sort((a, b) => parseDDMMYYYY(a) - parseDDMMYYYY(b));
  let migratedCount = 0;

  for (const dt of sortedDates) {
    const parts = dt.split('.');
    if (parts.length !== 3) continue;
    const year = Number(parts[2]);
    if (!Number.isInteger(year)) continue;

    if (!yearDataMap.has(year)) {
      const yData = loadYearFile(year);
      yearDataMap.set(year, { data: yData, index: buildIndexMap(yData.hisseler) });
    }

    const entry = yearDataMap.get(year);
    if (!entry.data.gunler[dt]) {
      const added = addDayToYearData(entry.data, entry.index, dt, oranlar[dt], fiyatlar[dt]);
      if (added) {
        dirtyYears.add(year);
        migratedCount++;
      }
    }
  }

  console.log(`Eski data.json dosyasından ${migratedCount} işlem günü aktarıldı.`);
  return true;
}

async function main() {
  fs.mkdirSync(DATA_DIR, { recursive: true });

  const today = getIstanbulToday();
  const currentYear = today.getFullYear();

  const yearDataMap = new Map();
  const dirtyYears = new Set();

  // Mevcut yıllık dosyaları yükle
  for (let y = START_YEAR; y <= currentYear; y++) {
    const yData = loadYearFile(y);
    yearDataMap.set(y, { data: yData, index: buildIndexMap(yData.hisseler) });
  }

  // Eski tek parça data.json varsa kayıpsız aktar
  const migratedLegacy = migrateLegacyData(yearDataMap, dirtyYears);

  // Aktarım sonrası önce dosyaları güvenle diske yaz
  for (const year of dirtyYears) {
    saveYearFile(year, yearDataMap.get(year).data);
  }

  let totalFetchErrors = 0;
  let anyNewDataFetched = false;

  for (let year = START_YEAR; year <= currentYear; year++) {
    const entry = yearDataMap.get(year);
    const yData = entry.data;
    const hisseIndex = entry.index;

    const isPastYear = year < currentYear;
    const isSealWindowPassed = today > new Date(year + 1, 0, 10);

    if (isPastYear && yData.tamamlandi) {
      console.log(`${year} yılı tamamlanmış olarak işaretli, atlanıyor.`);
      continue;
    }

    const existingDates = Object.keys(yData.gunler).sort((a, b) => parseDDMMYYYY(a) - parseDDMMYYYY(b));
    let cursor;
    let endDate;
    let delayMs;

    if (isPastYear && isSealWindowPassed) {
      // Kapanmış geçmiş yıl (ör. 2025): tüm eksik iş günlerini kontrol et
      cursor = new Date(year, 0, 1);
      endDate = new Date(year, 11, 31);
      delayMs = 300;
    } else if (isPastYear) {
      // Yeni yılın ilk 10 günü içinde bir önceki yılın son günlerini kontrol et
      if (existingDates.length > 0) {
        cursor = parseDDMMYYYY(existingDates[existingDates.length - 1]);
        cursor.setDate(cursor.getDate() + 1);
      } else {
        cursor = new Date(year, 0, 1);
      }
      endDate = new Date(year, 11, 31);
      delayMs = 700;
    } else {
      // Aktif yıl: son kayıtlı tarihten bugüne kadar çek
      if (existingDates.length > 0) {
        cursor = parseDDMMYYYY(existingDates[existingDates.length - 1]);
        cursor.setDate(cursor.getDate() + 1);
      } else {
        cursor = new Date(year, 0, 1);
      }
      endDate = today;
      delayMs = 700;
    }

    let yearFetchErrors = 0;
    let yearAddedDays = 0;

    while (cursor <= endDate) {
      const dayOfWeek = cursor.getDay();
      if (dayOfWeek !== 0 && dayOfWeek !== 6) {
        const tabloTarih = formatDDMMYYYY(cursor, '.');
        if (!yData.gunler[tabloTarih]) {
          const payloadTarih = formatDDMMYYYY(cursor, '-');
          console.log(`Sorgulanıyor: ${tabloTarih}...`);
          try {
            const rows = await fetchDay(payloadTarih);
            if (rows.length > 0) {
              const oranObj = {};
              const fiyatObj = {};
              for (const h of rows) {
                const kod = h.HISSE_KODU ? String(h.HISSE_KODU).trim() : '';
                if (!kod) continue;

                if (h.PRICE_TL !== null && h.PRICE_TL !== undefined && h.PRICE_TL !== '' && h.PRICE_TL !== '0TL') {
                  const p = Number(h.PRICE_TL);
                  if (!Number.isNaN(p) && p > 0) fiyatObj[kod] = p;
                }

                if (h.YAB_ORAN_END !== null && h.YAB_ORAN_END !== undefined && h.YAB_ORAN_END !== '') {
                  const o = Number(h.YAB_ORAN_END);
                  if (!Number.isNaN(o)) oranObj[kod] = o / 100;
                }
              }

              const added = addDayToYearData(yData, hisseIndex, tabloTarih, oranObj, fiyatObj);
              if (added) {
                yearAddedDays++;
                anyNewDataFetched = true;
                dirtyYears.add(year);
                console.log(`${tabloTarih} için ${rows.length} hisse eklendi.`);
              }
            } else {
              console.log(`${tabloTarih} için veri yok (tatil veya henüz yayınlanmadı).`);
            }
          } catch (err) {
            yearFetchErrors++;
            totalFetchErrors++;
            console.error(`${tabloTarih} çekilirken hata:`, err.message);
          }
          await sleep(delayMs);
        }
      }
      cursor.setDate(cursor.getDate() + 1);
    }

    if (isPastYear && isSealWindowPassed && yearFetchErrors === 0 && Object.keys(yData.gunler).length > 0) {
      yData.tamamlandi = true;
      dirtyYears.add(year);
      console.log(`${year} yılı eksiksiz tamamlandı ve kilitlendi.`);
    }

    if (dirtyYears.has(year)) {
      saveYearFile(year, yData);
      console.log(`data/${year}.json kaydedildi (yeni gün: ${yearAddedDays}).`);
    }
  }

  // Tüm yıllardan hafif data/index.json oluştur
  const shouldWriteIndex = dirtyYears.size > 0 || migratedLegacy || !fs.existsSync(INDEX_PATH);
  if (shouldWriteIndex) {
    const tumHisseler = new Set();
    const tumTarihler = [];
    const aktifYillar = [];

    const existingYearFiles = fs.readdirSync(DATA_DIR)
      .filter(f => /^\d{4}\.json$/.test(f))
      .map(f => Number(f.slice(0, 4)))
      .sort((a, b) => a - b);

    for (const y of existingYearFiles) {
      const yData = yearDataMap.has(y) ? yearDataMap.get(y).data : loadYearFile(y);
      const dates = Object.keys(yData.gunler);
      if (dates.length > 0) {
        aktifYillar.push(y);
        for (const h of yData.hisseler) tumHisseler.add(h);
        for (const d of dates) tumTarihler.push(d);
      }
    }

    tumTarihler.sort((a, b) => parseDDMMYYYY(a) - parseDDMMYYYY(b));
    const sortedHisseler = Array.from(tumHisseler).sort((a, b) => a.localeCompare(b, 'tr'));

    const indexObj = {
      guncelleme: getIstanbulTimestamp(),
      yillar: aktifYillar,
      hisseler: sortedHisseler,
      tarihler: tumTarihler
    };

    fs.writeFileSync(INDEX_PATH, JSON.stringify(indexObj) + '\n', 'utf8');
    console.log(`data/index.json güncellendi (${sortedHisseler.length} hisse, ${tumTarihler.length} işlem günü).`);
  }

  // Eski data.json başarıyla aktarıldıysa yer açmak için sil
  if (migratedLegacy && fs.existsSync(INDEX_PATH) && fs.existsSync(LEGACY_DATA_PATH)) {
    fs.unlinkSync(LEGACY_DATA_PATH);
    console.log('Eski data.json dosyası güvenle temizlendi.');
  }

  if (!anyNewDataFetched && !migratedLegacy && totalFetchErrors > 0) {
    console.error('API hataları nedeniyle yeni veri yazılamadı.');
    process.exit(1);
  }
}

main();
