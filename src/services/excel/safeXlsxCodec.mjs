/**
 * AI-Mobile-E2E (Public Edition) — Hardened OOXML (.xlsx) Codec
 *
 * Security-first replacement for vulnerable SheetJS (xlsx@0.18.5).
 * Backed exclusively by `fflate` (MIT, zero dependencies).
 *
 * Security guarantees:
 * - Zero Prototype Pollution (null-prototype maps, forbidden key guards).
 * - Zero ReDoS (linear tag/attribute scanning, no backtracking regexes).
 * - ZIP bomb & OOM protection (compressed size, total decompressed size,
 *   sheet count, row count, column count, and total cell limits).
 * - XXE / Entity Expansion rejection (blocks <!DOCTYPE / <!ENTITY).
 * - Full UTF-8 / Turkish character support and Rust `calamine` interoperability.
 */

import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';

export const EXCEL_SECURITY_LIMITS = Object.freeze({
  MAX_COMPRESSED_BYTES: 25 * 1024 * 1024, // 25 MB
  MAX_DECOMPRESSED_BYTES: 50 * 1024 * 1024, // 50 MB total across ZIP entries
  MAX_SHEETS: 50,
  MAX_ROWS_PER_SHEET: 50_000,
  MAX_COLS_PER_SHEET: 200,
  MAX_TOTAL_CELLS: 500_000,
});

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function safeKey(key) {
  const s = String(key);
  return FORBIDDEN_KEYS.has(s) ? `_${s}` : s;
}

export function encodeCol(colIdx) {
  let n = colIdx;
  let col = '';
  while (n >= 0) {
    col = String.fromCharCode((n % 26) + 65) + col;
    n = Math.floor(n / 26) - 1;
  }
  return col;
}

export function decodeCol(colStr) {
  let n = 0;
  for (let i = 0; i < colStr.length; i++) {
    const code = colStr.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      n = n * 26 + (code - 64);
    } else if (code >= 97 && code <= 122) {
      n = n * 26 + (code - 96);
    }
  }
  return n - 1;
}

export function encodeCell({ r, c }) {
  return `${encodeCol(c)}${r + 1}`;
}

export function decodeCell(ref) {
  let i = 0;
  while (i < ref.length) {
    const ch = ref.charCodeAt(i);
    if ((ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122)) {
      i++;
    } else {
      break;
    }
  }
  const c = decodeCol(ref.slice(0, i));
  const r = parseInt(ref.slice(i), 10) - 1;
  if (Number.isNaN(r) || r < 0 || c < 0) {
    throw new Error(`Geçersiz Excel hücre referansı: ${ref}`);
  }
  return { r, c };
}

export function encodeRange(range) {
  return `${encodeCell(range.s)}:${encodeCell(range.e)}`;
}

export function decodeRange(ref) {
  const parts = String(ref || 'A1:A1').split(':');
  const s = decodeCell(parts[0]);
  const e = parts.length > 1 ? decodeCell(parts[1]) : { ...s };
  return { s, e };
}

function escapeXml(str) {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    if (ch === 38) out += '&amp;';
    else if (ch === 60) out += '&lt;';
    else if (ch === 62) out += '&gt;';
    else if (ch === 34) out += '&quot;';
    else if (ch === 39) out += '&apos;';
    // Strip illegal XML 1.0 control characters except TAB (9), LF (10), CR (13)
    else if (ch < 32 && ch !== 9 && ch !== 10 && ch !== 13) continue;
    else out += str[i];
  }
  return out;
}

function decodeXmlEntities(str) {
  if (!str || !str.includes('&')) return str;
  let out = '';
  let i = 0;
  while (i < str.length) {
    if (str[i] === '&') {
      const semi = str.indexOf(';', i + 1);
      if (semi !== -1 && semi - i <= 12) {
        const ent = str.slice(i + 1, semi);
        if (ent === 'amp') out += '&';
        else if (ent === 'lt') out += '<';
        else if (ent === 'gt') out += '>';
        else if (ent === 'quot') out += '"';
        else if (ent === 'apos') out += "'";
        else if (ent.startsWith('#x') || ent.startsWith('#X')) {
          const cp = parseInt(ent.slice(2), 16);
          if (!Number.isNaN(cp) && cp >= 0 && cp <= 0x10ffff) out += String.fromCodePoint(cp);
        } else if (ent.startsWith('#')) {
          const cp = parseInt(ent.slice(1), 10);
          if (!Number.isNaN(cp) && cp >= 0 && cp <= 0x10ffff) out += String.fromCodePoint(cp);
        } else {
          out += str.slice(i, semi + 1);
        }
        i = semi + 1;
        continue;
      }
    }
    out += str[i++];
  }
  return out;
}

