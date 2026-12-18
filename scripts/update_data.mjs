import fs from 'node:fs';

const DATA_PATH = 'data.json';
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

async function fetchDay(payloadDate) {
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Requested-With': 'XMLHttpRequest',
      'Referer': 'https://www.isyatirim.com.tr/tr-tr/analiz/hisse/Sayfalar/Temel-Degerler-Ve-Oranlar.aspx',
      'User-Agent': 'Mozilla/5.0'
    },
    body: JSON.stringify({
      baslangicTarih: payloadDate,
      bitisTarihi: payloadDate,
      sektor: null,
      endeks: '09',
      hisse: null
    })
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  return json.d || [];
}

async function main() {
  const data = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  const hisseSet = new Set(data.hisseler || []);
  const tarihler = data.tarihler || [];
  const oranlar = data.oranlar || {};
  const fiyatlar = data.fiyatlar || {};

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  let cursor;
  if (tarihler.length > 0) {
    cursor = parseDDMMYYYY(tarihler[tarihler.length - 1]);
    cursor.setDate(cursor.getDate() + 1);
  } else {
    cursor = new Date(today.getFullYear(), 0, 1);
  }

  let updated = false;
  while (cursor <= today) {
    const day = cursor.getDay();
    if (day !== 0 && day !== 6) {
      const tabloTarih = formatDDMMYYYY(cursor, '.');
      if (!oranlar[tabloTarih]) {
        const payloadTarih = formatDDMMYYYY(cursor, '-');
        console.log(`Fetching ${tabloTarih}...`);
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
            tarihler.push(tabloTarih);
            updated = true;
            console.log(`Added ${rows.length} stocks for ${tabloTarih}.`);
          } else {
            console.log(`No data yet for ${tabloTarih}.`);
          }
        } catch (err) {
          console.error(`Error fetching ${tabloTarih}:`, err.message);
        }
        await new Promise(r => setTimeout(r, 1000));
      }
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  if (updated) {
    const sortedHisseler = Array.from(hisseSet).sort((a, b) => a.localeCompare(b, 'tr'));
    fs.writeFileSync(DATA_PATH, JSON.stringify({
      hisseler: sortedHisseler,
      tarihler,
      oranlar,
      fiyatlar
    }));
    console.log('data.json updated.');
  } else {
    console.log('No new data.');
  }
}

main();
