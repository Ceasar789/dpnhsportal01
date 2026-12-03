import { describe, expect, it } from 'vitest';
import { parseCsv, safeCell, toCsv } from './csv';

const rec = text => parseCsv(text).records;

describe('parseCsv', () => {
  it('reads plain rows with LF, CRLF and CR line ends', () => {
    expect(rec('a,b\n1,2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(rec('a,b\r\n1,2\r\n')).toEqual([['a', 'b'], ['1', '2']]);
    expect(rec('a,b\r1,2\r')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('drops a UTF-8 BOM', () => {
    expect(rec('\uFEFFrole,email\r\nstudent,a@b.c')[0]).toEqual(['role', 'email']);
  });

  it('quoted fields: commas, doubled quotes and line breaks inside', () => {
    expect(rec('name,dept\r\n"Cruz, Ana","Math ""A"""\r\n"Line\r\nbreak",x')).toEqual([
      ['name', 'dept'], ['Cruz, Ana', 'Math "A"'], ['Line\r\nbreak', 'x']]);
  });

  it('keeps empty cells and a trailing empty cell', () => {
    expect(rec('a,,c,\n')).toEqual([['a', '', 'c', '']]);
  });

  it('drops blank lines, trailing ones and Excel rows of only commas', () => {
    expect(rec('a,b\r\n\r\n1,2\r\n,,\r\n\r\n\r\n')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('a quote inside an unquoted cell is kept as text', () => {
    expect(rec('5" ruler,x')).toEqual([['5" ruler', 'x']]);
  });

  it('reports a quote that is never closed', () => {
    expect(parseCsv('a,"b\n1,2').unclosedQuote).toBe(true);
    expect(parseCsv('a,"b"\n').unclosedQuote).toBe(false);
  });

  it('empty input', () => {
    expect(parseCsv('')).toEqual({ records: [], unclosedQuote: false });
    expect(parseCsv(null).records).toEqual([]);
  });
});

describe('formula injection', () => {
  it.each(['=1+1', '+63 912', '-2', '@SUM(A1)', '\tx', '\rx'])('%j gets an apostrophe', value => {
    expect(safeCell(value)).toBe(`'${value}`);
  });
  it('ordinary text is unchanged', () => {
    expect(safeCell('Ana Cruz')).toBe('Ana Cruz');
    expect(safeCell('a=b')).toBe('a=b');
    expect(safeCell(undefined)).toBe('');
  });
});

describe('toCsv', () => {
  it('BOM, CRLF, quoting and neutralised cells; reads back the same', () => {
    const text = toCsv([['name', 'note'], ['Cruz, Ana', 'say "hi"'], ['=HYPERLINK("x")', ' padded ']]);
    expect(text.startsWith('\uFEFF')).toBe(true);
    expect(text).toBe('\uFEFFname,note\r\n"Cruz, Ana","say ""hi"""\r\n"\'=HYPERLINK(""x"")"," padded "\r\n');
    expect(parseCsv(text).records).toEqual([['name', 'note'], ['Cruz, Ana', 'say "hi"'], ['\'=HYPERLINK("x")', ' padded ']]);
  });
});
