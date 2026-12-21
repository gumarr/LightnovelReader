import { describe, expect, it } from 'vitest';
import { layoutTables, linesInReadingOrder, rowToText } from './tables.js';
import type { TextLine } from './types.js';

const cell = (text: string, x: number, y: number): TextLine => ({
  text,
  x,
  y,
  width: text.length * 5,
  height: 10,
  fontSize: 10,
});

const tableLine = (y: number, ...cells: [string, number][]): TextLine => {
  const parts = cells.map(([text, x]) => cell(text, x, y));
  const first = parts[0]!;
  if (parts.length === 1) return first;
  const last = parts.at(-1)!;
  return {
    ...first,
    text: parts.map((p) => p.text).join(' '),
    width: last.x + last.width - first.x,
    cells: parts,
  };
};

/** Bảng thật ở trang 3 file Mondstadt: ô nhiều dòng nằm xen kẽ nhau */
const mondstadt = [
  tableLine(386, ['Act', 62], ['Tên gốc', 182], ['Nội dung', 423]),
  tableLine(408, ['I', 62], ['The Outlander Who', 182], ['Cảnh mở đầu,', 423]),
  tableLine(424, ['Caught the Wind', 182], ['đến Mondstadt,', 423]),
  tableLine(439, ['dọn ba ngôi đền', 423]),
  tableLine(461, ['II', 62], ['Tears', 182], ['Gặp Venti', 423]),
];

const texts = (lines: TextLine[]): string[] =>
  layoutTables(lines).map((i) => (i.kind === 'row' ? rowToText(i.row) : i.line.text));

describe('layoutTables', () => {
  it('đọc theo hàng, mỗi ô trọn vẹn trước khi sang ô kế', () => {
    expect(texts(mondstadt)).toEqual([
      'Act, Tên gốc, Nội dung',
      'I, The Outlander Who Caught the Wind, Cảnh mở đầu, đến Mondstadt, dọn ba ngôi đền',
      'II, Tears, Gặp Venti',
    ]);
  });

  it('văn xuôi trước và sau bảng giữ nguyên', () => {
    const before = cell('Câu văn trước bảng.', 57, 354);
    const after = cell('Câu văn sau bảng.', 57, 510);
    const result = texts([before, ...mondstadt, after]);
    expect(result[0]).toBe('Câu văn trước bảng.');
    expect(result.at(-1)).toBe('Câu văn sau bảng.');
  });

  it('một dòng lẻ có khoảng hở rộng không phải bảng', () => {
    const lone = tableLine(50, ['Tên sách', 60], ['12', 500]);
    expect(layoutTables([lone])[0]?.kind).toBe('line');
  });

  it('linesInReadingOrder trải ô theo đúng thứ tự rowToText', () => {
    const order = linesInReadingOrder(mondstadt).map((l) => l.text);
    expect(order.slice(3, 9)).toEqual([
      'I',
      'The Outlander Who',
      'Caught the Wind',
      'Cảnh mở đầu,',
      'đến Mondstadt,',
      'dọn ba ngôi đền',
    ]);
  });
});
