import { FALLBACK_PAGES_PER_CHAPTER } from '@ln/shared';
import { bodyFontSize, scoreFontSize } from './signals/font-size.js';
import { normalizeOutline, scoreOutline } from './signals/outline.js';
import { scorePattern } from './signals/pattern.js';
import { scorePosition, scoreSparsePage } from './signals/position.js';
import { tableOfContentsPages } from './signals/toc.js';
import type { Page } from '../cleaner/types.js';
import type { DetectSource, DetectedChapter, ScoredCandidate, SignalScores } from './types.js';

/**
 * Tổng hợp các tín hiệu thành danh sách chương.
 *
 * Thứ tự ưu tiên theo plan: outline → font size → regex → vị trí → fallback
 * chia theo trang. Nhưng không chạy tuần tự "có cái này thì bỏ cái kia" —
 * mọi tín hiệu đều chấm điểm, chỉ khác trọng số. Lý do: file mẫu EN không có
 * outline **lẫn** font lớn hơn thân bài, chỉ regex + vị trí cứu được.
 */

export type DetectOptions = {
  /** Điểm tối thiểu để một dòng được coi là tiêu đề chương */
  minScore?: number;
  /** Số trang mỗi chương khi phải rơi về fallback */
  fallbackPagesPerChapter?: number;
  weights?: Partial<SignalWeights>;
};

export type SignalWeights = {
  outline: number;
  fontSize: number;
  pattern: number;
  position: number;
  sparsePage: number;
};

/**
 * Trọng số. Outline áp đảo vì khi có nó thì gần như chắc chắn đúng.
 *
 * `position` và `sparsePage` cố ý thấp: chúng là tín hiệu **hỗ trợ**, một
 * mình không đủ kết luận (mọi trang đều có dòng đầu tiên). Chúng chỉ đủ sức
 * đẩy một ứng viên đã khớp regex vượt ngưỡng.
 */
const DEFAULT_WEIGHTS: SignalWeights = {
  outline: 3,
  fontSize: 1.5,
  pattern: 1.5,
  position: 0.6,
  sparsePage: 0.4,
};

/**
 * Ngưỡng nhận. Chọn 1.4 để:
 * - regex mạnh (1.0 × 1.5 = 1.5) một mình đủ qua
 * - font lớn (1.0 × 1.5 = 1.5) một mình đủ qua
 * - vị trí + trang thưa (0.6 + 0.4 = 1.0) một mình KHÔNG đủ
 */
const DEFAULT_MIN_SCORE = 1.4;

/**
 * N dòng đầu mỗi trang luôn được xét. Dòng sau đó chỉ được xét khi **tự nó**
 * trông như tiêu đề (chữ to hơn thân bài, hoặc khớp mẫu) — bộ PDF Genshin có
 * ~40/55 tiêu đề Act nằm **giữa trang** (dòng 10–31), chỉ xét đầu trang là
 * mất gần hết chương.
 */
const MAX_LINES_PER_PAGE = 8;

/**
 * Vùng đầu trang dành cho running head, theo tỉ lệ chiều cao. Trùng ngưỡng
 * mặc định của `cleaner/header-footer.ts` — dòng nằm trong vùng này không
 * tính là "nội dung phía trên tiêu đề".
 */
const HEADER_ZONE_RATIO = 0.12;

/** Tiêu đề dài nhất gặp thật là 3 dòng (Act I file Nod-Krai) */
const MAX_TITLE_LINES = 3;

/**
 * Dòng giữa trang chỉ được xét khi tự nó trông như tiêu đề: chữ to hơn thân
 * bài, **hoặc** khớp mẫu và có khoảng trắng lớn phía trên.
 *
 * Khớp mẫu thôi chưa đủ ở giữa trang: câu văn ngắt dòng đúng chỗ ra dòng
 * `"Act II."` hay `"Chương III: người họ vẫn gọi là…"` (lỗi thật trên bộ PDF
 * Genshin). Tiêu đề cùng cỡ chữ thân bài thật thì luôn được tách ra bằng
 * khoảng trắng — đầu trang thì không cần, vì vị trí đã là tín hiệu.
 */
const looksLikeMidPageHeading = (fontSize: number, pattern: number, position: number): boolean =>
  fontSize > 0 || (pattern > 0 && position > 0);