function assertSafeXml(xmlText, entryName) {
  const head = xmlText.slice(0, 2048).toUpperCase();
  if (head.includes('<!DOCTYPE') || head.includes('<!ENTITY')) {
    throw new Error(`Güvenlik ihlali: "${entryName}" içinde izin verilmeyen XML DOCTYPE/ENTITY bildirimi tespit edildi.`);
  }
}

/**
 * Linear-time XML attribute parser on an opening tag string (e.g. `sheet name="S1" r:id="rId1"`).
 */
function parseTagAttrs(tagBody) {
  const attrs = Object.create(null);
  let i = 0;
  // Skip tag name
  while (i < tagBody.length && tagBody.charCodeAt(i) > 32 && tagBody[i] !== '/') i++;

  while (i < tagBody.length) {
    while (i < tagBody.length && tagBody.charCodeAt(i) <= 32) i++;
    if (i >= tagBody.length || tagBody[i] === '/' || tagBody[i] === '?') break;

    const nameStart = i;
    while (i < tagBody.length && tagBody[i] !== '=' && tagBody.charCodeAt(i) > 32 && tagBody[i] !== '/') i++;
    const name = tagBody.slice(nameStart, i);
    while (i < tagBody.length && tagBody.charCodeAt(i) <= 32) i++;
    if (tagBody[i] !== '=') continue;
    i++; // skip '='
    while (i < tagBody.length && tagBody.charCodeAt(i) <= 32) i++;
    const quote = tagBody[i];
    if (quote !== '"' && quote !== "'") continue;
    i++;
    const valStart = i;
    const valEnd = tagBody.indexOf(quote, valStart);
    if (valEnd === -1) break;
    const val = decodeXmlEntities(tagBody.slice(valStart, valEnd));
    if (name && !FORBIDDEN_KEYS.has(name)) {
      attrs[name] = val;
    }
    i = valEnd + 1;
  }
  return attrs;
}

function extractTextRuns(fragment) {
  // Collects text inside <t ...>...</t> elements linearly (handles plain & rich text)
  let result = '';
  let pos = 0;
  while (pos < fragment.length) {
    const start = fragment.indexOf('<', pos);
    if (start === -1) break;
    const end = fragment.indexOf('>', start + 1);
    if (end === -1) break;
    const tag = fragment.slice(start + 1, end);
    const isT =
      tag === 't' ||
      tag.startsWith('t ') ||
      tag.startsWith('t\t') ||
      tag.endsWith(':t') ||
      tag.includes(':t ');
    if (isT && !tag.endsWith('/')) {
      const closeIdx = fragment.indexOf('</', end + 1);
      if (closeIdx === -1) break;
      result += decodeXmlEntities(fragment.slice(end + 1, closeIdx));
      const closeEnd = fragment.indexOf('>', closeIdx + 2);
      pos = closeEnd === -1 ? fragment.length : closeEnd + 1;
      continue;
    }
    pos = end + 1;
  }
  return result;
}

function parseSharedStrings(xmlText) {
  assertSafeXml(xmlText, 'xl/sharedStrings.xml');
  const strings = [];
  let pos = 0;
  while (pos < xmlText.length) {
    const siStart = xmlText.indexOf('<si', pos);
    if (siStart === -1) break;
    const nextCh = xmlText[siStart + 3];
    if (nextCh !== '>' && nextCh !== ' ' && nextCh !== '/' && nextCh !== '\t') {
      pos = siStart + 3;
      continue;
    }
    const tagEnd = xmlText.indexOf('>', siStart + 3);
    if (tagEnd === -1) break;
    if (xmlText[tagEnd - 1] === '/') {
      strings.push('');
      pos = tagEnd + 1;
      continue;
    }
    const siClose = xmlText.indexOf('</si>', tagEnd + 1);
    if (siClose === -1) break;
    const inner = xmlText.slice(tagEnd + 1, siClose);
    strings.push(extractTextRuns(inner));
    pos = siClose + 5;
  }
  return strings;
}

