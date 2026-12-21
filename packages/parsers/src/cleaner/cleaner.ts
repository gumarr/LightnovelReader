import { tableOfContentsPages, type TocOptions } from '../chapter-detector/signals/toc.js';
import { reorderColumns, type ColumnOptions } from './columns.js';
import { dehyphenate, type DehyphenateOptions } from './dehyphenate.js';
import { stripHeadersFooters, type HeaderFooterOptions } from './header-footer.js';
import { endsSentence, mergeLines, type MergeLinesOptions } from './merge-lines.js';
import { layoutTables, rowToText } from './tables.js';
import type { Page, TextLine } from './types.js';

/**
 * Ghép bốn bước làm sạch thành một pipeline.
 *
 * Thứ tự **bắt buộc**: bỏ header/footer → sắp lại cột → nối từ bị ngắt →
 * nối dòng. Đổi thứ tự sẽ sai:
 * - header/footer phải bỏ trước khi sắp cột, nếu không số trang nằm giữa
 *   trang sẽ bị coi là dòng thân và làm nhiễu thống kê rãnh;
 * - de-hyphenate phải chạy trước merge-lines vì nó cần thấy ký tự `\n`.
 */

export type CleanOptions = {
  headerFooter?: HeaderFooterOptions;
  columns?: ColumnOptions;
  dehyphenate?: DehyphenateOptions;
  mergeLines?: MergeLinesOptions;
  tableOfContents?: TocOptions;
  /** Bỏ nội dung trang mục lục. Mặc định bật. */
  skipTableOfContents?: boolean;
  /**
   * Chỗ cắt giữa trang: số trang → chỉ số dòng (trong `Page.lines` gốc) nơi
   * một chương mở đầu. Trang có chỗ cắt được làm sạch **từng phần riêng**,
   * để merge-lines không nối đuôi chương trước vào tiêu đề chương sau.
   */
  cuts?: ReadonlyMap<number, readonly number[]>;
};

export type CleanedPage = {
  pageNumber: number;
  text: string;
  /** Trang bị nhận là mục lục — text để rỗng, xem `skipTableOfContents` */
  isTableOfContents?: boolean;
  /**
   * Chỉ có ở trang có chỗ cắt (`CleanOptions.cuts`): text theo từng phần,
   * `lineStart` là dòng gốc đầu phần. `text` = các phần nối bằng `\n`.
   */
  parts?: { lineStart: number; text: string }[];
  /** Trang mở đầu bằng phần tiếp của câu dở ở trang có nội dung ngay trước */
  continuesPrevious?: boolean;
};

/** Phạm vi một chương, tính tới dòng ở trang đầu/cuối — xem `DetectedChapter` */
export type ChapterRange = {
  pageStart: number;
  pageEnd: number;
  /** Dòng gốc mở chương trên `pageStart`. Không có = đầu trang */
  lineStart?: number | undefined;
  /** Dòng gốc mở chương **kế** trên `pageEnd` (không thuộc chương này) */
  lineEnd?: number | undefined;
};

/**
 * Ghép các dòng của một trang thành text thô, mỗi dòng một `\n`. Chỗ nào bố
 * cục cho thấy rõ là **hết khối** thì chèn thêm một dòng trống — merge-lines
 * coi dòng trống là ranh giới đoạn tuyệt đối.
 *
 * Cần vì tiêu đề không chấm câu: `"… — phiên bản 1.0"` + `"Bối cảnh trước
 * Act"` + `"Sau khi ba ngôi đền…"` bị nối thành **một** câu dài, TTS đọc
 * liền một hơi không ngắt (lỗi thật trên bộ PDF Genshin). Chỉ nhìn chữ thì
 * không phân biệt được với câu văn ngắt dòng; nhìn bố cục thì rõ.
 */
export const pageToText = (page: Page): string => {
  const lines = contentLines(page);
  const typical = median(gapsOf(lines).filter((g) => g >= 0));
  const bodySize = bodySizeOf(lines);

  const out: string[] = [];
  let previous: TextLine | undefined;
  for (const item of layoutTables(lines)) {
    if (item.kind === 'row') {
      // Mỗi hàng bảng là một khối riêng
      out.push('', rowToText(item.row), '');
      previous = undefined;
      continue;
    }

    const { line } = item;
    const text = line.text.trim();
    if (previous === undefined) {
      out.push(text);
    } else if (isBlockBreak(previous, line, typical)) {
      out.push('', text);
    } else if (continuesHeading(previous, line, bodySize)) {
      // Tiêu đề dài bị ngắt dòng → một dòng, để segmenter không cắt đôi tên
      out[out.length - 1] = joinHeading(out.at(-1) ?? '', text);
    } else if (SOFT_OPENER.test(text) && wrapsInto(previous, line, rightEdge(lines))) {
      out[out.length - 1] = `${out.at(-1) ?? ''} ${text}`;
    } else {
      out.push(text);
    }
    previous = line;
  }
  return out.join('\n');
};