const weightedTotal = (scores: SignalScores, weights: SignalWeights): number =>
  scores.outline * weights.outline +
  scores.fontSize * weights.fontSize +
  scores.pattern * weights.pattern +
  scores.position * weights.position +
  scores.sparsePage * weights.sparsePage;

/**
 * Chấm điểm mọi dòng có thể là tiêu đề.
 * Tách riêng khỏi `detectChapters` để `/detect` in được bảng điểm.
 */
export const scoreCandidates = (
  source: DetectSource,
  options: DetectOptions = {},
): ScoredCandidate[] => {
  const weights = { ...DEFAULT_WEIGHTS, ...options.weights };
  const outline = normalizeOutline(source.outline ?? []);
  const bodySize = bodyFontSize(source.pages);

  const tocPages = tableOfContentsPages(source.pages);

  const candidates: ScoredCandidate[] = [];

  for (const page of source.pages) {
    // Trang mục lục ăn điểm y hệt tiêu đề chương (font lớn + đầu trang) nhưng
    // không phải nội dung. Bỏ qua — trừ khi outline trỏ đích danh vào nó, vì
    // outline là nguồn đáng tin hơn mọi suy luận.
    const inOutline = outline.some((e) => e.pageNumber === page.pageNumber);
    if (!inOutline && tocPages.has(page.pageNumber)) continue;

    const sparse = scoreSparsePage(source.pages, page.pageNumber);

    const contentIndexes = page.lines
      .map((line, index) => ({ line, index }))
      .filter((x) => x.line.text.trim().length > 0);

    for (const [order, { line, index }] of contentIndexes.entries()) {
      const fontSize = scoreFontSize(line, bodySize);
      const pattern = scorePattern(line.text);
      const position = scorePosition(page, index);
      if (order >= MAX_LINES_PER_PAGE && !looksLikeMidPageHeading(fontSize, pattern, position)) {
        continue;
      }

      const scores: SignalScores = {
        outline: scoreOutline(line.text, page.pageNumber, outline),
        fontSize,
        pattern,
        position,
        sparsePage: sparse,
      };

      const total = weightedTotal(scores, weights);
      if (total <= 0) continue;

      candidates.push({
        pageNumber: page.pageNumber,
        lineIndex: index,
        text: line.text.trim(),
        scores,
        total,
      });
    }
  }

  return candidates.sort((a, b) => b.total - a.total);
};

/**
 * Phát hiện chương. Luôn trả về ít nhất một chương — sách nào cũng phải đọc
 * được, kể cả khi không nhận ra cấu trúc nào.
 */
export const detectChapters = (
  source: DetectSource,
  options: DetectOptions = {},
): DetectedChapter[] => {
  const minScore = options.minScore ?? DEFAULT_MIN_SCORE;

  const accepted = scoreCandidates(source, options)
    .filter((c) => c.total >= minScore)
    .sort((a, b) => a.pageNumber - b.pageNumber || a.lineIndex - b.lineIndex);

  const blocks = groupHeadingBlocks(accepted);
  if (blocks.length === 0) return fallbackByPage(source, options);

  const outline = normalizeOutline(source.outline ?? []);
  const pageOf = new Map(source.pages.map((p) => [p.pageNumber, p]));

  const starts = blocks.map((block, i) => {
    const head = block[0]!;
    const page = pageOf.get(head.pageNumber);
    const firstOnPage = blocks[i - 1]?.[0]?.pageNumber !== head.pageNumber;
    const midPage =
      head.lineIndex > 0 &&
      page !== undefined &&
      (!firstOnPage || hasBodyAbove(page, head.lineIndex));

    return {
      head,
      title: titleFor(block, page, firstOnPage ? outline : []),
      confidence: Math.max(...block.map((c) => c.total)),
      lineStart: midPage ? head.lineIndex : undefined,
    };
  });

  return starts.map((start, i): DetectedChapter => {
    const next = starts[i + 1];
    // Chương sau mở giữa trang thì trang đó thuộc cả hai chương: phần trên
    // tiêu đề là đuôi chương này, phần dưới là đầu chương sau
    let pageEnd = source.totalPages;
    if (next !== undefined) {
      pageEnd = next.lineStart === undefined ? next.head.pageNumber - 1 : next.head.pageNumber;
    }

    return {
      index: i,
      title: start.title,
      pageStart: start.head.pageNumber,
      pageEnd: Math.max(pageEnd, start.head.pageNumber),
      confidence: start.confidence,
      ...(start.lineStart === undefined ? {} : { lineStart: start.lineStart }),
    };
  });
};

