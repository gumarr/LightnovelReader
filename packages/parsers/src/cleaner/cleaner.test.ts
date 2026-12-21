import { describe, expect, it } from 'vitest';
import { cleanPages, cleanText, textInRange } from './cleaner.js';
import type { Page, TextLine } from './types.js';

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;

const line = (text: string, x: number, y: number, width = 400): TextLine => ({
  text,
  x,
  y,
  width,
  height: 12,
});

describe('cleanText — khối text không toạ độ', () => {
  it('de-hyphenate chạy trước merge dòng', () => {
    // Nếu merge chạy trước, dấu `\n` biến mất và gạch nối cuối dòng còn lại
    const input = 'Cô ấy là một thiếu-\nnữ xinh đẹp nhất trong vùng này.';
    expect(cleanText(input)).toBe('Cô ấy là một thiếunữ xinh đẹp nhất trong vùng này.');
  });

  it('nối cả từ ngắt lẫn dòng ngắt trong cùng đoạn', () => {
    const input = ['Hắn rút thanh kiếm ra khỏi vỏ rồi chậm', 'rãi tiến về phía trước mà không', 'nói thêm lời nào nữa.'].join(
      '\n',
    );
    expect(cleanText(input)).toBe(
      'Hắn rút thanh kiếm ra khỏi vỏ rồi chậm rãi tiến về phía trước mà không nói thêm lời nào nữa.',
    );
  });

  it('giữ ranh giới đoạn', () => {
    const input = 'Đoạn một kết thúc ở đây.\n\nĐoạn hai bắt đầu ở đây.';
    expect(cleanText(input).split('\n')).toHaveLength(2);
  });
});

