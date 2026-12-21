import { describe, expect, it } from 'vitest';
import { isTableOfContents, looksLikeTocEntry, tableOfContentsPages } from './toc.js';
import type { Page, TextLine } from '../../cleaner/types.js';

const line = (text: string, y: number): TextLine => ({
  text,
  x: 45,
  y,
  width: 342,
  height: 12,
});

const page = (texts: string[]): Page => ({
  pageNumber: 2,
  width: 432,
  height: 648,
  lines: texts.map((t, i) => line(t, 98 + i * 21)),
});

describe('looksLikeTocEntry', () => {
  it('nhận dòng mục lục có số dính liền (dạng gặp trong file mẫu)', () => {
    expect(looksLikeTocEntry('Chương Hai: Đá văng ảo tưởng77')).toBe(true);
    expect(looksLikeTocEntry('Bản quyền11')).toBe(true);
    expect(looksLikeTocEntry('Lời tác giả14')).toBe(true);
  });

  it('nhận dòng mục lục có dấu dẫn', () => {
    expect(looksLikeTocEntry('Chương Một . . . . . . 17')).toBe(true);
    expect(looksLikeTocEntry('Prologue    4')).toBe(true);
  });

  it('dòng chỉ toàn số không phải mục lục', () => {
    // Đây là số trang ở footer
    expect(looksLikeTocEntry('12')).toBe(false);
    expect(looksLikeTocEntry('  247  ')).toBe(false);
  });

  it('dòng không kết thúc bằng số thì không phải', () => {
    expect(looksLikeTocEntry('Chương Một: Trời mưa')).toBe(false);
    expect(looksLikeTocEntry('Hắn rút kiếm ra khỏi vỏ.')).toBe(false);
  });

  it('chuỗi rỗng trả false', () => {
    expect(looksLikeTocEntry('')).toBe(false);
    expect(looksLikeTocEntry('   ')).toBe(false);
  });
});

describe('isTableOfContents', () => {
  it('nhận trang mục lục thật của file mẫu VI', () => {
    const toc = page([
      'Mục lục',
      'Bản quyền11',
      'Lời tác giả14',
      'Mở đầu: Vầng trăng ngày ấy15',
      'Chương Một: Trời mưa, có khả năng xuất hiện ước mơ17',
      'Chương Hai: Đá văng ảo tưởng77',
      'Chương Ba: Đêm xanh nơi bầu trời xa xôi mà một ngày nào đó ta sẽ',
      'nhớ133',
      'Chương Bốn: Ngọn gió ngày mai203',
      'Kết: Vầng trăng hôm nay241',
      'Lời bạt243',
      'Truyện ngắn: Nhà vua và sinh nhật245',
    ]);
    expect(isTableOfContents(toc)).toBe(true);
  });

  it('trang thân bài bình thường không phải mục lục', () => {
    const body = page([
      'Hắn rút thanh kiếm ra khỏi vỏ.',
      'Ánh thép lạnh lẽo phản chiếu ánh trăng.',
      'Nàng ngẩng đầu nhìn bầu trời đêm.',
      'Không ai trả lời câu hỏi đó.',
      'Tiếng bước chân vọng lại từ xa.',
    ]);
    expect(isTableOfContents(body)).toBe(false);
  });

  it('trang có vài con số rải rác không bị nhận nhầm', () => {
    const body = page([
      'Năm đó tôi mười bảy.',
      'Chuyến tàu khởi hành lúc 7',
      'Hắn quay đi không nói gì.',
      'Ngọn nến cuối cùng vụt tắt.',
      'Trời bắt đầu đổ mưa rất to.',
      'Cơn gió lạnh thổi qua khe cửa.',
    ]);
    expect(isTableOfContents(body)).toBe(false);
  });

  it('trang quá ít dòng không suy luận', () => {
    expect(isTableOfContents(page(['Chương Một17', 'Chương Hai77']))).toBe(false);
  });

  it('trang rỗng trả false', () => {
    expect(isTableOfContents(page([]))).toBe(false);
  });

  it('ngưỡng tuỳ chỉnh được', () => {
    const mixed = page(['Chương Một17', 'Chương Hai77', 'Văn xuôi thường.', 'Văn xuôi nữa.']);
    expect(isTableOfContents(mixed, { minEntryRatio: 0.5 })).toBe(true);
    expect(isTableOfContents(mixed, { minEntryRatio: 0.9 })).toBe(false);
  });
});