/**
 * Gom ứng viên đã qua ngưỡng thành **khối tiêu đề**: các dòng liền nhau trên
 * cùng một trang là một tiêu đề bị ngắt dòng (`"Act I: … (The Outlander Who
 * Caught the"` + `"Wind) — phiên bản 1.0"`), không phải hai chương.
 *
 * Khác bản cũ "mỗi trang giữ một ứng viên": trang có hai tiêu đề cách xa
 * nhau (hết Act này, mở Act kia giữa trang) giờ ra đúng hai chương.
 */
const groupHeadingBlocks = (sorted: readonly ScoredCandidate[]): ScoredCandidate[][] => {
  const blocks: ScoredCandidate[][] = [];
  for (const candidate of sorted) {
    const current = blocks.at(-1);
    const last = current?.at(-1);
    const continues =
      last !== undefined &&
      last.pageNumber === candidate.pageNumber &&
      candidate.lineIndex === last.lineIndex + 1;

    if (current !== undefined && continues) current.push(candidate);
    else blocks.push([candidate]);
  }
  return blocks;
};

/**
 * Phía trên tiêu đề có nội dung thật không (bỏ qua running head). Không có
 * thì chương vẫn coi như mở đầu trang — tránh chương trước "ăn" thêm một
 * trang chỉ chứa header.
 */
const hasBodyAbove = (page: Page, lineIndex: number): boolean =>
  page.lines
    .slice(0, lineIndex)
    .some((l) => l.text.trim().length > 0 && l.y >= page.height * HEADER_ZONE_RATIO);

/**
 * Tên chương lấy từ outline khi có — outline là nguồn đáng tin nhất về *tên*,
 * kể cả khi text trên trang không khớp. Bên gọi chỉ truyền outline cho khối
 * tiêu đề **đầu tiên** của trang: outline trỏ tới trang, không trỏ tới dòng.
 *
 * Không có bước này thì chương do outline sinh ra lấy nhầm tên từ dòng thân
 * bài đầu trang ("Câu văn thân bài thứ 0."), vô nghĩa với người dùng.
 *
 * Không có outline: nối các dòng **cùng cỡ chữ** liền nhau trong khối, vì
 * tiêu đề dài bị ngắt dòng. Dòng khác cỡ (phụ đề nhỏ hơn) không nối vào.
 */
const titleFor = (
  block: readonly ScoredCandidate[],
  page: Page | undefined,
  outline: readonly { title: string; pageNumber: number }[],
): string => {
  const head = block[0]!;
  const entry = outline.find((e) => e.pageNumber === head.pageNumber);
  if (entry !== undefined) return entry.title;

  const headSize = page?.lines[head.lineIndex]?.fontSize;
  const parts = [head.text];
  for (const candidate of block.slice(1, MAX_TITLE_LINES)) {
    const size = page?.lines[candidate.lineIndex]?.fontSize;
    if (headSize === undefined || size === undefined || Math.abs(size - headSize) > 0.5) break;
    parts.push(candidate.text);
  }
  // `"Nod-"` + `"Krai"`: gạch nối cuối dòng tiêu đề là gạch nối thật của tên
  return parts
    .reduce((title, part) => (/[-‐]$/.test(title) ? `${title}${part}` : `${title} ${part}`))
    .replace(/\s+/g, ' ')
    .trim();
};

/**
 * Fallback: chia đều theo trang khi không nhận ra tín hiệu nào.
 *
 * Không bao giờ trả mảng rỗng — user vẫn phải mở được sách rồi tự sửa cấu
 * trúc ở màn xác nhận.
 */
export const fallbackByPage = (
  source: DetectSource,
  options: DetectOptions = {},
): DetectedChapter[] => {
  const perChapter = options.fallbackPagesPerChapter ?? FALLBACK_PAGES_PER_CHAPTER;
  const total = Math.max(source.totalPages, 1);
  const size = Math.max(perChapter, 1);

  const chapters: DetectedChapter[] = [];
  for (let start = 1; start <= total; start += size) {
    chapters.push({
      index: chapters.length,
      title: `Phần ${chapters.length + 1}`,
      pageStart: start,
      pageEnd: Math.min(start + size - 1, total),
      confidence: 0,
    });
  }

  return chapters;
};