const contentLines = (page: Page): TextLine[] =>
  page.lines.filter((line) => line.text.trim().length > 0);

const bodySizeOf = (lines: readonly TextLine[]): number =>
  median(lines.map((l) => l.fontSize ?? 0).filter((f) => f > 0));

const rightEdge = (lines: readonly TextLine[]): number =>
  Math.max(...lines.map((l) => l.x + l.width));

/**
 * Dấu mở vừa có thể là lời thoại mới, vừa có thể nằm giữa câu. merge-lines
 * chỉ thấy chữ nên luôn cắt; ở đây có toạ độ nên phân biệt được:
 * `"…đồng thanh chúc"` ↵ `"“thượng lộ bình an”."` là **một** câu.
 * Không gồm `-`, `*`, `•`: đó là gạch đầu dòng.
 */
const SOFT_OPENER = /^["“「『—–]/;

/**
 * `next` có phải phần tiếp của `line` do hết chỗ mà xuống dòng không: câu
 * chưa hết, và từ đầu của `next` không còn nhét vừa vào cuối `line`.
 */
const wrapsInto = (line: TextLine, next: TextLine, right: number): boolean => {
  const text = line.text.trim();
  if (endsSentence(text)) return false;
  const firstWord = next.text.trim().split(/\s/)[0] ?? '';
  const charWidth = line.width / Math.max(text.length, 1);
  return line.x + line.width + (firstWord.length + 1) * charWidth > right;
};

/** Dưới số dòng này thì mép phải của trang không đo được */
const MIN_LINES_FOR_EDGE = 5;

/**
 * Trang `page` mở đầu bằng phần tiếp của câu đang dở ở cuối `previous`.
 *
 * Đo trên bộ PDF Genshin: hơn nửa số trang bị ngắt giữa câu. Không nối thì
 * TTS đọc `"…chưa có vinh quang nào, và"` rồi nghỉ, rồi mới `"hạn đăng ký…"`.
 */
const continuesAcrossPages = (previous: Page, page: Page): boolean => {
  const before = contentLines(previous);
  const after = contentLines(page);
  const last = before.at(-1);
  const first = after[0];
  if (last === undefined || first === undefined) return false;
  if (before.length < MIN_LINES_FOR_EDGE) return false;
  if (last.cells !== undefined || first.cells !== undefined) return false;
  if (/^[-*•]/.test(first.text.trim())) return false;

  // Tiêu đề, chú thích khác cỡ chữ thì không phải cùng một đoạn văn
  const a = last.fontSize ?? 0;
  const b = first.fontSize ?? 0;
  if (Math.abs(a - b) > Math.max(a, b) * 0.03) return false;
  if (a > bodySizeOf(before) * FONT_CHANGE_RATIO) return false;

  return wrapsInto(last, first, rightEdge(before));
};

/** Hai dòng liền nhau cùng cỡ chữ lớn hơn thân bài = một tiêu đề bị ngắt */
const continuesHeading = (previous: TextLine, line: TextLine, bodySize: number): boolean => {
  const a = previous.fontSize;
  const b = line.fontSize;
  if (a === undefined || b === undefined || bodySize <= 0) return false;
  return a >= bodySize * FONT_CHANGE_RATIO && Math.abs(a - b) <= a * 0.03;
};

/** `"Nod-"` + `"Krai"` → `"Nod-Krai"`: tiêu đề hiếm khi ngắt từ, gạch nối là thật */
const joinHeading = (left: string, right: string): string =>
  /[-‐]$/.test(left) ? `${left}${right}` : `${left} ${right}`;

/** Chênh cỡ chữ từ tỉ lệ này trở lên = đổi khối (tiêu đề ↔ thân bài) */
const FONT_CHANGE_RATIO = 1.15;
/** Khoảng hở dọc ≥ bội số này của khoảng hở thường gặp = hết đoạn */
const GAP_MULTIPLIER = 2;

const isBlockBreak = (previous: TextLine, line: TextLine, typicalGap: number): boolean => {
  const a = previous.fontSize;
  const b = line.fontSize;
  if (a !== undefined && b !== undefined && a > 0 && b > 0) {
    if (Math.max(a, b) / Math.min(a, b) >= FONT_CHANGE_RATIO) return true;
  }
  // Khoảng hở âm = nhảy cột/nhảy ngược, không phải khoảng trắng giữa đoạn
  const gap = line.y - (previous.y + previous.height);
  return typicalGap > 0 && gap >= typicalGap * GAP_MULTIPLIER;
};

const gapsOf = (lines: readonly TextLine[]): number[] =>
  lines.slice(1).map((line, i) => line.y - ((lines[i]?.y ?? 0) + (lines[i]?.height ?? 0)));

const median = (values: readonly number[]): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};

