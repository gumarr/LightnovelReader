import type { TextLine } from './types.js';

/**
 * Đọc bảng theo **hàng rồi tới ô**, thay vì theo từng dòng ngang trang.
 *
 * PDF không có khái niệm bảng: ô nhiều dòng nằm cạnh nhau bị đọc xen kẽ
 * (`"The Outlander Who Người Lạ Bắt Lấy Gió Cảnh mở đầu,"` rồi `"Caught the
 * Wind đến Mondstadt,"`), và các hàng không chấm câu dính thành một câu dài.
 *
 * Dòng có khả năng là hàng bảng được parser đánh dấu sẵn bằng `TextLine.cells`.
 */

/** Các ô của một hàng, theo thứ tự cột; mỗi ô là các dòng từ trên xuống */
export type TableRow = TextLine[][];

export type LayoutItem = { kind: 'line'; line: TextLine } | { kind: 'row'; row: TableRow };

/** Hai ô cùng cột lệch nhau tối đa chừng này point */
const COLUMN_TOLERANCE = 3;
/** Khoảng cách dòng lớn hơn bội số này của chiều cao chữ thì đã ra khỏi bảng */
const MAX_ROW_PITCH = 3;
/** Khoảng cách dòng chênh nhau từ tỉ lệ này thì phân biệt được "xuống dòng trong ô" với "hàng mới" */
const PITCH_CONTRAST = 1.25;
/** Khoảng hở ngang ≥ bội số này của chiều cao chữ = sang ô khác. Đo thật: ô ≥ 3.9, văn xuôi < 1 */
export const CELL_GAP_RATIO = 2;

const sameX = (a: number, b: number): boolean => Math.abs(a - b) <= COLUMN_TOLERANCE;

const columnsOf = (line: TextLine): number[] => {
  const cells = line.cells ?? [];
  return cells
    .filter((cell, i) => {
      const previous = cells[i - 1];
      return (
        previous === undefined ||
        cell.x - (previous.x + previous.width) > Math.max(cell.height, previous.height) * CELL_GAP_RATIO
      );
    })
    .map((cell) => cell.x);
};

/** Tách danh sách dòng thành văn xuôi và hàng bảng, giữ nguyên thứ tự đọc */
export const layoutTables = (lines: readonly TextLine[]): LayoutItem[] => {
  const items: LayoutItem[] = [];
  let i = 0;
  while (i < lines.length) {
    const end = tableEnd(lines, i);
    if (end === i) {
      items.push({ kind: 'line', line: lines[i]! });
      i += 1;
      continue;
    }
    for (const row of rowsOf(lines.slice(i, end))) items.push({ kind: 'row', row });
    i = end;
  }
  return items;
};

/** Chỉ số ngay sau bảng bắt đầu ở `start`; bằng `start` nếu đó không phải bảng */
const tableEnd = (lines: readonly TextLine[], start: number): number => {
  if (lines[start]?.cells === undefined) return start;

  const columns = columnsOf(lines[start]!);
  let end = start + 1;
  let multiCell = 1;
  for (; end < lines.length; end += 1) {
    const line = lines[end]!;
    const pitch = line.y - lines[end - 1]!.y;
    if (pitch <= 0 || pitch > line.height * MAX_ROW_PITCH) break;
    // Dòng một ô chỉ thuộc bảng khi nó thẳng hàng với một cột đã biết
    if (line.cells === undefined && !columns.some((x) => sameX(x, line.x))) break;
    if (line.cells !== undefined) {
      multiCell += 1;
      columns.push(...columnsOf(line));
    }
  }
  // Một dòng lẻ có khoảng hở rộng là tiêu đề kèm số trang…, không phải bảng
  return multiCell >= 2 ? end : start;
};

const rowsOf = (lines: readonly TextLine[]): TableRow[] => {
  const columns: number[] = [];
  for (const x of lines.flatMap(columnsOf).sort((a, b) => a - b)) {
    if (!columns.some((c) => sameX(c, x))) columns.push(x);
  }

  const pitches = lines.slice(1).map((line, i) => line.y - lines[i]!.y);
  const min = Math.min(...pitches);
  const max = Math.max(...pitches);
  const wrapPitch = max / min >= PITCH_CONTRAST ? (min + max) / 2 : 0;

  const rows: TableRow[] = [];
  for (const [i, line] of lines.entries()) {
    const cells = line.cells ?? [line];
    const startsRow = sameX(cells[0]!.x, columns[0]!);
    const pitch = pitches[i - 1];
    const isNewRow =
      pitch === undefined || (wrapPitch > 0 ? pitch > wrapPitch : startsRow);
    if (isNewRow) rows.push(columns.map(() => []));

    const row = rows.at(-1)!;
    let column = 0;
    for (const cell of cells) {
      const exact = columns.findIndex((x) => sameX(x, cell.x));
      // Mảnh không thẳng cột nào là phần tiếp của ô đang đọc
      if (exact >= 0) column = exact;
      const target = row[column]!;
      const last = target.at(-1);
      if (last !== undefined && last.y === cell.y) {
        target[target.length - 1] = {
          ...last,
          text: `${last.text} ${cell.text}`,
          width: cell.x + cell.width - last.x,
        };
      } else {
        target.push(cell);
      }
    }
  }
  return rows;
};

/**
 * Một hàng thành một câu đọc được: các ô cách nhau bằng dấu phẩy để TTS ngắt
 * nhịp (`"Night Kingdom, Dạ Thần Quốc"`).
 */
export const rowToText = (row: TableRow): string =>
  row
    .map((cell) => cell.map((line) => line.text.trim()).join(' '))
    .filter((text) => text.length > 0)
    .reduce((left, right) => `${left}${/[,.;:!?…]$/.test(left) ? '' : ','} ${right}`);

/** Dòng theo đúng thứ tự đọc — bảng được trải ra từng ô. Dùng để dò toạ độ */
export const linesInReadingOrder = (lines: readonly TextLine[]): TextLine[] =>
  layoutTables(lines).flatMap((item) => (item.kind === 'line' ? [item.line] : item.row.flat()));
