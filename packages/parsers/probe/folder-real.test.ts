/**
 * KHẢO SÁT — không phải test sản phẩm. Xem probe/README.md.
 *
 * Chạy pipeline sản phẩm (parser → cleaner → detector → segmenter) trên mọi
 * PDF/DOCX trong một thư mục ngoài repo, in báo cáo theo đúng mẫu của /detect:
 *
 *   PROBE_DIR="D:/Lightnovel/xxx/pdf" npx vitest run -c packages/parsers/probe/vitest.config.ts folder-real
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createNodeParserRegistry } from '../src/parser/node-parsers.js';
import { detectChapters, scoreCandidates } from '../src/chapter-detector/detector.js';
import { cleanPages, textInRange } from '../src/cleaner/cleaner.js';
import { detectColumnLayout } from '../src/cleaner/columns.js';
import { findRepeatedKeys, stripHeadersFooters } from '../src/cleaner/header-footer.js';
import { buildChapterSegments } from '../src/segmenter/chapter-segments.js';

const DIR = process.env['PROBE_DIR'] ?? '';
const files = DIR !== '' && existsSync(DIR)
  ? readdirSync(DIR).filter((f) => /\.(pdf|docx)$/i.test(f)).sort()
  : [];
const describeIf = files.length > 0 ? describe : describe.skip;
const registry = createNodeParserRegistry();
const MIN_SCORE = 1.4;

const fmt = (n: number): string => n.toFixed(2).padStart(5);

describeIf(`thư mục ${DIR}`, () => {
  for (const file of files) {
    it(file, async () => {
      const path = join(DIR, file);
      const doc = await registry.require(path).parse(path);
      const src = { pages: doc.pages, outline: doc.outline, totalPages: doc.totalPages };
      const chapters = detectChapters(src);
      const candidates = scoreCandidates(src);
      // Giống `apps/main/src/services/import-session.ts`: detect trước, làm sạch theo chỗ cắt
      const cuts = new Map<number, number[]>();
      for (const c of chapters) {
        if (c.lineStart !== undefined) cuts.set(c.pageStart, [...(cuts.get(c.pageStart) ?? []), c.lineStart]);
      }
      const cleaned = cleanPages(doc.pages, { cuts });
      const rangeOf = (i: number) => {
        const c = chapters[i]!;
        const next = chapters[i + 1];
        return { ...c, lineEnd: next?.pageStart === c.pageEnd ? next.lineStart : undefined };
      };

      const out: string[] = [];
      const log = (s = ''): void => {
        out.push(s);
      };
      log(`\n${'='.repeat(90)}\n${file} — ${doc.totalPages} trang, outline ${doc.outline.length} mục`);
      for (const o of doc.outline.slice(0, 40)) log(`   outline: tr.${o.pageNumber ?? '?'} ${o.title}`);

      // --- 1. Chương ---
      log(`\nChương (${chapters.length}):`);
      for (const c of chapters) {
        const segs = buildChapterSegments({ cleaned, pages: doc.pages, ...rangeOf(c.index), format: 'pdf' });
        const from = c.lineStart === undefined ? '' : `@L${c.lineStart}`;
        log(`  ${String(c.index).padStart(3)} │ tr.${String(c.pageStart).padStart(4)}${from.padEnd(4)}–${String(c.pageEnd).padStart(4)} │ ${fmt(c.confidence)} │ seg ${String(segs.length).padStart(4)} │ ${c.title.slice(0, 70)}`);
      }

      log(`\nTop ứng viên (outl font ptrn vtri thưa = TỔNG):`);
      for (const c of candidates.slice(0, 25)) {
        const s = c.scores;
        log(`  tr.${String(c.pageNumber).padStart(4)} ${fmt(s.outline)} ${fmt(s.fontSize)} ${fmt(s.pattern)} ${fmt(s.position)} ${fmt(s.sparsePage)} = ${fmt(c.total)} ${c.total >= MIN_SCORE ? '✔' : '✘'} │ ${c.text.slice(0, 50)}`);
      }
      const nearMiss = candidates.filter((c) => c.total < MIN_SCORE && c.total >= 0.9).slice(0, 10);
      log(`\nBị loại sát ngưỡng (0.9 ≤ tổng < ${MIN_SCORE}):`);
      for (const c of nearMiss) log(`  tr.${c.pageNumber} ${fmt(c.total)} │ ${c.text.slice(0, 60)}`);

      // --- 2. 3 dòng đầu mỗi chương ---
      log(`\n3 dòng đầu mỗi chương:`);
      for (const c of chapters) {
        const text = cleaned
          .filter((p) => p.pageNumber >= c.pageStart && p.pageNumber <= c.pageEnd)
          .map((p) => textInRange(p, rangeOf(c.index)))
          .join('\n')
          .split('\n')
          .filter((l) => l.trim() !== '')
          .slice(0, 3);
        log(`  [${c.index}] ${c.title.slice(0, 50)}`);
        for (const l of text) log(`      ▸ ${l.slice(0, 110)}`);
      }

      // --- 3. Làm sạch ---
      const keys = findRepeatedKeys(doc.pages);
      const stripped = stripHeadersFooters(doc.pages);
      const removed = new Map<string, number>();
      doc.pages.forEach((p, i) => {
        const kept = new Set(stripped[i]?.lines);
        for (const l of p.lines) if (!kept.has(l)) removed.set(l.text, (removed.get(l.text) ?? 0) + 1);
      });
      log(`\nHeader/footer: ${keys.size} khoá, ${[...removed.values()].reduce((a, b) => a + b, 0)} dòng bị loại`);
      for (const [t, n] of [...removed].sort((a, b) => b[1] - a[1]).slice(0, 8)) log(`  ×${n} "${t.slice(0, 60)}"`);

      const rawText = stripped.map((p) => p.lines.map((l) => l.text.trim()).join('\n')).join('\n');
      const hyph = (rawText.match(/[\p{L}][-‐][ \t]*\n[ \t]*\p{Ll}/gu) ?? []).length;
      const rawLines = stripped.reduce((a, p) => a + p.lines.length, 0);
      const blocks = cleaned.reduce((a, p) => a + p.text.split('\n').filter((l) => l !== '').length, 0);
      const twoCol = doc.pages.filter((p) => detectColumnLayout(p).kind === 'two-column').map((p) => p.pageNumber);
      log(`De-hyphenate: ${hyph} chỗ │ merge: ${rawLines} dòng → ${blocks} khối │ cột đôi: ${twoCol.length} trang ${twoCol.slice(0, 10).join(',')}`);

      console.log(out.join('\n'));
      expect(chapters.length).toBeGreaterThan(0);
    }, 600_000);
  }
});