describe('cleanPages — pipeline đầy đủ', () => {
  it('bỏ header/footer, sắp lại cột, rồi nối dòng', () => {
    // 6 trang hai cột, mỗi trang có tên sách ở đầu và số trang ở cuối
    const pages: Page[] = Array.from({ length: 6 }, (_, i) => {
      const n = i + 1;
      const lines: TextLine[] = [
        line('Kiếm Vực Thần Đế', 60, 20, 200),
        line(`- ${n} -`, 280, 815, 40),
      ];
      for (let row = 0; row < 6; row += 1) {
        // Bắt đầu dưới vùng lề trên (12% × 842 ≈ 101pt) để không lẫn header
        const y = 140 + row * 20;
        lines.push(line(`trái${n}-${row} còn tiếp`, 50, y, 200));
        lines.push(line(`phải${n}-${row} còn tiếp`, 320, y, 200));
      }
      return { pageNumber: n, width: PAGE_WIDTH, height: PAGE_HEIGHT, lines };
    });

    const cleaned = cleanPages(pages);

    expect(cleaned).toHaveLength(6);

    const first = cleaned[0]?.text ?? '';
    // Header/footer đã bị loại
    expect(first).not.toContain('Kiếm Vực Thần Đế');
    expect(first).not.toContain('- 1 -');
    // Cột trái đọc hết trước cột phải
    expect(first.indexOf('trái1-5')).toBeLessThan(first.indexOf('phải1-0'));
    // Các dòng chưa hết câu đã được nối lại
    expect(first).toContain('trái1-0 còn tiếp trái1-1');
  });

  it('giữ nguyên số trang để chapter detector còn ánh xạ được', () => {
    const pages: Page[] = [7, 8, 9].map((n) => ({
      pageNumber: n,
      width: PAGE_WIDTH,
      height: PAGE_HEIGHT,
      lines: [line(`Nội dung trang ${n}.`, 50, 400)],
    }));

    expect(cleanPages(pages).map((p) => p.pageNumber)).toEqual([7, 8, 9]);
  });

  it('bỏ nội dung trang mục lục', () => {
    // Không bỏ thì TTS đọc to "Bản quyền mười một, Lời tác giả mười bốn…"
    const toc: Page = {
      pageNumber: 2,
      width: PAGE_WIDTH,
      height: PAGE_HEIGHT,
      lines: [
        line('Mục lục', 60, 62),
        line('Bản quyền11', 45, 98),
        line('Lời tác giả14', 45, 119),
        line('Mở đầu: Vầng trăng ngày ấy15', 45, 140),
        line('Chương Một: Trời mưa17', 45, 161),
        line('Chương Hai: Đá văng ảo tưởng77', 45, 182),
      ],
    };
    const body: Page = {
      pageNumber: 3,
      width: PAGE_WIDTH,
      height: PAGE_HEIGHT,
      lines: [line('Hắn rút kiếm ra khỏi vỏ.', 45, 400)],
    };

    const cleaned = cleanPages([toc, body]);

    expect(cleaned[0]?.text).toBe('');
    expect(cleaned[0]?.isTableOfContents).toBe(true);
    // Trang vẫn còn để pageNumber không lệch
    expect(cleaned[0]?.pageNumber).toBe(2);
    expect(cleaned[1]?.text).toContain('Hắn rút kiếm');
  });

  it('tắt được bằng skipTableOfContents', () => {
    const toc: Page = {
      pageNumber: 1,
      width: PAGE_WIDTH,
      height: PAGE_HEIGHT,
      lines: [
        line('Chương Một17', 45, 98),
        line('Chương Hai77', 45, 119),
        line('Chương Ba133', 45, 140),
        line('Chương Bốn203', 45, 161),
      ],
    };

    expect(cleanPages([toc], { skipTableOfContents: false })[0]?.text).toContain('Chương Một');
  });

  it('trang thân bài không bị nhận nhầm là mục lục', () => {
    const body: Page = {
      pageNumber: 1,
      width: PAGE_WIDTH,
      height: PAGE_HEIGHT,
      lines: [
        line('Hắn rút thanh kiếm ra khỏi vỏ.', 45, 100),
        line('Ánh thép lạnh lẽo phản chiếu ánh trăng.', 45, 120),
        line('Nàng ngẩng đầu nhìn bầu trời đêm.', 45, 140),
        line('Không ai trả lời câu hỏi đó.', 45, 160),
      ],
    };

    const cleaned = cleanPages([body]);
    expect(cleaned[0]?.isTableOfContents).toBeUndefined();
    expect(cleaned[0]?.text.length).toBeGreaterThan(0);
  });

  it('trang không có dòng nào cho ra text rỗng', () => {
    const pages: Page[] = [{ pageNumber: 1, width: PAGE_WIDTH, height: PAGE_HEIGHT, lines: [] }];
    expect(cleanPages(pages)[0]?.text).toBe('');
  });

  it('không sửa dữ liệu đầu vào', () => {
    const pages: Page[] = Array.from({ length: 6 }, (_, i) => ({
      pageNumber: i + 1,
      width: PAGE_WIDTH,
      height: PAGE_HEIGHT,
      lines: [line('Header sách', 60, 20, 200), line('Thân bài chưa hết', 50, 400)],
    }));
    const before = pages.map((p) => p.lines.length);

    cleanPages(pages);

    expect(pages.map((p) => p.lines.length)).toEqual(before);
  });
});

/** Trang thân bài kiểu PDF in từ web: 5 dòng đầy, dòng cách 18pt */
const webPage = (pageNumber: number, texts: string[]): Page => ({
  pageNumber,
  width: PAGE_WIDTH,
  height: PAGE_HEIGHT,
  lines: texts.map((text, i) => ({
    text,
    x: 57,
    y: 150 + i * 18,
    width: text.length * 5,
    height: 11.5,
    fontSize: 11.5,
  })),
});

const FULL = 'Một dòng thân bài dài kín bề ngang trang giấy, chưa hết câu nên còn chảy tiếp sang';