function parseRelationships(xmlText) {
  assertSafeXml(xmlText, 'xl/_rels/workbook.xml.rels');
  const map = Object.create(null);
  let pos = 0;
  while (pos < xmlText.length) {
    const idx = xmlText.indexOf('<Relationship', pos);
    if (idx === -1) break;
    const end = xmlText.indexOf('>', idx + 13);
    if (end === -1) break;
    const attrs = parseTagAttrs(xmlText.slice(idx + 1, end));
    if (attrs.Id && attrs.Target) {
      map[attrs.Id] = attrs.Target;
    }
    pos = end + 1;
  }
  return map;
}

function parseWorkbookSheets(xmlText) {
  assertSafeXml(xmlText, 'xl/workbook.xml');
  const sheets = [];
  let pos = 0;
  while (pos < xmlText.length) {
    const idx = xmlText.indexOf('<sheet', pos);
    if (idx === -1) break;
    const ch = xmlText[idx + 6];
    if (ch !== ' ' && ch !== '\t' && ch !== '\n' && ch !== '\r') {
      pos = idx + 6;
      continue;
    }
    const end = xmlText.indexOf('>', idx + 6);
    if (end === -1) break;
    const attrs = parseTagAttrs(xmlText.slice(idx + 1, end));
    if (attrs.name) {
      const rId = attrs['r:id'] || attrs['id'] || '';
      const hidden = attrs.state === 'veryHidden' ? 2 : attrs.state === 'hidden' ? 1 : 0;
      sheets.push({ name: attrs.name, rId, hidden });
    }
    pos = end + 1;
  }
  return sheets;
}

function normalizeZipPath(target) {
  let clean = String(target || '').replace(/\\/g, '/');
  if (clean.startsWith('/')) clean = clean.slice(1);
  if (!clean.startsWith('xl/') && !clean.startsWith('../')) {
    clean = `xl/${clean}`;
  }
  // Normalize dot segments safely
  const segments = [];
  for (const seg of clean.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (segments.length > 0) segments.pop();
    } else {
      segments.push(seg);
    }
  }
  return segments.join('/');
}