/**
 * Làm sạch text theo trang. Trả về text từng trang để chapter detector còn
 * ánh xạ được chương ↔ khoảng trang.
 */
export const cleanPages = (pages: readonly Page[], options: CleanOptions = {}): CleanedPage[] => {
  const withoutRunningHeads = stripHeadersFooters(pages, options.headerFooter);

  const tocPages =
    (options.skipTableOfContents ?? true)
      ? tableOfContentsPages(withoutRunningHeads, options.tableOfContents)
      : new Set<number>();

  let previous: Page | undefined;

  return withoutRunningHeads.map((page, i): CleanedPage => {
    // Mục lục không phải nội dung để đọc — nếu giữ lại, TTS sẽ đọc to
    // "Bản quyền mười một, Lời tác giả mười bốn…". Vẫn trả về trang để
    // `pageNumber` không lệch với `pages` đầu vào.
    if (tocPages.has(page.pageNumber)) {
      return { pageNumber: page.pageNumber, text: '', isTableOfContents: true };
    }

    const ordered = reorderColumns(page, options.columns);
    const continues =
      previous !== undefined && continuesAcrossPages(previous, ordered)
        ? { continuesPrevious: true }
        : {};
    if (contentLines(ordered).length > 0) previous = ordered;

    const cuts = options.cuts?.get(page.pageNumber);
    const original = pages[i];
    if (cuts === undefined || cuts.length === 0 || original === undefined) {
      return {
        pageNumber: ordered.pageNumber,
        text: cleanText(pageToText(ordered), options),
        ...continues,
      };
    }

    const parts = splitAtCuts(ordered, original, cuts).map((part) => ({
      lineStart: part.lineStart,
      text: cleanText(pageToText(part.page), options),
    }));
    return {
      pageNumber: ordered.pageNumber,
      text: parts
        .map((p) => p.text)
        .filter((t) => t.length > 0)
        .join('\n'),
      parts,
      ...continues,
    };
  });
};

/**
 * Chia dòng (đã bỏ header, đã sắp cột) thành các phần theo chỗ cắt. Dòng
 * thuộc phần có `lineStart` lớn nhất ≤ chỉ số gốc của nó. Chỉ số gốc tra
 * theo **chính object dòng** — các bước trước chỉ lọc/sắp lại, không tạo mới.
 */
const splitAtCuts = (
  ordered: Page,
  original: Page,
  cuts: readonly number[],
): { lineStart: number; page: Page }[] => {
  const rawIndex = new Map(original.lines.map((line, index) => [line, index]));
  const starts = [0, ...[...cuts].filter((c) => c > 0).sort((a, b) => a - b)];
  const unique = [...new Set(starts)];

  return unique.map((lineStart, k) => {
    const next = unique[k + 1] ?? Number.POSITIVE_INFINITY;
    const lines = ordered.lines.filter((line) => {
      const index = rawIndex.get(line) ?? 0;
      return index >= lineStart && index < next;
    });
    return { lineStart, page: { ...ordered, lines } };
  });
};

/**
 * Text của một trang **trong phạm vi chương**: trang đầu bỏ phần trên
 * `lineStart`, trang cuối bỏ phần từ `lineEnd` trở đi.
 *
 * Trang không có `parts` (không có chỗ cắt) trả nguyên `text`.
 */
export const textInRange = (page: CleanedPage, range: ChapterRange): string => {
  const from = page.pageNumber === range.pageStart ? (range.lineStart ?? 0) : 0;
  const to =
    page.pageNumber === range.pageEnd ? (range.lineEnd ?? Number.POSITIVE_INFINITY) : Number.POSITIVE_INFINITY;
  if (page.parts === undefined) return page.text;

  return page.parts
    .filter((part) => part.lineStart >= from && part.lineStart < to)
    .map((part) => part.text)
    .filter((text) => text.length > 0)
    .join('\n');
};

/**
 * Làm sạch một khối text không có toạ độ (DOCX, hoặc trang PDF đã ghép dòng).
 * Chỉ chạy được de-hyphenate + merge dòng.
 */
export const cleanText = (text: string, options: CleanOptions = {}): string =>
  mergeLines(dehyphenate(text, options.dehyphenate), options.mergeLines);
