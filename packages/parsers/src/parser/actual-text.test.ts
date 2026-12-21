import { describe, expect, it } from 'vitest';
import { deflateSync, inflateSync } from 'node:zlib';
import { createObjectReader, decodePdfString, listMarkedContent } from './actual-text.js';
import { applyActualText, groupItemsIntoLines } from './pdf.js';

const inflate = (data: Uint8Array): Uint8Array => inflateSync(data);

/** File PDF tối thiểu: một trang, content stream nén Flate */
const pdfWith = (content: string, dict = '/Filter /FlateDecode'): Uint8Array => {
  const data = dict.includes('Flate') ? deflateSync(Buffer.from(content, 'latin1')) : Buffer.from(content, 'latin1');
  return Buffer.concat([
    Buffer.from('%PDF-1.4\n3 0 obj\n<</Type /Page /Contents 6 0 R>>\nendobj\n'),
    Buffer.from(`6 0 obj\n<<${dict} /Length ${data.length}>> stream\n`),
    data,
    Buffer.from('\nendstream\nendobj\n'),
  ]);
};

const item = (str: string, x: number, width: number) => ({
  str,
  width,
  height: 10,
  transform: [10, 0, 0, 10, x, 700],
});
const begin = { type: 'beginMarkedContentProps', tag: 'Span' };
const end = { type: 'endMarkedContent' };

describe('decodePdfString', () => {
  it('hex UTF-16BE có BOM (dạng Skia ghi)', () => {
    expect(decodePdfString('<FEFF1EC1>')).toBe('ề');
  });

  it('literal có escape bát phân và ký tự đặc biệt', () => {
    expect(decodePdfString('(a\\(b\\)\\101)')).toBe('a(b)A');
    expect(decodePdfString('(\\376\\377\\036\\301)')).toBe('ề');
  });
});

describe('listMarkedContent', () => {
  it('liệt kê mọi BDC theo thứ tự, kể cả BDC không có ActualText', () => {
    const content =
      '/NonStruct <</MCID 9 >>BDC\nBT\n/Span<</ActualText <FEFF00EA> >> BDC\n<0087> Tj\nEMC\n/OC /MC0 BDC\nEMC\nEMC';
    expect(listMarkedContent(content)).toEqual([null, 'ê', null]);
  });
});

describe('createObjectReader', () => {
  const content = '/Span<</ActualText <FEFF1EC1> >> BDC\n<01> Tj\nEMC';

  it('đọc content stream nén lẫn không nén', () => {
    const ref = { num: 3, gen: 0 };
    expect(createObjectReader(pdfWith(content), inflate).markedContentOf(ref)).toEqual(['ề']);
    expect(createObjectReader(pdfWith(content, ''), inflate).markedContentOf(ref)).toEqual(['ề']);
  });

  it('kiểu nén lạ hoặc không thấy trang thì trả undefined, không đoán', () => {
    const reader = createObjectReader(pdfWith(content, '/Filter /LZWDecode'), inflate);
    expect(reader.markedContentOf({ num: 3, gen: 0 })).toBeUndefined();
    expect(reader.markedContentOf({ num: 99, gen: 0 })).toBeUndefined();
  });
});

describe('applyActualText', () => {
  // Đúng chuỗi item pdfjs trả về cho "Đền T" ở trang 3 file Mondstadt
  const den = [item('Đ', 126, 7), begin, item('e\u0000', 133, 4.5), end, item('n T', 138, 15)];

  it('thay glyph dấu chồng bằng chữ thật', () => {
    const lines = groupItemsIntoLines(applyActualText(den, ['ề']), 792);
    expect(lines[0]?.text).toBe('Đền T');
  });

  it('giữ dấu cách nằm trong cụm mà ActualText bỏ mất', () => {
    const items = [item('mắt', 72, 15), begin, item(' ', 87, 3), item('ở', 90, 6), end];
    expect(groupItemsIntoLines(applyActualText(items, ['ở']), 792)[0]?.text).toBe('mắt ở');
  });

  it('số BDC lệch với pdfjs thì không thay gì — thà lỗi dấu còn hơn gán nhầm chữ', () => {
    const lines = groupItemsIntoLines(applyActualText(den, ['ề', 'x']), 792);
    expect(lines[0]?.text).toBe('Đen T');
    expect(applyActualText(den, undefined)).toHaveLength(3);
  });

  it('ActualText lồng nhau: tầng ngoài thắng', () => {
    const items = [begin, item('a', 72, 5), begin, item('b', 77, 5), end, end];
    expect(groupItemsIntoLines(applyActualText(items, ['ngoài', 'trong']), 792)[0]?.text).toBe('ngoài');
  });
});

describe('groupItemsIntoLines — dấu cách', () => {
  it('giữ item chỉ có khoảng trắng cao 0pt', () => {
    const space = { str: ' ', width: 3, height: 0, transform: [0, 0, 0, 0, 84, 700] };
    const lines = groupItemsIntoLines([item('Mở', 72, 12), space, item('Đầu', 87, 15)], 792);
    expect(lines[0]?.text).toBe('Mở Đầu');
  });

  it('dấu tách rời thành chữ dựng sẵn', () => {
    expect(groupItemsIntoLines([item('a\u0302\u0323', 72, 6)], 792)[0]?.text).toBe('ậ');
  });

  it('chỉ đánh dấu ô khi khoảng hở rộng cỡ bảng', () => {
    const table = groupItemsIntoLines([item('Wayob', 62, 30), item('linh thể', 303, 40)], 792);
    expect(table[0]?.text).toBe('Wayob linh thể');
    expect(table[0]?.cells?.map((c) => c.text)).toEqual(['Wayob', 'linh thể']);
    expect(groupItemsIntoLines([item('Câu', 62, 20), item('văn', 86, 20)], 792)[0]?.cells).toBeUndefined();
  });
});
