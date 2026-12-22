import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.resolve(__dirname, '..', 'data.json');
const API_URL = 'https://www.isyatirim.com.tr/_layouts/15/IsYatirim.Website/StockInfo/CompanyInfoAjax.aspx/GetYabanciOranlarXHR';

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

async function fetchDay(payloadDate) {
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
    throw new Error(`HTTP ${res.status} - ${text.slice(0, 200)}`);
  }

  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`JSON parse hatası. Dönen içerik: ${text.slice(0, 200)}`);
  }

  return json.d || [];
}

async function main() {
  const rawOriginal = fs.readFileSync(DATA_PATH, 'utf8');
  const hadBom = rawOriginal.startsWith('\uFEFF');
  const data = JSON.parse(rawOriginal.replace(/^\uFEFF/, '').trim());

  const hisseSet = new Set(data.hisseler || []);
  const tarihSet = new Set(data.tarihler || []);
  const oranlar = data.oranlar || {};
  const fiyatlar = data.fiyatlar || {};

  const siraliTarihler = Array.from(tarihSet).sort((a, b) => parseDDMMYYYY(a) - parseDDMMYYYY(b));
  const today = getIstanbulToday();

  let cursor;
  if (siraliTarihler.length > 0) {
    cursor = parseDDMMYYYY(siraliTarihler[siraliTarihler.length - 1]);
    cursor.setDate(cursor.getDate() + 1);
  } else {
    cursor = new Date(today.getFullYear(), 0, 1);
  }

  let updated = false;
  let fetchErrorCount = 0;

  while (cursor <= today) {
    const day = cursor.getDay();
    if (day !== 0 && day !== 6) {
      const tabloTarih = formatDDMMYYYY(cursor, '.');
      if (!oranlar[tabloTarih]) {
        const payloadTarih = formatDDMMYYYY(cursor, '-');
        console.log(`Sorgulanıyor: ${tabloTarih}...`);
        try {
          const rows = await fetchDay(payloadTarih);
          if (rows.length > 0) {
            oranlar[tabloTarih] = {};
            fiyatlar[tabloTarih] = {};
            for (const h of rows) {
              const kod = h.HISSE_KODU;
              if (!kod) continue;
              hisseSet.add(kod);
              if (h.PRICE_TL !== 0 && h.PRICE_TL !== '0' && h.PRICE_TL !== '0TL' && h.PRICE_TL !== null) {
                fiyatlar[tabloTarih][kod] = Number(h.PRICE_TL);
              }
              if (h.YAB_ORAN_END !== 0 && h.YAB_ORAN_END !== '0' && h.YAB_ORAN_END !== null) {
                oranlar[tabloTarih][kod] = Math.round((Number(h.YAB_ORAN_END) / 100) * 1e6) / 1e6;
              }
            }
            tarihSet.add(tabloTarih);
            updated = true;
            console.log(`${tabloTarih} için ${rows.length} hisse eklendi.`);
          } else {
            console.log(`${tabloTarih} için henüz veri yok.`);
          }
        } catch (err) {
          fetchErrorCount++;
          console.error(`${tabloTarih} çekilirken hata:`, err.message);
        }
        await new Promise(r => setTimeout(r, 1000));
      }
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  if (updated || hadBom) {
    const sortedHisseler = Array.from(hisseSet).sort((a, b) => a.localeCompare(b, 'tr'));
    const sortedTarihler = Array.from(tarihSet).sort((a, b) => parseDDMMYYYY(a) - parseDDMMYYYY(b));
    fs.writeFileSync(
      DATA_PATH,
      JSON.stringify({
        hisseler: sortedHisseler,
        tarihler: sortedTarihler,
        oranlar,
        fiyatlar
      }),
      'utf8'
    );
    console.log(updated ? 'data.json yeni verilerle ve temiz UTF-8 olarak güncellendi.' : 'data.json üzerindeki BOM karakteri temizlendi.');
  } else if (fetchErrorCount > 0) {
    console.error('API hataları nedeniyle yeni veri yazılamadı.');
    process.exit(1);
  } else {
    console.log('Yeni veri yok.');
  }
}

main();