function parseWorksheetXml(xmlText, sharedStrings, cellCounter, sheetName) {
  assertSafeXml(xmlText, sheetName);
  const sheet = Object.create(null);

  // Extract optional column widths from <cols>
  const colsStart = xmlText.indexOf('<cols>');
  const colsEnd = colsStart !== -1 ? xmlText.indexOf('</cols>', colsStart) : -1;
  if (colsStart !== -1 && colsEnd !== -1) {
    const colsFrag = xmlText.slice(colsStart, colsEnd);
    const colWidths = [];
    let cPos = 0;
    while (cPos < colsFrag.length) {
      const idx = colsFrag.indexOf('<col ', cPos);
      if (idx === -1) break;
      const end = colsFrag.indexOf('>', idx + 5);
      if (end === -1) break;
      const attrs = parseTagAttrs(colsFrag.slice(idx + 1, end));
      const min = parseInt(attrs.min || '0', 10);
      const max = parseInt(attrs.max || '0', 10);
      const width = parseFloat(attrs.width || '0');
      if (min > 0 && max >= min && max <= EXCEL_SECURITY_LIMITS.MAX_COLS_PER_SHEET && width > 0) {
        for (let ci = min - 1; ci < max; ci++) {
          colWidths[ci] = { wch: Math.round(width) };
        }
      }
      cPos = end + 1;
    }
    if (colWidths.length > 0) {
      sheet['!cols'] = colWidths;
    }
  }

  let maxR = -1;
  let maxC = -1;
  let minR = Number.MAX_SAFE_INTEGER;
  let minC = Number.MAX_SAFE_INTEGER;
  let currentRowIdx = -1;

  const dataStart = xmlText.indexOf('<sheetData');
  if (dataStart === -1) {
    return sheet;
  }
  const dataEnd = xmlText.indexOf('</sheetData>', dataStart);
  const body = dataEnd !== -1 ? xmlText.slice(dataStart, dataEnd) : xmlText.slice(dataStart);

  let pos = 0;
  let rowCount = 0;
  while (pos < body.length) {
    const rowStart = body.indexOf('<row', pos);
    if (rowStart === -1) break;
    const afterRow = body[rowStart + 4];
    if (afterRow !== '>' && afterRow !== ' ' && afterRow !== '/' && afterRow !== '\t') {
      pos = rowStart + 4;
      continue;
    }
    const rowTagEnd = body.indexOf('>', rowStart + 4);
    if (rowTagEnd === -1) break;

    rowCount++;
    if (rowCount > EXCEL_SECURITY_LIMITS.MAX_ROWS_PER_SHEET) {
      throw new Error(
        `Excel güvenlik sınırı aşıldı: "${sheetName}" sayfası ${EXCEL_SECURITY_LIMITS.MAX_ROWS_PER_SHEET} satır limitini aşıyor.`
      );
    }

    const rowAttrs = parseTagAttrs(body.slice(rowStart + 1, rowTagEnd));
    if (rowAttrs.r) {
      const parsedR = parseInt(rowAttrs.r, 10) - 1;
      currentRowIdx = Number.isNaN(parsedR) ? currentRowIdx + 1 : parsedR;
    } else {
      currentRowIdx++;
    }

    if (body[rowTagEnd - 1] === '/') {
      pos = rowTagEnd + 1;
      continue;
    }

    const rowClose = body.indexOf('</row>', rowTagEnd + 1);
    if (rowClose === -1) break;
    const rowInner = body.slice(rowTagEnd + 1, rowClose);

    let cPos = 0;
    let implicitCol = 0;
    while (cPos < rowInner.length) {
      const cStart = rowInner.indexOf('<c', cPos);
      if (cStart === -1) break;
      const afterC = rowInner[cStart + 2];
      if (afterC !== '>' && afterC !== ' ' && afterC !== '/' && afterC !== '\t') {
        cPos = cStart + 2;
        continue;
      }
      const cTagEnd = rowInner.indexOf('>', cStart + 2);
      if (cTagEnd === -1) break;

      const cAttrs = parseTagAttrs(rowInner.slice(cStart + 1, cTagEnd));
      let r = currentRowIdx;
      let c = implicitCol;
      if (cAttrs.r) {
        const decoded = decodeCell(cAttrs.r);
        r = decoded.r;
        c = decoded.c;
      }
      implicitCol = c + 1;

      if (c >= EXCEL_SECURITY_LIMITS.MAX_COLS_PER_SHEET) {
        throw new Error(
          `Excel güvenlik sınırı aşıldı: "${sheetName}" sayfası ${EXCEL_SECURITY_LIMITS.MAX_COLS_PER_SHEET} sütun limitini aşıyor.`
        );
      }

      if (rowInner[cTagEnd - 1] === '/') {
        cPos = cTagEnd + 1;
        continue;
      }

      const cClose = rowInner.indexOf('</c>', cTagEnd + 1);
      if (cClose === -1) break;
      const cellInner = rowInner.slice(cTagEnd + 1, cClose);
      cPos = cClose + 4;

      const cellType = cAttrs.t || 'n';
      let value;
      let normalizedType = 's';

      if (cellType === 'inlineStr') {
        value = extractTextRuns(cellInner);
        normalizedType = 's';
      } else {
        // Extract <v>...</v>
        const vStart = cellInner.indexOf('<v');
        if (vStart === -1) continue;
        const vTagEnd = cellInner.indexOf('>', vStart + 2);
        const vClose = vTagEnd !== -1 ? cellInner.indexOf('</v>', vTagEnd + 1) : -1;
        if (vTagEnd === -1 || vClose === -1) continue;
        const rawV = decodeXmlEntities(cellInner.slice(vTagEnd + 1, vClose));

        if (cellType === 's') {
          const idx = parseInt(rawV, 10);
          value = Number.isNaN(idx) ? '' : sharedStrings[idx] ?? '';
          normalizedType = 's';
        } else if (cellType === 'b') {
          value = rawV === '1' || rawV.toLowerCase() === 'true';
          normalizedType = 'b';
        } else if (cellType === 'str' || cellType === 'e') {
          value = rawV;
          normalizedType = 's';
        } else {
          const num = Number(rawV);
          if (!Number.isNaN(num) && rawV.trim() !== '') {
            value = num;
            normalizedType = 'n';
          } else {
            value = rawV;
            normalizedType = 's';
          }
        }
      }

      cellCounter.total++;
      if (cellCounter.total > EXCEL_SECURITY_LIMITS.MAX_TOTAL_CELLS) {
        throw new Error(
          `Excel güvenlik sınırı aşıldı: Toplam hücre sayısı ${EXCEL_SECURITY_LIMITS.MAX_TOTAL_CELLS} limitini aşıyor.`
        );
      }

      const addr = encodeCell({ r, c });
      sheet[addr] = { v: value, t: normalizedType };
      if (r < minR) minR = r;
      if (c < minC) minC = c;
      if (r > maxR) maxR = r;
      if (c > maxC) maxC = c;
    }

    pos = rowClose + 6;
  }

  if (maxR >= 0 && maxC >= 0) {
    sheet['!ref'] = encodeRange({ s: { r: minR, c: minC }, e: { r: maxR, c: maxC } });
  }

  return sheet;
}

