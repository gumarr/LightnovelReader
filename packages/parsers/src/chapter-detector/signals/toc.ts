import type { Page, TextLine } from '../../cleaner/types.js';

/**
 * Nhận diện trang mục lục.
 *
 * Mục lục có font tiêu đề lớn và nằm đầu trang nên ăn điểm y hệt tiêu đề
 * chương thật — file mẫu VI cho `"Mục lục"` 19pt ở trang 2 điểm 1.99, vượt
 * ngưỡng. Nhưng nó không phải nội dung, sinh ra một "chương" rỗng vô nghĩa.
 *
 * Tín hiệu nhận biết: nhiều dòng **kết thúc bằng số trang**. Quan sát thật:
 * `"Chương Hai: Đá văng ảo tưởng77"` — số dính liền, không có khoảng trắng.
 */

export type TocOptions = {
  /** Tỉ lệ dòng phải kết thúc bằng số thì trang mới bị coi là mục lục */
  minEntryRatio?: number;
  /** Trang phải có ít nhất chừng này dòng — vài dòng thì thống kê vô nghĩa */
  minLines?: number;
};

const DEFAULT_MIN_ENTRY_RATIO = 0.5;
const DEFAULT_MIN_LINES = 4;

/**
 * Dòng có dạng "mục lục": kết thúc bằng số trang, có thể dính liền chữ
 * (`…ảo tưởng77`) hoặc cách bằng khoảng trắng/dấu chấm (`… . . . 77`).
 */
export const looksLikeTocEntry = (text: string): boolean => {
  const trimmed = text.trim();
  if (trimmed.length === 0) return false;

  // Phải kết thúc bằng chữ số
  const match = /(\d{1,4})$/.exec(trimmed);
  if (match === null) return false;

  // Phần trước số phải có chữ — dòng chỉ toàn số là số trang, không phải mục
  const before = trimmed.slice(0, trimmed.length - match[1]!.length);
  return /\p{L}/u.test(before);
};

/**
 * Tiêu đề mục lục đứng riêng một dòng: `"Mục lục"`, `"Contents"`…
 *
 * Cần riêng vì mục lục in từ trang web (Chrome "Lưu thành PDF") **không có số
 * trang** — chỉ là danh sách link. Đo trên bộ PDF Genshin: trang 2 mỗi file
 * là `"Mục lục"` + 7–22 dòng tên Act, không dòng nào kết thúc bằng số, nên
 * luật số trang ở dưới bỏ sót và trang đó thành một "chương".
 *
 * Chỉ xét **dòng đầu tiên có nội dung** (bỏ qua số trang/header ngắn chỉ có
 * số) — một câu văn nhắc tới "mục lục" giữa trang không được tính.
 */
const TOC_HEADING = /^(?:mục lục|table of contents|contents)$/iu;

const startsWithTocHeading = (texts: readonly string[]): boolean => {
  const first = texts.map((t) => t.trim()).find((t) => /\p{L}/u.test(t));
  return first !== undefined && TOC_HEADING.test(first.replace(/[:：.]+$/u, '').trim());
};

/** Dấu kết câu đứng sau một từ — "phiên bản 3.0" hay "1. Mở đầu" không tính */
const SENTENCE_END = /\p{L}{2}[.!?…]+["”’»)\]]*(?:\s|$)/u;

const MAX_PROSE_RATIO = 0.25;

/**
 * Trang có văn xuôi — chặn chiều ngược lại: mục lục ngắn rồi thân bài mở luôn
 * trên cùng trang. Bỏ cả trang đó là mất chữ mà không báo gì.
 */
const hasProse = (lines: readonly TextLine[]): boolean =>
  lines.filter((l) => SENTENCE_END.test(l.text)).length > lines.length * MAX_PROSE_RATIO;

/**
 * Trang này có phải mục lục không.
 *
 * Không trả điểm số như các tín hiệu khác vì đây là **bộ lọc loại trừ**, kết
 * quả chỉ có đúng/sai: hoặc trang là mục lục (bỏ mọi ứng viên trên đó), hoặc
 * không.
 */
export const isTableOfContents = (page: Page, options: TocOptions = {}): boolean => {
  const minEntryRatio = options.minEntryRatio ?? DEFAULT_MIN_ENTRY_RATIO;
  const minLines = options.minLines ?? DEFAULT_MIN_LINES;

  const lines = page.lines.filter((l) => l.text.trim().length > 0);
  if (startsWithTocHeading(lines.map((l) => l.text)) && !hasProse(lines)) return true;
  if (lines.length < minLines) return false;

  const entries = lines.filter((l) => looksLikeTocEntry(l.text)).length;
  return entries / lines.length >= minEntryRatio;
};

const SIZE_TOLERANCE = 0.5;
const INDENT_TOLERANCE = 2;

/** Dòng có chữ — bỏ số trang "3 / 445" khỏi phép so bố cục */
const textLines = (page: Page): TextLine[] => page.lines.filter((l) => /\p{L}/u.test(l.text));

/**
 * Trang nối tiếp mục lục của trang trước.
 *
 * Mục lục dài sang trang thứ hai không lặp lại tiêu đề "Mục lục", và khi
 * không có số trang thì luật nào ở trên cũng bó tay. Gặp thật ở file gộp 445
 * trang: trang 3 và 4 thành ba "chương" giả. Nhận bằng bố cục: mọi dòng cùng
 * cỡ chữ và cùng lề với mục lục đang chạy, và không có câu văn nào. Có dòng
 * to hơn (tiêu đề chương) hay có văn xuôi thì mục lục đã hết.
 */
const continuesToc = (toc: Page, page: Page): boolean => {
  const entries = textLines(toc).filter((l) => !TOC_HEADING.test(l.text.trim()));
  const lines = textLines(page);
  if (entries.length === 0 || lines.length === 0 || hasProse(lines)) return false;

  return lines.every((line) =>
    entries.some(
      (entry) =>
        entry.fontSize !== undefined &&
        line.fontSize !== undefined &&
        Math.abs(entry.fontSize - line.fontSize) <= SIZE_TOLERANCE &&
        Math.abs(entry.x - line.x) <= INDENT_TOLERANCE,
    ),
  );
};

/** Số trang của mọi trang mục lục, gồm cả các trang nối tiếp */
export const tableOfContentsPages = (
  pages: readonly Page[],
  options: TocOptions = {},
): Set<number> => {
  const found = new Set<number>();
  let previous: Page | undefined;
  for (const page of pages) {
    const isToc =
      isTableOfContents(page, options) || (previous !== undefined && continuesToc(previous, page));
    if (isToc) found.add(page.pageNumber);
    previous = isToc ? page : undefined;
  }
  return found;
};
