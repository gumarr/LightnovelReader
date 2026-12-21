/**
 * Đọc `/ActualText` của marked content trong content stream PDF.
 *
 * Vì sao cần: PDF in từ Chrome/Edge (Skia) vẽ chữ Việt có **hai dấu chồng**
 * (`ề`, `ấ`, `ồ`…) bằng glyph "dấu chồng" riêng mà ToUnicode ánh xạ ra
 * `U+0000`. Chữ thật chỉ nằm trong `/Span <</ActualText …>> BDC`. pdfjs bỏ
 * qua ActualText khi trích text, nên `"Đền"` ra `"Đe\0n"` — TTS đọc thành
 * "Đe n". Đo trên bộ PDF tóm tắt Genshin: hầu như dòng nào cũng dính.
 *
 * Cách làm: tự đọc content stream của trang (pdfjs không công khai byte thô),
 * liệt kê **mọi** toán tử BDC theo thứ tự, kèm ActualText nếu có. pdfjs phát
 * đúng một `beginMarkedContentProps` cho mỗi BDC, nên BDC thứ k ↔ marker thứ
 * k. Bên gọi bắt buộc so số lượng hai bên trước khi dùng — lệch (Form
 * XObject có BDC riêng, stream nén kiểu lạ…) thì bỏ ActualText cả trang.
 */

export type Inflate = (data: Uint8Array) => Uint8Array;

/** Trình đọc object PDF tối thiểu: chỉ đủ lấy content stream của trang */
export type PdfObjectReader = {
  /** Danh sách BDC theo thứ tự; `undefined` = không đọc được trang này */
  markedContentOf(ref: { num: number; gen: number }): (string | null)[] | undefined;
};

/**
 * Giải mã từng byte thành đúng một ký tự để vị trí trong chuỗi trùng vị trí
 * byte. `latin1` của TextDecoder thực chất là windows-1252 nhưng vẫn 1 byte
 * → 1 code unit, đủ cho việc dò từ khoá ASCII.
 */
const bytesToSearchable = (bytes: Uint8Array): string => new TextDecoder('latin1').decode(bytes);

/** Ghép `obj` cuối cùng cho mỗi số hiệu — bản cập nhật tăng dần nằm sau */
const indexObjects = (src: string): Map<string, number> => {
  const index = new Map<string, number>();
  const re = /(?:^|[\s>\]])(\d+)\s+(\d+)\s+obj\b/g;
  for (let m = re.exec(src); m !== null; m = re.exec(src)) {
    index.set(`${m[1]} ${m[2]}`, m.index + m[0].length);
  }
  return index;
};

/** Dữ liệu stream của object bắt đầu ở `start` (ngay sau `obj`) */
const streamOf = (
  src: string,
  bytes: Uint8Array,
  start: number,
  inflate: Inflate,
): Uint8Array | undefined => {
  const end = src.indexOf('endobj', start);
  const head = src.indexOf('stream', start);
  if (head < 0 || (end >= 0 && head > end)) return undefined;

  const dict = src.slice(start, head);
  // Chỉ hỗ trợ không nén hoặc Flate — hai dạng chiếm gần hết PDF thật
  const filter = /\/Filter\s*\[?\s*\/(\w+)/.exec(dict)?.[1];
  if (filter !== undefined && filter !== 'FlateDecode') return undefined;
  if (/\/Filter\s*\[\s*\/\w+\s*\/\w+/.test(dict)) return undefined;

  let dataStart = head + 'stream'.length;
  if (src[dataStart] === '\r') dataStart += 1;
  if (src[dataStart] === '\n') dataStart += 1;

  // /Length gián tiếp (`12 0 R`) phổ biến → dò `endstream` thay vì tin /Length
  const dataEnd = src.indexOf('endstream', dataStart);
  if (dataEnd < 0) return undefined;

  const raw = bytes.subarray(dataStart, dataEnd);
  return filter === 'FlateDecode' ? inflate(raw) : raw;
};

/** Giải mã chuỗi PDF (hex hoặc literal) ra text */
export const decodePdfString = (token: string): string => {
  let bytes: number[];
  if (token.startsWith('<')) {
    const hex = token.slice(1, -1).replace(/\s+/g, '');
    const padded = hex.length % 2 === 1 ? `${hex}0` : hex;
    bytes = [];
    for (let i = 0; i < padded.length; i += 2) bytes.push(parseInt(padded.slice(i, i + 2), 16));
  } else {
    bytes = literalBytes(token.slice(1, -1));
  }

  // UTF-16BE có BOM; còn lại coi như PDFDocEncoding (≈ latin1 với chữ ASCII)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode(((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0));
    }
    return out;
  }
  return String.fromCharCode(...bytes);
};

