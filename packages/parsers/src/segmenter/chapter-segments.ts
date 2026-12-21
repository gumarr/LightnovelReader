import type { Rect, SegmentAnchor } from '@ln/shared';
import { textInRange, type ChapterRange, type CleanedPage } from '../cleaner/cleaner.js';
import { linesInReadingOrder } from '../cleaner/tables.js';
import type { Page, TextLine } from '../cleaner/types.js';
import { segmentText, type RawSegment, type SegmenterOptions } from './segmenter.js';
import { splitSentences } from './sentence-splitter.js';

/**
 * Dựng segment cho một chương, kèm neo về vị trí trong tài liệu gốc.
 *
 * Chạy segmenter **theo từng trang** thay vì ghép cả chương thành một chuỗi.
 * Lý do là neo: ghép cả chương thì offset của segment trỏ vào chuỗi ghép, và
 * để biết segment nằm ở trang nào phải dò ngược qua bảng offset — thêm một
 * chỗ sai. Chạy theo trang thì `page` đúng theo cấu trúc, không phải suy luận.
 *
 * Ngoại lệ duy nhất: câu bị ngắt qua hai trang (`continuesPrevious`) được kéo
 * trọn về trang trước, neo ở trang trước. Bản đầu chấp nhận cắt đôi vì sách
 * mẫu gần như không có; PDF in từ web thì hơn nửa số trang bị ngắt giữa câu.
 */

export type ChapterSegment = {
  /** Thứ tự trong chương, bắt đầu từ 0 */
  index: number;
  text: string;
  anchor: SegmentAnchor;
};

export type BuildSegmentsInput = {
  /** Text đã làm sạch, theo trang */
  cleaned: readonly CleanedPage[];
  /**
   * Trang gốc kèm toạ độ. Chỉ cần với PDF — dùng để dựng `rects`.
   * DOCX không có toạ độ thật nên bỏ qua.
   */
  pages?: readonly Page[];
  format: 'pdf' | 'docx';
  segmenter?: SegmenterOptions;
} & ChapterRange;

/**
 * Chuẩn hoá text để so khớp giữa segment (đã qua cleaner) và dòng gốc.
 *
 * Cleaner có nối dòng và gộp khoảng trắng nên hai chuỗi không bao giờ khớp
 * tuyệt đối. Bỏ hết khoảng trắng và hạ chữ thường là đủ để tìm ra dòng nào
 * đóng góp vào segment nào. Bỏ cả dấu phẩy vì cleaner chèn nó giữa các ô bảng.
 */
const normalize = (text: string): string => text.replace(/[\s,]+/g, '').toLowerCase();

/** Hình chữ nhật bao quanh một dòng, trong không gian trang PDF */
const rectOf = (line: TextLine): Rect => ({
  x: line.x,
  y: line.y,
  width: line.width,
  height: line.height,
});

/**
 * Tìm các dòng gốc đóng góp vào một segment.
 *
 * Không cố khớp chính xác từng ký tự — cleaner đã đổi chuỗi quá nhiều. Chỉ
 * cần biết segment phủ những dòng nào để viewer highlight đúng vùng.
 *
 * Trả mảng rỗng khi không khớp được dòng nào; khi đó neo chỉ còn số trang,
 * và viewer vẫn cuộn đúng trang — mất highlight chứ không mất chức năng.
 */