describe('ranh giới khối theo bố cục', () => {
  it('tiêu đề không chấm câu tách khỏi thân bài; tiêu đề hai dòng liền làm một', () => {
    const heading = (text: string, y: number, fontSize: number): TextLine => ({
      ...line(text, 57, y, text.length * 7),
      height: fontSize,
      fontSize,
    });
    const page: Page = {
      ...webPage(10, []),
      lines: [
        heading('Act II: Vì Một Ngày Mai Không Rơi Lệ (For a Tomorrow Without', 135, 16),
        heading('Tears) — phiên bản 1.0', 160, 16),
        heading('Bối cảnh trước Act', 197, 12.5),
        ...webPage(10, [FULL, FULL, 'Hết đoạn.']).lines.map((l, i) => ({ ...l, y: 227 + i * 18 })),
      ],
    };

    const [cleaned] = cleanPages([page]);
    expect(cleaned?.text.split('\n')).toEqual([
      'Act II: Vì Một Ngày Mai Không Rơi Lệ (For a Tomorrow Without Tears) — phiên bản 1.0',
      'Bối cảnh trước Act',
      `${FULL} ${FULL} Hết đoạn.`,
    ]);
  });

  it('dòng xuống hàng giữa câu bắt đầu bằng ngoặc kép vẫn nối vào câu', () => {
    const [cleaned] = cleanPages([webPage(4, [FULL, FULL, '“thượng lộ bình an”. Navia tiết lộ.'])]);
    expect(cleaned?.text).toBe(`${FULL} ${FULL} “thượng lộ bình an”. Navia tiết lộ.`);
  });

  it('dòng trước còn thừa chỗ thì ngoặc kép là lời thoại mới', () => {
    const [cleaned] = cleanPages([webPage(4, [FULL, 'Cô ấy nói', '“Sao, ghen à?”', FULL, 'Hết.'])]);
    expect(cleaned?.text.split('\n')).toContain('“Sao, ghen à?”');
  });
});

describe('chỗ cắt giữa trang', () => {
  it('chia trang thành phần theo dòng gốc, textInRange lấy đúng phần của chương', () => {
    const page = webPage(10, ['Đuôi chương trước.', 'Chương Hai', 'Đầu chương sau.']);
    const [cleaned] = cleanPages([page], { cuts: new Map([[10, [1]]]) });

    expect(cleaned?.parts?.map((p) => p.lineStart)).toEqual([0, 1]);
    expect(textInRange(cleaned!, { pageStart: 5, pageEnd: 10, lineEnd: 1 })).toBe('Đuôi chương trước.');
    expect(textInRange(cleaned!, { pageStart: 10, pageEnd: 12, lineStart: 1 })).not.toContain('Đuôi');
  });
});

describe('câu vắt qua hai trang', () => {
  const full = (n: number): string[] => Array.from({ length: n }, () => FULL);

  it('đánh dấu trang mở đầu bằng phần tiếp', () => {
    const pages = [webPage(1, full(6)), webPage(2, ['hạn đăng ký sắp đóng.', ...full(5)])];
    expect(cleanPages(pages)[1]?.continuesPrevious).toBe(true);
  });

  it('không đánh dấu khi câu trước đã hết, hoặc trang mới mở bằng tiêu đề/gạch đầu dòng', () => {
    const ended = [webPage(1, [...full(5), `${FULL}.`]), webPage(2, full(6))];
    expect(cleanPages(ended)[1]?.continuesPrevious).toBeUndefined();

    const bullet = [webPage(1, full(6)), webPage(2, ['- Mục mới', ...full(5)])];
    expect(cleanPages(bullet)[1]?.continuesPrevious).toBeUndefined();

    const next = webPage(2, ['Act III', ...full(5)]);
    next.lines[0] = { ...next.lines[0]!, fontSize: 16, height: 16 };
    expect(cleanPages([webPage(1, full(6)), next])[1]?.continuesPrevious).toBeUndefined();
  });
});