function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new Error('Geçersiz Excel bayt girdisi (Uint8Array veya ArrayBuffer bekleniyor).');
}

export function read(data, _options = {}) {
  const bytes = toUint8Array(data);
  if (bytes.byteLength === 0) {
    throw new Error('Excel dosyası boş (0 bayt).');
  }
  if (bytes.byteLength > EXCEL_SECURITY_LIMITS.MAX_COMPRESSED_BYTES) {
    throw new Error(
      `Excel dosya boyutu güvenlik sınırını (${Math.round(EXCEL_SECURITY_LIMITS.MAX_COMPRESSED_BYTES / (1024 * 1024))} MB) aşıyor.`
    );
  }
  // Verify ZIP local file header signature (PK\x03\x04)
  if (bytes.byteLength < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
    throw new Error('Geçersiz veya bozuk XLSX dosyası (ZIP başlığı doğrulanamadı).');
  }

  let totalDecompressed = 0;
  let files;
  try {
    files = unzipSync(bytes, {
      filter(file) {
        totalDecompressed += file.originalSize || 0;
        if (totalDecompressed > EXCEL_SECURITY_LIMITS.MAX_DECOMPRESSED_BYTES) {
          throw new Error(
            `Excel açılmış boyutu güvenlik sınırını (${Math.round(EXCEL_SECURITY_LIMITS.MAX_DECOMPRESSED_BYTES / (1024 * 1024))} MB) aşıyor.`
          );
        }
        return true;
      },
    });
  } catch (err) {
    if (String(err?.message || '').includes('güvenlik sınırını')) {
      throw err;
    }
    throw new Error(`XLSX arşivi açılamadı (bozuk ZIP): ${err?.message || String(err)}`);
  }

  // Re-verify actual decompressed byte sum (guards against spoofed ZIP headers)
  let actualDecompressed = 0;
  for (const key of Object.keys(files)) {
    actualDecompressed += files[key].byteLength;
    if (actualDecompressed > EXCEL_SECURITY_LIMITS.MAX_DECOMPRESSED_BYTES) {
      throw new Error(
        `Excel açılmış veri boyutu güvenlik sınırını (${Math.round(EXCEL_SECURITY_LIMITS.MAX_DECOMPRESSED_BYTES / (1024 * 1024))} MB) aşıyor.`
      );
    }
  }

  // Case-insensitive entry lookup map
  const entryLookup = Object.create(null);
  for (const k of Object.keys(files)) {
    entryLookup[k.toLowerCase()] = files[k];
  }

  const wbBytes = entryLookup['xl/workbook.xml'];
  if (!wbBytes) {
    throw new Error('Geçersiz XLSX yapısı: xl/workbook.xml bulunamadı.');
  }

  const sheetDefs = parseWorkbookSheets(strFromU8(wbBytes));
  if (sheetDefs.length === 0) {
    throw new Error('Excel dosyasında hiç çalışma sayfası bulunamadı.');
  }
  if (sheetDefs.length > EXCEL_SECURITY_LIMITS.MAX_SHEETS) {
    throw new Error(`Excel güvenlik sınırı aşıldı: ${sheetDefs.length} sayfa (maksimum ${EXCEL_SECURITY_LIMITS.MAX_SHEETS}).`);
  }

  const relsBytes = entryLookup['xl/_rels/workbook.xml.rels'];
  const relsMap = relsBytes ? parseRelationships(strFromU8(relsBytes)) : Object.create(null);

  const ssBytes = entryLookup['xl/sharedstrings.xml'];
  const sharedStrings = ssBytes ? parseSharedStrings(strFromU8(ssBytes)) : [];

  const workbook = {
    SheetNames: [],
    Sheets: Object.create(null),
    Workbook: { Sheets: [] },
    Props: { Application: 'AI-Mobile-E2E' },
  };

  const cellCounter = { total: 0 };

  for (let idx = 0; idx < sheetDefs.length; idx++) {
    const def = sheetDefs[idx];
    const target = relsMap[def.rId] || `worksheets/sheet${idx + 1}.xml`;
    const normPath = normalizeZipPath(target).toLowerCase();
    const sheetBytes = entryLookup[normPath];
    const sheetObj = sheetBytes
      ? parseWorksheetXml(strFromU8(sheetBytes), sharedStrings, cellCounter, def.name)
      : Object.create(null);

    const safeName = safeKey(def.name);
    workbook.SheetNames.push(safeName);
    workbook.Sheets[safeName] = sheetObj;
    workbook.Workbook.Sheets.push({ name: safeName, Hidden: def.hidden });
  }

  return workbook;
}