const ESCAPES: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12 };

const literalBytes = (body: string): number[] => {
  const out: number[] = [];
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i] ?? '';
    if (ch !== '\\') {
      out.push(ch.charCodeAt(0) & 0xff);
      continue;
    }
    i += 1;
    const next = body[i] ?? '';
    const octal = /^[0-7]{1,3}/.exec(body.slice(i, i + 3))?.[0];
    if (octal !== undefined) {
      out.push(parseInt(octal, 8) & 0xff);
      i += octal.length - 1;
    } else if (next === '\r' || next === '\n') {
      // Xuống dòng sau `\` là nối dòng, không phải ký tự
      if (next === '\r' && body[i + 1] === '\n') i += 1;
    } else {
      out.push(ESCAPES[next] ?? next.charCodeAt(0) & 0xff);
    }
  }
  return out;
};

/**
 * Liệt kê BDC trong một content stream, theo thứ tự xuất hiện.
 * Phần tử là ActualText đã giải mã, hoặc `null` khi BDC không có ActualText.
 */
export const listMarkedContent = (content: string): (string | null)[] => {
  const result: (string | null)[] = [];
  // Dict thuộc tính có thể chứa chuỗi hex `<…>` lẫn literal `(…)`
  const re = /\/[^\s/<>[\]()]+\s*(<<(?:\((?:\\.|[^\\)])*\)|<[^<>]*>|[^<>(])*>>|\/[^\s/<>[\]()]+)\s*BDC\b/g;
  for (let m = re.exec(content); m !== null; m = re.exec(content)) {
    const props = m[1] ?? '';
    const actual = /\/ActualText\s*(<[^<>]*>|\((?:\\.|[^\\)])*\))/.exec(props)?.[1];
    result.push(actual === undefined ? null : decodePdfString(actual));
  }
  return result;
};

/** Dựng trình đọc từ byte thô của cả file */
export const createObjectReader = (bytes: Uint8Array, inflate: Inflate): PdfObjectReader => {
  const src = bytesToSearchable(bytes);
  const objects = indexObjects(src);

  const bodyOf = (key: string): string | undefined => {
    const start = objects.get(key);
    if (start === undefined) return undefined;
    const end = src.indexOf('endobj', start);
    return src.slice(start, end < 0 ? undefined : end);
  };

  return {
    markedContentOf(ref) {
      const page = bodyOf(`${ref.num} ${ref.gen}`);
      if (page === undefined) return undefined;

      const contents = /\/Contents\s*(\[[^\]]*\]|\d+\s+\d+\s+R)/.exec(page)?.[1];
      if (contents === undefined) return [];

      const refs = [...contents.matchAll(/(\d+)\s+(\d+)\s+R/g)].map((m) => `${m[1]} ${m[2]}`);
      const decoder = new TextDecoder('latin1');
      let content = '';
      for (const key of refs) {
        const start = objects.get(key);
        if (start === undefined) return undefined;
        const data = streamOf(src, bytes, start, inflate);
        if (data === undefined) return undefined;
        // Các stream của một trang nối lại thành một — ranh giới là khoảng trắng
        content += `${decoder.decode(data)}\n`;
      }

      return listMarkedContent(content);
    },
  };
};
