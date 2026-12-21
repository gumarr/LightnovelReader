import type { BookFormat } from '@ln/shared';
import { CELL_GAP_RATIO } from '../cleaner/tables.js';
import type { Page, TextLine } from '../cleaner/types.js';
import type { OutlineEntry } from '../chapter-detector/types.js';
import { createObjectReader, type Inflate, type PdfObjectReader } from './actual-text.js';
import { ParseError, type DocumentParser, type ParsedDocument, type ParseOptions } from './types.js';

/**
 * Parser PDF dựa trên `pdfjs-dist`.
 *
 * Không hỗ trợ PDF scan (ảnh, không có text layer) — phát hiện sớm và báo
 * lỗi rõ ràng thay vì trả về tài liệu rỗng khiến user tưởng app hỏng.
 */

/** Chiều cao hàng dùng để gom item thành dòng (point) */
const ROW_QUANTIZE = 3;

/**
 * Tỉ lệ trang phải có text thì mới coi là PDF có text layer.
 * PDF sách thật luôn có vài trang ảnh (bìa, minh hoạ) nên không đòi 100%.
 */
const MIN_TEXT_PAGE_RATIO = 0.2;

/** Số trang lấy mẫu để phát hiện PDF scan — không cần đọc cả sách */
const SCAN_PROBE_PAGES = 20;

/**
 * Kiểu tối thiểu của pdfjs mà parser cần. Khai báo tại chỗ để không phụ
 * thuộc kiểu nội bộ của thư viện (chúng đổi giữa các bản).
 */
type PdfTextItem = {
  str: string;
  width: number;
  height: number;
  transform: number[];
};

type PdfPage = {
  getViewport(params: { scale: number }): { width: number; height: number };
  getTextContent(params?: { includeMarkedContent?: boolean }): Promise<{ items: unknown[] }>;
  /** Tham chiếu object của trang — cần để tự đọc ActualText */
  ref?: { num: number; gen: number } | null;
};

type PdfDocument = {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfPage>;
  getTextContent?: never;
  getOutline(): Promise<PdfOutlineItem[] | null>;
  getDestination(id: string): Promise<unknown[] | null>;
  getPageIndex(ref: unknown): Promise<number>;
  /** Byte thô của cả file. Chỉ dùng khi có `inflate` để đọc ActualText */
  getData?(): Promise<Uint8Array>;
};

type PdfOutlineItem = {
  title: string;
  dest: string | unknown[] | null;
  items?: PdfOutlineItem[];
};

/**
 * Hàm nạp tài liệu. Tách ra làm tham số để test được mà không cần file thật,
 * và để `apps/main` truyền bản pdfjs đã cấu hình riêng cho Electron.
 */
export type PdfLoader = (filePath: string) => Promise<PdfDocument>;

const isTextItem = (item: unknown): item is PdfTextItem => {
  if (typeof item !== 'object' || item === null) return false;
  const candidate = item as Record<string, unknown>;
  return (
    typeof candidate['str'] === 'string' &&
    typeof candidate['width'] === 'number' &&
    typeof candidate['height'] === 'number' &&
    Array.isArray(candidate['transform'])
  );
};

type MarkedContentItem = { type: string };

const isMarkedContent = (item: unknown): item is MarkedContentItem =>
  typeof item === 'object' &&
  item !== null &&
  typeof (item as Record<string, unknown>)['type'] === 'string' &&
  !('str' in item);

/**
 * Thay phần text bên trong mỗi `BDC … /ActualText … EMC` bằng chính ActualText.
 *
 * `marked` là danh sách BDC của trang theo thứ tự (xem `actual-text.ts`).
 * Số BDC phải **bằng đúng** số marker `beginMarkedContentProps` pdfjs trả về,
 * nếu không thì không biết BDC nào ứng với marker nào → trả items nguyên
 * trạng (bỏ marker), chấp nhận text lỗi dấu thay vì gán nhầm chữ.
 */
