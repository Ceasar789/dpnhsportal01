// Feature C: a small RFC 4180 CSV reader and writer (no dependency).
// Reads: UTF-8 BOM, CRLF / LF / CR line ends, quoted fields with "" escapes,
// commas and line breaks inside quotes, blank lines (dropped).
// Writes: cells neutralised against formula injection, quoted when needed,
// CRLF line ends and a BOM so Excel opens it as UTF-8.

/** @returns {{ records: string[][], unclosedQuote: boolean }} */
export function parseCsv(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const records = [];
  let record = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') { record.push(field); field = ''; }
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && source[i + 1] === '\n') i += 1;
      record.push(field);
      records.push(record);
      record = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || record.length || quoted) { record.push(field); records.push(record); }
  return { records: records.filter(r => r.some(cell => cell.trim() !== '')), unclosedQuote: quoted };
}

/** A cell that a spreadsheet would run as a formula gets a leading apostrophe. */
export const safeCell = value => {
  const text = String(value ?? '');
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
};

const quote = text => (/[",\r\n]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

export const toCsv = rows => `\uFEFF${rows.map(row => row.map(cell => quote(safeCell(cell))).join(',')).join('\r\n')}\r\n`;