export const findLineRects = (segmentText: string, lines: readonly TextLine[]): Rect[] => {
  const needle = normalize(segmentText);
  if (needle.length === 0) return [];

  // Dựng chuỗi toàn trang cùng bảng tra ngược ký tự → dòng.
  //
  // Không dò theo từng dòng riêng lẻ: cleaner nối nhiều dòng thành một khối
  // rồi segmenter cắt lại theo ranh giới **câu**, nên phần lớn segment bắt
  // đầu ở giữa một dòng. Dò theo dòng chỉ bắt được segment trùng đúng đầu
  // dòng — đo trên sách thật là 226/4817 segment không khớp được, toàn những
  // câu nằm giữa đoạn.
  let haystack = '';
  const ownerLine: number[] = [];

  for (const [index, line] of lines.entries()) {
    const piece = normalize(line.text);
    haystack += piece;
    for (let i = 0; i < piece.length; i += 1) ownerLine.push(index);
  }

  const at = haystack.indexOf(needle);
  if (at < 0) return [];

  // Mọi dòng bị đoạn [at, at+needle.length) chạm vào
  const touched = new Set<number>();
  for (let i = at; i < at + needle.length; i += 1) {
    const owner = ownerLine[i];
    if (owner !== undefined) touched.add(owner);
  }

  return [...touched]
    .sort((a, b) => a - b)
    .map((index) => lines[index])
    .filter((line): line is TextLine => line !== undefined)
    .map(rectOf);
};

/**
 * Dựng segment cho một chương.
 *
 * Trang mục lục bị bỏ qua (cleaner đã đánh dấu `isTableOfContents`) — nội dung
 * đó không phải truyện, đọc lên thành "Bản quyền mười một, Lời tác giả mười bốn".
 */
export const buildChapterSegments = (input: BuildSegmentsInput): ChapterSegment[] => {
  const linesOf = new Map<number, TextLine[]>();
  for (const page of input.pages ?? []) {
    linesOf.set(page.pageNumber, linesInReadingOrder(page.lines));
  }

  const pages = input.cleaned
    .filter((p) => p.pageNumber >= input.pageStart && p.pageNumber <= input.pageEnd)
    .filter((p) => p.isTableOfContents !== true)
    // Chương mở/kết giữa trang chỉ lấy phần của mình
    .map((p) => ({ ...p, text: textInRange(p, input) }))
    .filter((p) => p.text.trim().length > 0);

  const segments: ChapterSegment[] = [];
  /** Số ký tự đầu trang đã bị trang trước kéo về */
  let consumed = 0;

  for (const [i, page] of pages.entries()) {
    const own = page.text.slice(consumed).trimEnd();
    const next = pages[i + 1];
    consumed = 0;

    let text = own;
    if (own.length > 0 && next?.continuesPrevious === true) {
      consumed = splitSentences(next.text)[0]?.end ?? 0;
      text = `${own} ${next.text.slice(0, consumed)}`;
    }

    for (const segment of segmentText(text, input.segmenter)) {
      // Câu dài bị cắt đúng ở ranh giới trang: mảnh sau nằm trọn ở trang kế
      const onNext = next !== undefined && segment.start >= own.length;
      const pageNumber = onNext ? next.pageNumber : page.pageNumber;
      const visible = onNext ? segment.text : segment.text.slice(0, own.length - segment.start);
      segments.push({
        index: segments.length,
        text: segment.text,
        anchor: anchorFor(input.format, pageNumber, segment, visible, linesOf.get(pageNumber) ?? []),
      });
    }
  }

  return segments;
};

/**
 * Neo của một segment.
 *
 * DOCX: `pageNumber` chính là chỉ số paragraph (xem `parser/docx.ts`), nên
 * dùng thẳng làm `nodePath` — viewer render mỗi paragraph một node theo đúng
 * thứ tự đó. `offset` là vị trí trong text đã sạch của paragraph.
 */
const anchorFor = (
  format: 'pdf' | 'docx',
  pageNumber: number,
  segment: RawSegment,
  /** Phần chữ của segment nằm trên trang này — ngắn hơn segment khi câu vắt trang */
  visibleText: string,
  sourceLines: readonly TextLine[],
): SegmentAnchor => {
  if (format === 'docx') {
    return { kind: 'docx', nodePath: `p:${pageNumber}`, offset: segment.start };
  }

  return { kind: 'pdf', page: pageNumber, rects: findLineRects(visibleText, sourceLines) };
};