function buildWorksheetXml(sheet, sharedStringIndex, sharedStrings) {
  let maxR = -1;
  let maxC = -1;

  // Group cells by row index
  const rowMap = new Map();
  for (const key of Object.keys(sheet || {})) {
    if (key.startsWith('!')) continue;
    const cell = sheet[key];
    if (!cell || cell.v === undefined || cell.v === null) continue;
    let coord;
    try {
      coord = decodeCell(key);
    } catch {
      continue;
    }
    if (coord.r > maxR) maxR = coord.r;
    if (coord.c > maxC) maxC = coord.c;
    if (!rowMap.has(coord.r)) rowMap.set(coord.r, []);
    rowMap.get(coord.r).push({ c: coord.c, ref: key, cell });
  }

  let colsXml = '';
  if (Array.isArray(sheet?.['!cols']) && sheet['!cols'].length > 0) {
    const parts = [];
    for (let i = 0; i < sheet['!cols'].length; i++) {
      const col = sheet['!cols'][i];
      if (col && typeof col.wch === 'number' && col.wch > 0) {
        const w = Math.min(255, Math.max(4, col.wch + 2));
        parts.push(`<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`);
      }
    }
    if (parts.length > 0) {
      colsXml = `<cols>${parts.join('')}</cols>`;
    }
  }

  const dimRef = maxR >= 0 && maxC >= 0 ? encodeRange({ s: { r: 0, c: 0 }, e: { r: maxR, c: maxC } }) : 'A1';
  const sortedRows = Array.from(rowMap.keys()).sort((a, b) => a - b);

  const rowXmlParts = [];
  for (const rIdx of sortedRows) {
    const cells = rowMap.get(rIdx).sort((a, b) => a.c - b.c);
    const cellXmlParts = [];
    for (const { ref, cell } of cells) {
      const val = cell.v;
      if (typeof val === 'number' && Number.isFinite(val)) {
        cellXmlParts.push(`<c r="${ref}"><v>${val}</v></c>`);
      } else if (typeof val === 'boolean') {
        cellXmlParts.push(`<c r="${ref}" t="b"><v>${val ? 1 : 0}</v></c>`);
      } else {
        const strVal = String(val);
        let idx = sharedStringIndex.get(strVal);
        if (idx === undefined) {
          idx = sharedStrings.length;
          sharedStrings.push(strVal);
          sharedStringIndex.set(strVal, idx);
        }
        cellXmlParts.push(`<c r="${ref}" t="s"><v>${idx}</v></c>`);
      }
    }
    rowXmlParts.push(`<row r="${rIdx + 1}">${cellXmlParts.join('')}</row>`);
  }

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<dimension ref="${dimRef}"/>` +
    colsXml +
    `<sheetData>${rowXmlParts.join('')}</sheetData>` +
    `</worksheet>`
  );
}

export function write(workbook, _options = {}) {
  const sheetNames = Array.isArray(workbook?.SheetNames) ? workbook.SheetNames : [];
  if (sheetNames.length === 0) {
    throw new Error('Dışa aktarılacak çalışma sayfası bulunamadı.');
  }
  if (sheetNames.length > EXCEL_SECURITY_LIMITS.MAX_SHEETS) {
    throw new Error(`Maksimum sayfa limiti (${EXCEL_SECURITY_LIMITS.MAX_SHEETS}) aşıldı.`);
  }

  const hiddenMap = new Map();
  for (const meta of workbook?.Workbook?.Sheets || []) {
    if (meta?.name) {
      hiddenMap.set(meta.name, meta.Hidden || 0);
    }
  }

  const sharedStrings = [];
  const sharedStringIndex = new Map();
  const zipEntries = Object.create(null);

  const contentTypeOverrides = [
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`,
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`,
    `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>`,
    `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>`,
    `<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>`,
  ];

  const wbSheetEntries = [];
  const wbRels = [];

  for (let i = 0; i < sheetNames.length; i++) {
    const name = sheetNames[i];
    const sheetNum = i + 1;
    const rId = `rId${sheetNum}`;
    const sheetObj = workbook.Sheets?.[name] || Object.create(null);
    const sheetXml = buildWorksheetXml(sheetObj, sharedStringIndex, sharedStrings);
    zipEntries[`xl/worksheets/sheet${sheetNum}.xml`] = strToU8(sheetXml);

    contentTypeOverrides.push(
      `<Override PartName="/xl/worksheets/sheet${sheetNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    );

    const hiddenCode = hiddenMap.get(name) || 0;
    const stateAttr = hiddenCode === 2 ? ' state="veryHidden"' : hiddenCode === 1 ? ' state="hidden"' : '';
    wbSheetEntries.push(
      `<sheet name="${escapeXml(name)}" sheetId="${sheetNum}"${stateAttr} r:id="${rId}"/>`
    );
    wbRels.push(
      `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sheetNum}.xml"/>`
    );
  }

  const stylesRelId = `rId${sheetNames.length + 1}`;
  const ssRelId = `rId${sheetNames.length + 2}`;
  wbRels.push(
    `<Relationship Id="${stylesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    `<Relationship Id="${ssRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>`
  );

  const ssItems = sharedStrings
    .map((s) => `<si><t xml:space="preserve">${escapeXml(s)}</t></si>`)
    .join('');

  zipEntries['[Content_Types].xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      contentTypeOverrides.join('') +
      `</Types>`
  );

  zipEntries['_rels/.rels'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
      `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>` +
      `</Relationships>`
  );

  zipEntries['docProps/app.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">` +
      `<Application>AI-Mobile-E2E</Application>` +
      `</Properties>`
  );

  zipEntries['docProps/core.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">` +
      `<dc:creator>AI-Mobile-E2E</dc:creator>` +
      `</cp:coreProperties>`
  );

  zipEntries['xl/workbook.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets>${wbSheetEntries.join('')}</sheets>` +
      `</workbook>`
  );

  zipEntries['xl/_rels/workbook.xml.rels'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      wbRels.join('') +
      `</Relationships>`
  );

  zipEntries['xl/styles.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>` +
      `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
      `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>` +
      `</styleSheet>`
  );

  zipEntries['xl/sharedStrings.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">` +
      ssItems +
      `</sst>`
  );

  return zipSync(zipEntries, { level: 6 });
}