export const applyActualText = (
  items: readonly unknown[],
  marked: readonly (string | null)[] | undefined,
): unknown[] => {
  const textOnly = items.filter((item) => !isMarkedContent(item));
  if (marked === undefined) return textOnly;

  const markerCount = items.filter(
    (item) => isMarkedContent(item) && item.type === 'beginMarkedContentProps',
  ).length;
  if (markerCount !== marked.length) return textOnly;

  const out: unknown[] = [];
  let next = 0;
  // Mỗi tầng marked content: ActualText của tầng (null = không thay) + item gom được
  const stack: { actual: string | null; items: PdfTextItem[] }[] = [];
  const replacing = (): { actual: string | null; items: PdfTextItem[] } | undefined =>
    stack.find((level) => level.actual !== null);

  for (const item of items) {
    if (isMarkedContent(item)) {
      if (item.type === 'beginMarkedContentProps') {
        stack.push({ actual: marked[next] ?? null, items: [] });
        next += 1;
      } else if (item.type === 'beginMarkedContent') {
        stack.push({ actual: null, items: [] });
      } else if (item.type === 'endMarkedContent') {
        const level = stack.pop();
        // Chỉ tầng ngoài cùng có ActualText mới phát item — tầng trong đã bị nó thay
        if (typeof level?.actual === 'string' && replacing() === undefined) {
          const merged = mergeSpan(level.actual, level.items);
          if (merged !== undefined) out.push(merged);
        }
      }
      continue;
    }

    const target = replacing();
    if (target !== undefined) {
      if (isTextItem(item)) target.items.push(item);
      continue;
    }
    out.push(item);
  }

  return out;
};

/** Một item thay cho cả cụm glyph, giữ toạ độ của cụm */
const mergeSpan = (actual: string, items: readonly PdfTextItem[]): PdfTextItem | undefined => {
  const first = items[0];
  if (first === undefined) return undefined;
  const left = first.transform[4] ?? 0;
  const right = Math.max(...items.map((i) => (i.transform[4] ?? 0) + i.width));
  // Skia có khi nhét cả dấu cách đứng trước vào cụm mà ActualText thì không
  // có (`" ở"` → ActualText `"ở"`). Giữ lại khoảng trắng hai đầu của glyph
  // gốc, nếu không `"mắt ở"` dính thành `"mắtở"`.
  const original = items.map((i) => i.str).join('');
  const lead = /^\s/.test(original) && !/^\s/.test(actual) ? ' ' : '';
  const trail = /\s$/.test(original) && !/\s$/.test(actual) ? ' ' : '';
  return {
    str: `${lead}${actual}${trail}`,
    width: right - left,
    height: Math.max(...items.map((i) => i.height)),
    transform: first.transform,
  };
};

/**
 * Gom các item rời của pdfjs thành dòng.
 *
 * pdfjs trả text theo thứ tự vẽ với gốc toạ độ ở góc **dưới**-trái, trong
 * khi phần còn lại của codebase dùng góc trên-trái. Hàm này lo cả hai việc.
 */
export const groupItemsIntoLines = (
  items: readonly unknown[],
  viewportHeight: number,
): TextLine[] => {
  // Gom theo **khoảng cách thực tế** thay vì chia bucket cố định: hai item
  // lệch 1pt vẫn có thể rơi khác bucket nếu nằm sát ranh giới, khiến một
  // dòng chữ bị tách làm đôi.
  const positioned: { yTop: number; item: PdfTextItem }[] = [];

  for (const item of items) {
    if (!isTextItem(item)) continue;
    if (item.str.length === 0) continue;

    const yBottom = item.transform[5];
    if (typeof yBottom !== 'number') continue;

    positioned.push({ yTop: viewportHeight - yBottom, item });
  }

  positioned.sort((a, b) => a.yTop - b.yTop);

  const rows: { yTop: number; items: PdfTextItem[] }[] = [];
  for (const { yTop, item } of positioned) {
    const current = rows.at(-1);
    if (current !== undefined && yTop - current.yTop <= ROW_QUANTIZE) {
      current.items.push(item);
      continue;
    }
    rows.push({ yTop, items: [item] });
  }

  return rows
    .map((row): TextLine | undefined => {
      // Item chỉ có khoảng trắng vẫn phải giữ để ghép chữ: Skia vẽ dấu cách
      // thành item riêng cao 0pt, bỏ đi là "Mở Đầu" thành "MởĐầu". Nhưng nó
      // không được góp vào toạ độ/cỡ chữ của dòng.
      const visible = row.items.filter((i) => i.str.trim().length > 0);
      if (visible.length === 0) return undefined;
      const all = [...row.items].sort((a, b) => (a.transform[4] ?? 0) - (b.transform[4] ?? 0));
      const sorted = [...visible].sort((a, b) => (a.transform[4] ?? 0) - (b.transform[4] ?? 0));
      const xs = sorted.map((i) => i.transform[4] ?? 0);
      const x = Math.min(...xs);
      const right = Math.max(...sorted.map((i, n) => (xs[n] ?? 0) + i.width));
      const height = Math.max(...sorted.map((i) => i.height));

      return {
        text: tidyText(joinItems(all)),
        x,
        y: row.yTop,
        width: right - x,
        height,
        // Cỡ chữ suy từ chiều cao glyph — chapter detector cần để so với thân bài
        fontSize: height,
        ...cellsOf(all, row.yTop),
      };
    })
    .filter((line): line is TextLine => line !== undefined && line.text.length > 0);
};