describe('mục lục không có số trang (PDF in từ trang web)', () => {
  // Dạng gặp thật: trang 2 bộ PDF tóm tắt Genshin, in bằng Chrome "Lưu thành PDF"
  it('nhận trang mở đầu bằng tiêu đề "Mục lục" dù không dòng nào có số trang', () => {
    expect(
      isTableOfContents(
        page([
          'Mục lục',
          'Mở Đầu — Người Lạ Bắt Lấy Gió (Prologue: The Outlander Who Caught the Wind)',
          'Act I: Người Lạ Bắt Lấy Gió (The Outlander Who Caught the Wind) — phiên bản 1.0',
          'Act II: Vì Một Ngày Mai Không Rơi Lệ (For a Tomorrow Without Tears) — phiên bản 1.0',
          '2 / 26',
        ]),
      ),
    ).toBe(true);
  });

  it('bỏ qua dòng chỉ có số đứng trước tiêu đề', () => {
    expect(isTableOfContents(page(['2', 'Contents', 'Prologue', 'Chapter 1']))).toBe(true);
    expect(isTableOfContents(page(['Table of Contents:', 'Prologue']))).toBe(true);
  });

  it('câu văn nhắc tới "mục lục" không làm trang thành mục lục', () => {
    expect(
      isTableOfContents(
        page([
          'Hắn lật tới trang mục lục rồi dừng lại.',
          'Mục lục',
          'Không có gì ở đó.',
          'Cô ấy cười.',
        ]),
      ),
    ).toBe(false);
  });
});

describe('mục lục và thân bài chung trang', () => {
  it('có văn xuôi sau mục lục ngắn thì không bỏ cả trang', () => {
    const mixed = page([
      'Mục lục',
      'Chương Một: Ra đi',
      'Chương Hai: Trở về',
      'Chương Một: Ra đi',
      'Hắn rút thanh kiếm ra khỏi vỏ.',
      'Không ai trả lời câu hỏi đó.',
    ]);
    expect(isTableOfContents(mixed)).toBe(false);
  });
});

describe('tableOfContentsPages — mục lục nhiều trang', () => {
  const sized = (pageNumber: number, rows: [string, number, number][]): Page => ({
    ...page([]),
    pageNumber,
    lines: rows.map(([text, x, fontSize], i) => ({ ...line(text, 69 + i * 16), x, fontSize })),
  });
  // Trang 2–4 file gộp Genshin 445 trang
  const first = sized(2, [
    ['Mục lục', 57, 16],
    ['Chương IV — Masquerade of the Guilty (Vũ Hội Của Kẻ Có Tội)', 70, 10.5],
    ['Act II: Như Mưa Phùn Rơi Chẳng Vì Đâu — phiên bản 4.0', 82, 10.5],
    ['2 / 445', 284, 9],
  ]);
  const second = sized(3, [
    ['Act IV: Thảm Họa Cận Kề (Cataclysm’s Quickening) — phiên bản 4.1', 82, 10.5],
    ['Chương V — Khúc Ca Hồi Sinh Rực Cháy', 70, 10.5],
    ['3 / 445', 284, 9],
  ]);
  const third = sized(4, [['Act V: Giờ Khắc Diệt Vong — phiên bản 7.2', 82, 10.5]]);

  it('nhận cả chuỗi trang nối tiếp không có tiêu đề', () => {
    expect([...tableOfContentsPages([first, second, third])]).toEqual([2, 3, 4]);
  });

  it('dừng ở trang có tiêu đề chữ to hoặc có văn xuôi', () => {
    const heading = sized(3, [['Act I: Mở', 82, 16]]);
    const prose = sized(3, [
      ['Hắn rút thanh kiếm ra khỏi vỏ.', 82, 10.5],
      ['Không ai trả lời câu hỏi đó', 82, 10.5],
    ]);
    expect([...tableOfContentsPages([first, heading, third])]).toEqual([2]);
    expect([...tableOfContentsPages([first, prose, third])]).toEqual([2]);
  });
});