export const utils = {
  book_new() {
    return {
      SheetNames: [],
      Sheets: Object.create(null),
      Workbook: { Sheets: [] },
    };
  },

  aoa_to_sheet(rows) {
    const sheet = Object.create(null);
    let maxR = -1;
    let maxC = -1;
    const arr = Array.isArray(rows) ? rows : [];
    for (let r = 0; r < arr.length; r++) {
      const row = arr[r] || [];
      for (let c = 0; c < row.length; c++) {
        const v = row[c];
        if (v === undefined || v === null) continue;
        const addr = encodeCell({ r, c });
        const t = typeof v === 'number' ? 'n' : typeof v === 'boolean' ? 'b' : 's';
        sheet[addr] = { v, t };
        if (r > maxR) maxR = r;
        if (c > maxC) maxC = c;
      }
    }
    if (maxR >= 0 && maxC >= 0) {
      sheet['!ref'] = encodeRange({ s: { r: 0, c: 0 }, e: { r: maxR, c: maxC } });
    }
    return sheet;
  },

  json_to_sheet(records) {
    const list = Array.isArray(records) ? records : [];
    if (list.length === 0) return utils.aoa_to_sheet([]);
    const headerSet = new Set();
    for (const rec of list) {
      if (rec && typeof rec === 'object') {
        for (const k of Object.keys(rec)) {
          if (!FORBIDDEN_KEYS.has(k)) headerSet.add(k);
        }
      }
    }
    const headers = Array.from(headerSet);
    const aoa = [headers];
    for (const rec of list) {
      aoa.push(headers.map((h) => (rec && rec[h] !== undefined && rec[h] !== null ? rec[h] : '')));
    }
    return utils.aoa_to_sheet(aoa);
  },

  sheet_to_json(sheet, options = {}) {
    if (!sheet || !sheet['!ref']) return [];
    const range = decodeRange(sheet['!ref']);
    const defval = options.defval !== undefined ? options.defval : undefined;

    if (options.header === 1) {
      const rows = [];
      for (let r = range.s.r; r <= range.e.r; r++) {
        const row = [];
        let hasAny = false;
        for (let c = range.s.c; c <= range.e.c; c++) {
          const cell = sheet[encodeCell({ r, c })];
          if (cell && cell.v !== undefined && cell.v !== null) {
            row.push(cell.v);
            hasAny = true;
          } else {
            row.push(defval);
          }
        }
        if (hasAny) rows.push(row);
      }
      return rows;
    }

    // Object rows keyed by first row headers
    const headers = [];
    for (let c = range.s.c; c <= range.e.c; c++) {
      const cell = sheet[encodeCell({ r: range.s.r, c })];
      const h = cell && cell.v !== undefined && cell.v !== null ? String(cell.v).trim() : `__EMPTY_${c}`;
      headers.push(safeKey(h || `__EMPTY_${c}`));
    }

    const objects = [];
    for (let r = range.s.r + 1; r <= range.e.r; r++) {
      const obj = Object.create(null);
      let hasAny = false;
      for (let c = range.s.c; c <= range.e.c; c++) {
        const key = headers[c - range.s.c];
        const cell = sheet[encodeCell({ r, c })];
        if (cell && cell.v !== undefined && cell.v !== null && String(cell.v) !== '') {
          obj[key] = cell.v;
          hasAny = true;
        } else if (defval !== undefined) {
          obj[key] = defval;
        }
      }
      if (hasAny) {
        objects.push({ ...obj });
      }
    }
    return objects;
  },

  book_append_sheet(workbook, sheet, name) {
    const safeName = safeKey(name);
    workbook.SheetNames.push(safeName);
    workbook.Sheets[safeName] = sheet;
  },

  encode_cell: encodeCell,
  decode_cell: decodeCell,
  encode_col: encodeCol,
  decode_col: decodeCol,
  encode_range: encodeRange,
  decode_range: decodeRange,
};

export default {
  EXCEL_SECURITY_LIMITS,
  read,
  write,
  utils,
};