/**
 * Trình đọc ActualText cho cả tài liệu. Tốn thêm một bản sao file trong bộ
 * nhớ suốt lúc parse — chấp nhận vì parse chỉ chạy lúc import.
 */
const objectReaderFor = async (
  doc: PdfDocument,
  inflate: Inflate | undefined,
): Promise<PdfObjectReader | undefined> => {
  if (inflate === undefined || doc.getData === undefined) return undefined;
  return createObjectReader(await doc.getData(), inflate);
};

/**
 * Khoảng hở ngang giữa hai item, theo tỉ lệ chiều cao chữ, từ đó trở lên
 * coi là có dấu cách dù PDF không vẽ glyph cách. Kerning trong một từ chỉ
 * cỡ 0.05–0.1em; ô bảng cạnh nhau thì hở cả chục pt.
 */
const SPACE_GAP_RATIO = 0.25;

/**
 * Nối item của một dòng. Thêm dấu cách ở chỗ hở đủ rộng mà hai bên đều chưa
 * có khoảng trắng — ô bảng in từ HTML (`"The Outlander Who"` | `"Người Lạ…"`)
 * không có glyph cách nào giữa hai ô, ghép thẳng ra `"WhoNgười"`.
 */
const joinItems = (sorted: readonly PdfTextItem[]): string => {
  let text = '';
  let previous: PdfTextItem | undefined;
  for (const item of sorted) {
    if (previous !== undefined) {
      const gap = (item.transform[4] ?? 0) - ((previous.transform[4] ?? 0) + previous.width);
      const height = Math.max(previous.height, item.height);
      const spaced = /\s$/.test(text) || /^\s/.test(item.str);
      if (!spaced && height > 0 && gap > height * SPACE_GAP_RATIO) text += ' ';
    }
    text += item.str;
    previous = item;
  }
  return text;
};

/**
 * Dấu tách rời (`e` + U+0302) → chữ dựng sẵn; U+0000 là glyph không ánh xạ
 * được, giữ lại chỉ làm TTS đọc sai.
 */
const tidyText = (text: string): string =>
  text.normalize('NFC').replaceAll('\u0000', '').replace(/\s+/g, ' ').trim();

/**
 * Tách dòng thành mảnh khi có khoảng hở rộng cỡ ô bảng. Cắt ở **mọi** chỗ hở
 * cỡ dấu cách, không chỉ chỗ rộng: hai cột có khi gần chạm nhau ở hàng chữ
 * dài. `tables.ts` ghép lại các mảnh không thẳng cột.
 */
const cellsOf = (sorted: readonly PdfTextItem[], y: number): { cells?: TextLine[] } => {
  const groups: PdfTextItem[][] = [];
  let hasWideGap = false;
  let previous: PdfTextItem | undefined;
  let afterSpace = false;
  for (const item of sorted) {
    if (item.str.trim().length === 0) {
      afterSpace = true;
      continue;
    }
    const gap =
      previous === undefined
        ? Number.POSITIVE_INFINITY
        : (item.transform[4] ?? 0) - ((previous.transform[4] ?? 0) + previous.width);
    const height = Math.max(previous?.height ?? 0, item.height);
    if (previous !== undefined && gap > height * CELL_GAP_RATIO) hasWideGap = true;
    if (afterSpace || gap > height * SPACE_GAP_RATIO) groups.push([item]);
    else groups.at(-1)!.push(item);
    previous = item;
    afterSpace = false;
  }
  if (!hasWideGap) return {};

  return {
    cells: groups.map((group) => {
      const x = group[0]!.transform[4] ?? 0;
      const last = group.at(-1)!;
      const height = Math.max(...group.map((i) => i.height));
      return {
        text: tidyText(joinItems(group)),
        x,
        y,
        width: (last.transform[4] ?? 0) + last.width - x,
        height,
        fontSize: height,
      };
    }),
  };
};

/** Đọc outline, phân giải đích tới số trang */
export const readOutline = async (doc: PdfDocument): Promise<OutlineEntry[]> => {
  const raw = await doc.getOutline();
  if (raw === null || raw.length === 0) return [];

  const entries: OutlineEntry[] = [];

  // Outline lồng nhau: mục con cũng là chương thật, phải lấy hết
  const walk = async (items: readonly PdfOutlineItem[]): Promise<void> => {
    for (const item of items) {
      const pageNumber = await resolveDestination(doc, item.dest);
      entries.push(pageNumber === undefined ? { title: item.title } : { title: item.title, pageNumber });
      if (item.items !== undefined && item.items.length > 0) await walk(item.items);
    }
  };

  await walk(raw);
  return entries;
};

/**
 * Đích outline → số trang.
 *
 * PDF hỏng đích là chuyện thường; nuốt lỗi ở đây là đúng chỗ vì mục outline
 * hỏng không được phép làm hỏng cả lần import — mục đó chỉ bị bỏ qua.
 */
const resolveDestination = async (
  doc: PdfDocument,
  dest: string | unknown[] | null,
): Promise<number | undefined> => {
  if (dest === null) return undefined;

  try {
    const resolved = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
    const ref = Array.isArray(resolved) ? resolved[0] : undefined;
    if (ref === undefined || ref === null) return undefined;
    return (await doc.getPageIndex(ref)) + 1;
  } catch {
    return undefined;
  }
};

/**
 * PDF có text layer dùng được không.
 *
 * Lấy mẫu vài trang đầu thay vì đọc cả sách — file scan 300 trang mà đọc hết
 * mới báo lỗi thì user chờ vô ích.
 */
export const hasTextLayer = async (doc: PdfDocument, probePages = SCAN_PROBE_PAGES): Promise<boolean> => {
  const limit = Math.min(doc.numPages, probePages);
  if (limit === 0) return false;

  let withText = 0;
  for (let p = 1; p <= limit; p += 1) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const hasText = content.items.some((item) => isTextItem(item) && item.str.trim().length > 0);
    if (hasText) withText += 1;
  }

  return withText / limit >= MIN_TEXT_PAGE_RATIO;
};

export type PdfParserOptions = {
  /**
   * Giải nén Flate (`zlib.inflateSync` ở Node). Có thì parser tự đọc
   * ActualText để sửa chữ Việt hai dấu trong PDF in từ Chrome; không có thì
   * dùng nguyên text pdfjs trả về.
   */
  inflate?: Inflate;
};

export const createPdfParser = (load: PdfLoader, parserOptions: PdfParserOptions = {}): DocumentParser => ({
  format: 'pdf' satisfies BookFormat,
  extensions: ['.pdf'],

  async parse(filePath: string, options: ParseOptions = {}): Promise<ParsedDocument> {
    let doc: PdfDocument;
    try {
      doc = await load(filePath);
    } catch (cause) {
      throw new ParseError('corrupt-file', 'Không đọc được file PDF. File có thể đã hỏng.', {
        cause,
      });
    }

    if (doc.numPages === 0) {
      throw new ParseError('empty-document', 'File PDF không có trang nào.');
    }

    if (!(await hasTextLayer(doc))) {
      throw new ParseError(
        'scanned-pdf',
        'PDF này là bản scan (chỉ có ảnh, không có text). ' +
          'Ứng dụng cần text để tạo audio — hãy dùng bản PDF có text layer, ' +
          'hoặc chạy OCR trước khi import.',
      );
    }

    const limit = Math.min(doc.numPages, options.maxPages ?? doc.numPages);
    const pages: Page[] = [];
    const reader = await objectReaderFor(doc, parserOptions.inflate);

    for (let p = 1; p <= limit; p += 1) {
      const page = await doc.getPage(p);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent({ includeMarkedContent: true });
      const marked =
        reader !== undefined && page.ref ? reader.markedContentOf(page.ref) : undefined;

      pages.push({
        pageNumber: p,
        width: viewport.width,
        height: viewport.height,
        lines: groupItemsIntoLines(applyActualText(content.items, marked), viewport.height),
      });

      options.onProgress?.(p, limit);
    }

    return {
      format: 'pdf',
      pages,
      outline: await readOutline(doc),
      totalPages: doc.numPages,
      hasRealPages: true,
    };
  },
});
