import type {
  AppSettings,
  AppSettingsPatch,
  Book,
  BookFormat,
  BookLang,
  BookmarkEntry,
  Chapter,
  InstalledVoice,
  Job,
  PronunciationOverride,
  ReadingStats,
  Segment,
  SidecarStatus,
  ThemeMode,
  TimingSource,
  UpdateStatus,
  VoiceDownloadProgress,
  TtsEngine,
  VoiceQuality,
  WordTiming,
} from './types.js';
import type { ChapterDraft } from './chapter-draft.js';
import type { Result } from './result.js';

/**
 * Hợp đồng IPC giữa renderer và main.
 *
 * `IpcContract` map tên channel → { in, out }. Preload và main đều suy kiểu từ
 * đây nên thêm/sửa channel mà quên một phía sẽ lỗi typecheck ngay.
 * Mọi handler trả `Result<T>`, không throw qua IPC.
 */

export type WindowState = {
  isMaximized: boolean;
  isFullScreen: boolean;
};

export type AppInfo = {
  version: string;
  electronVersion: string;
  chromeVersion: string;
  nodeVersion: string;
  platform: string;
  /** Thư mục userData, hiển thị trong Settings */
  userDataPath: string;
};

/**
 * Kết quả phân tích một file sách, đủ để dựng màn "Xác nhận cấu trúc chương".
 *
 * Cố ý **không** kèm text đầy đủ của sách: file 270 trang cho ra vài MB text,
 * gửi hết qua IPC để rồi chỉ hiện 2 dòng preview mỗi chương là lãng phí.
 * Text đầy đủ nằm lại ở main cho tới khi user xác nhận.
 */
export type ImportPreview = {
  /** ID tạm của phiên import, dùng để main tìm lại tài liệu đã parse */
  importId: string;
  filePath: string;
  /** Tên file không kèm đuôi — gợi ý tên sách, user sửa được */
  suggestedTitle: string;
  format: BookFormat;
  /** Số trang thật (PDF) hoặc số đoạn văn (DOCX) */
  totalPages: number;
  /**
   * `false` với DOCX. UI phải dựa cờ này để hiện "đoạn X–Y" thay vì "trang X–Y".
   */
  hasRealPages: boolean;
  /** Có đọc được outline/bookmark không — quyết định mức tin cậy hiển thị */
  hasOutline: boolean;
  chapters: ChapterDraft[];
};

/** Vài dòng đầu của một chương, tải riêng để không phải gửi cả sách */
export type ChapterPreview = {
  chapterId: string;
  /** Rỗng khi vùng trang không có text (trang toàn ảnh) */
  text: string;
};

export type ChapterPreviewRequest = {
  importId: string;
  chapterId: string;
  pageStart: number;
  pageEnd: number;
  /** Xem `ChapterDraft.lineStart` / `lineEnd` */
  lineStart?: number | undefined;
  lineEnd?: number | undefined;
  /** Số ký tự tối đa trả về */
  maxChars?: number;
};

/**
 * Yêu cầu lưu sách sau khi user xác nhận cấu trúc chương.
 *
 * Chỉ gửi `importId` + danh sách chương: text đầy đủ vẫn nằm ở main từ lúc
 * parse (xem `ImportPreview`), không cần gửi ngược lên rồi gửi xuống lại.
 */
export type SaveBookRequest = {
  importId: string;
  title: string;
  lang: BookLang;
  /** Chương user giữ lại, đã bỏ những chương bị loại trừ */
  chapters: ChapterDraft[];
};

export type SaveBookResponse = {
  bookId: string;
  chapterCount: number;
  segmentCount: number;
  /** Sách đã có sẵn trong thư viện — UI nên mở sách cũ thay vì báo thành công */
  duplicate: boolean;
};

/** Một mục trong Library grid */
export type LibraryEntry = {
  book: Book;
  chapterCount: number;
  segmentCount: number;
};

/** Sách đã mở, kèm danh sách chương để dựng mục lục bên trái */
export type BookDetail = {
  book: Book;
  chapters: Chapter[];
  /**
   * Chương chứa `book.lastSegmentId`. `undefined` khi chưa đọc lần nào hoặc
   * segment đó đã biến mất (sách được nhập lại).
   */
  resumeChapterId?: string;
};

export type ReadingProgress = {
  bookId: string;
  segmentId: string;
};

export type AddBookmarkRequest = {
  bookId: string;
  segmentId: string;
  /** Bỏ trống = dấu trang trơn. Chuỗi toàn khoảng trắng cũng quy về bỏ trống */
  note?: string;
};

export type UpdateBookmarkNoteRequest = {
  id: string;
  /** Chuỗi rỗng = xoá ghi chú, giữ lại dấu trang */
  note: string;
};

/**
 * Nội dung thô của sách để viewer dựng lại trang.
 *
 * PDF trả bytes vì pdfjs chạy **ở renderer** — renderer có `DOMMatrix`/`Path2D`
 * thật của Chromium nên không dính hai lỗi đóng gói ở mục 4.19 của PROGRESS.
 * Renderer vẫn không chạm `fs`: đường dẫn do main tra từ DB, renderer chỉ đưa
 * `bookId`.
 */
export type BookFileBytes = {
  bookId: string;
  format: BookFormat;
  /** Nội dung file. Đi qua IPC dưới dạng `ArrayBuffer` (structured clone) */
  bytes: ArrayBuffer;
};

/**
 * HTML của sách DOCX, đã sanitize ở main.
 *
 * DOCX không lưu HTML trong DB — main convert lại bằng mammoth từ bản copy
 * trong `libraryDir` mỗi lần mở sách, rồi cache trong bộ nhớ. Đổi lại là
 * không phải migrate schema và file `.db` không phình theo nội dung sách.
 */
export type BookHtml = {
  bookId: string;
  /** HTML đã lọc, chỉ còn thẻ văn bản. Xem `sanitizeDocxHtml` ở main */
  html: string;
  /**
   * Số khối `<p>`/`<h1..6>` trong `html`, theo đúng thứ tự mammoth sinh ra.
   * `SegmentAnchor.nodePath = "p:<index>"` trỏ vào chỉ số này.
   */
  blockCount: number;
};

/**
 * Audio + mốc thời gian của **một** segment — thứ player cần để phát một câu.
 *
 * **Vì sao gộp bytes và timing vào một lượt.** Hai thứ này luôn dùng cùng nhau
 * và luôn ứng với cùng một lần generate. Tách làm hai kênh thì có cửa sổ mà
 * `.ogg` là bản mới còn `.json` là bản cũ (hàng đợi vừa generate lại segment
 * giữa hai lượt gọi) — highlight lệch hẳn một câu mà không có gì báo.
 *
 * **Vì sao trả bytes chứ không phải path.** Cùng lý do với `BookFileBytes`:
 * renderer không chạm `fs`, và đưa path ra renderer là mở đường cho nó đọc file
 * tuỳ ý. Segment ~10s ở 24 kbps chỉ khoảng 30 KB nên structured clone không
 * đáng kể — khác hẳn `getBookFile` phải chuyển cả file PDF.
 */
export type SegmentAudio = {
  segmentId: string;
  /** Nội dung `.ogg`. Renderer bọc thành Blob URL cho `<audio>` */
  bytes: ArrayBuffer;
  /** Thời lượng thật do sidecar đo từ số mẫu, không phải ước lượng theo ký tự */
  durationMs: number;
  /**
   * Mốc từng từ. **Không bao giờ rỗng** khi segment có audio và có chữ: thiếu
   * file timing thì main tự ước lượng bằng `estimateWordTimings` trước khi trả
   * về, nên renderer không phải xử lý nhánh "có tiếng mà không có mốc".
   */
  timings: WordTiming[];
  /**
   * `phoneme` là mốc thật từ Piper; `estimate` là chia theo độ dài từ.
   *
   * UI dùng để nói cho user biết vì sao highlight chưa khớp hẳn, và Phase 4 dùng
   * để biết segment nào đáng chạy CTC aligner lại.
   */
  timingSource: TimingSource;
};

/**
 * Một voice trong catalog như UI cần thấy: thông tin để chọn + cờ đã cài chưa.
 *
 * Không dùng thẳng `VoiceCatalogEntry` vì UI không cần `files[]` (đường dẫn HF
 * và sha256 là chuyện nội bộ của sidecar), nhưng lại cần `installed` và
 * `totalBytes` — hai thứ chỉ biết được sau khi soi đĩa.
 */
export type VoiceCatalogItem = {
  id: string;
  lang: BookLang;
  name: string;
  quality: VoiceQuality;
  sampleRate: number;
  license: string;
  engine: TtsEngine;
  /**
   * Tổng dung lượng phải tải, hiện cho user trước khi bấm.
   *
   * Với giọng VieNeu đây là dung lượng **bộ model dùng chung** (244 MB) chứ
   * không phải của riêng giọng đó: tải một lần là 14 giọng cùng dùng được.
   */
  totalBytes: number;
  installed: boolean;
  /**
   * Giọng **nhân bản** từ một mẫu thu, không phải giọng dựng sẵn của model.
   *
   * UI cần biết để nói thẳng mức độ giống: giọng loại này đi được khoảng hai
   * phần ba quãng đường tới giọng thật (đo bằng cosine trên chính speaker
   * encoder), nên hứa "y hệt" là hứa sai. Xem `sidecar/probe/speaker_probe.py`.
   */
  cloned: boolean;
  /** Giọng khuyên dùng — UI gắn nhãn "Đề xuất". Thứ tự thì theo catalog. */
  recommended: boolean;
};

/**
 * Kết quả nghe thử một giọng. Bytes đi thẳng qua IPC như `SegmentAudio`.
 *
 * **Không có file nào trên đĩa** — đó là khác biệt cốt lõi so với generate:
 * nghe thử mà ghi ra `audioDir` thì Storage Manager đếm nó thành dung lượng
 * sách, và user không có cách nào xoá vì nó không thuộc chương nào cả.
 */
export type VoicePreview = {
  voiceId: string;
  /** Nội dung `.ogg`. Renderer bọc thành Blob URL rồi **phải** thu hồi khi xong */
  bytes: ArrayBuffer;
  durationMs: number;
  /** Câu đã đọc — hiện dưới nút để user biết mình đang nghe cái gì */
  text: string;
};

/**
 * Yêu cầu lưu một phiên âm do user sửa (P5.2, tầng 3 — plan.md mục 8.1).
 *
 * `bookId` bỏ trống = áp cho **mọi sách**. Mặc định của UI là theo sách: cách
 * đọc một cái tên thường chỉ đúng trong bộ truyện đó (`Kaguya` ở truyện này là
 * tên người, ở truyện khác là địa danh).
 */
export type SavePronunciationRequest = {
  bookId?: string;
  /** Từ cần sửa, sẽ được hạ về chữ thường ở biên */
  term: string;
  /** Cách đọc thay thế, gạch nối giữa các âm tiết: `Tô-ki-ô` */
  replacement: string;
};

/**
 * Trạng thái hàng đợi generate như UI cần thấy.
 *
 * Chỉ có con số tổng chứ không kèm danh sách job: "generate cả sách" là ~4800
 * job, đẩy cả mảng qua IPC mỗi lần một segment xong là hàng nghìn lần gửi vô
 * ích. Danh sách lấy riêng qua `queue:listPending` khi user mở bảng hàng đợi.
 */
export type QueueStatusInfo = {
  state: 'idle' | 'running' | 'paused';
  queued: number;
  running: number;
  done: number;
  error: number;
  cancelled: number;
  /** Segment đang tổng hợp — UI hiện tên chương đang chạy */
  currentSegmentId?: string;
};

export type EnqueueSegmentsRequest = {
  segmentIds: string[];
  /** Số càng lớn càng ưu tiên. Segment sắp phát dùng `JOB_PRIORITY_URGENT`. */
  priority?: number;
};

export type EnqueueChapterRequest = {
  chapterId: string;
  priority?: number;
};

export type EnqueueResult = {
  /** Số job **mới** tạo — segment đã nằm trong hàng đợi chỉ được nâng priority */
  added: number;
};

/**
 * Ước lượng trước khi generate — CLAUDE.md **bắt buộc** hiện cái này trước khi
 * chạy "generate cả sách".
 *
 * Chỉ đếm segment **chưa có audio**: hiện tổng cả sách khi 9/10 chương đã xong
 * sẽ báo một con số mà user không phải chờ.
 */
export type GenerateEstimateInfo = {
  segmentCount: number;
  totalChars: number;
  audioDurationMs: number;
  audioBytes: number;
  processingMs: number;
  /** Dung lượng audio đã sinh rồi — để UI nói rõ "thêm bao nhiêu nữa" */
  existingBytes: number;
};

/**
 * Dung lượng của một sách trong Storage Manager.
 *
 * Kèm `bookFileBytes` vì bản copy sách gốc cũng chiếm chỗ (PDF 270 trang ~30 MB)
 * — user thấy "sách này 0 B" trong khi thư mục vẫn nặng thì con số vô nghĩa.
 */
export type BookUsageInfo = {
  bookId: string;
  title: string;
  bookFileBytes: number;
  audioBytes: number;
  chapterCount: number;
  completeChapters: number;
};

export type ChapterUsageInfo = {
  chapterId: string;
  title: string;
  index: number;
  segmentCount: number;
  readySegments: number;
  audioBytes: number;
  /** Số đoạn tổng hợp lỗi — giải thích vì sao chương không bao giờ đủ audio */
  errorCount: number;
};

/**
 * Toàn cảnh dung lượng.
 *
 * Có **cả** `audioBytes` (cộng từ DB) và `audioBytesOnDisk` (quét thư mục) vì
 * hai số này lệch nhau là dấu hiệu có file mồ côi — xoá sách lúc app không chạy,
 * hoặc user xoá tay bên ngoài. Trả cả hai để UI nói được điều đó thay vì im
 * lặng tin vào DB.
 */
export type StorageUsageInfo = {
  audioDir: string;
  audioBytes: number;
  audioBytesOnDisk: number;
  orphanBytes: number;
  orphanFiles: number;
  warnBytes: number;
  books: BookUsageInfo[];
};

export type DeleteAudioResultInfo = {
  segments: number;
  freedBytes: number;
  filesDeleted: number;
};

/** Kiểu invoke: renderer gọi → main trả Result */
export type IpcContract = {
  'app:getInfo': { in: void; out: Result<AppInfo> };

  'settings:getAll': { in: void; out: Result<AppSettings> };
  'settings:update': { in: AppSettingsPatch; out: Result<AppSettings> };
  'settings:setTheme': { in: ThemeMode; out: Result<AppSettings> };
  /** Mở dialog chọn thư mục audio mới. `null` = user bấm huỷ */
  'settings:pickAudioDir': { in: void; out: Result<string | null> };

  /** Mở dialog chọn sách rồi parse luôn. `null` = user bấm huỷ */
  'import:pickFile': { in: void; out: Result<ImportPreview | null> };
  /** Parse một file đã biết đường dẫn (dùng khi kéo-thả) */
  'import:parseFile': { in: string; out: Result<ImportPreview> };
  'import:getChapterPreview': { in: ChapterPreviewRequest; out: Result<ChapterPreview> };
  /** Bỏ phiên import — giải phóng tài liệu đã parse khỏi bộ nhớ main */
  'import:cancel': { in: string; out: Result<void> };

  /** Lưu sách đã xác nhận cấu trúc vào thư viện */
  'library:saveBook': { in: SaveBookRequest; out: Result<SaveBookResponse> };
  'library:list': { in: void; out: Result<LibraryEntry[]> };
  /** Mở sách: ghi lại thời điểm mở và trả về chương + vị trí đọc dở */
  'library:openBook': { in: string; out: Result<BookDetail> };
  /** Ghi vị trí đọc dở để lần sau resume */
  'library:setProgress': { in: ReadingProgress; out: Result<void> };
  /** Xoá sách khỏi thư viện, kèm chương và segment */
  'library:removeBook': { in: string; out: Result<void> };
  /**
   * Thống kê đọc của một sách (P5.4).
   *
   * Mọi con số **suy ra từ dữ liệu đã có** — không có bảng theo dõi hành vi.
   * Xem `ReadingStats` để biết vì sao không đo "thời gian đọc mỗi ngày".
   */
  'library:getStats': { in: string; out: Result<ReadingStats> };

  /**
   * Dấu trang (P5.4). Bảng `bookmarks` có từ schema v1 nhưng tới P5.4 mới có
   * đường gọi tới — trước đó user không đánh dấu được chỗ nào.
   *
   * Danh sách trả về xếp theo **mạch đọc** (chương rồi segment), không theo lúc
   * tạo: user tìm dấu trang bằng cách nhớ "khoảng giữa sách", không phải nhớ
   * mình đặt nó hôm nào.
   */
  'bookmarks:list': { in: string; out: Result<BookmarkEntry[]> };
  /**
   * Thêm dấu trang. Đánh dấu lại đúng segment đã có thì **cập nhật ghi chú**
   * thay vì tạo bản trùng — hai dấu trang cùng một chỗ không nói thêm gì.
   */
  'bookmarks:add': { in: AddBookmarkRequest; out: Result<BookmarkEntry> };
  /** Sửa ghi chú. Không cho đổi `segmentId` — xem `updateBookmarkNoteSchema` */
  'bookmarks:updateNote': { in: UpdateBookmarkNoteRequest; out: Result<BookmarkEntry> };
  /** Xoá. Dấu trang không tồn tại vẫn trả `ok` — kết quả user muốn đã đúng sẵn */
  'bookmarks:remove': { in: string; out: Result<void> };

  /** Bytes file sách để pdfjs dựng trang ở renderer */
  'reader:getBookFile': { in: string; out: Result<BookFileBytes> };
  /** HTML đã sanitize của sách DOCX */
  'reader:getBookHtml': { in: string; out: Result<BookHtml> };
  /** Segment của một chương — nguồn để highlight và seek */
  'reader:listSegments': { in: string; out: Result<Segment[]> };
  /**
   * Audio + mốc từng từ của một segment, để player phát.
   *
   * `NOT_FOUND` khi segment chưa generate hoặc file `.ogg` đã bị Storage Manager
   * xoá — player bắt mã đó để xếp lại hàng đợi chứ không coi là lỗi hệ thống.
   */
  'reader:getSegmentAudio': { in: string; out: Result<SegmentAudio> };

  /** Trạng thái sidecar TTS. Renderer chỉ đọc — không tự start/stop được */
  'sidecar:getStatus': { in: void; out: Result<SidecarStatus> };

  /** Voice có thể tải, kèm cờ đã cài chưa */
  'voices:listCatalog': { in: void; out: Result<VoiceCatalogItem[]> };
  /** Voice đã cài — thứ dùng được ngay */
  'voices:listInstalled': { in: void; out: Result<InstalledVoice[]> };
  /**
   * Bắt đầu tải một voice. Trả về **ngay** khi đã nhận lệnh, không chờ tải
   * xong: tải 63 MB mất vài phút, mà `ipcRenderer.invoke` treo lâu như vậy thì
   * renderer reload một cái là mất luôn đường theo dõi. Tiến độ đi riêng qua
   * event `voices:downloadProgress`.
   */
  'voices:download': { in: string; out: Result<void> };
  /** Huỷ lượt tải đang chạy. Không có gì đang tải thì coi như thành công */
  'voices:cancelDownload': { in: string; out: Result<void> };
  'voices:remove': { in: string; out: Result<void> };
  /**
   * Đọc thử một câu mẫu bằng voice **đã cài**, trả bytes `.ogg`.
   *
   * Chờ trong `invoke` (khác `voices:download`): một câu mẫu mất ~2 s, và lần
   * đầu của mỗi voice thêm ~1.5 s nạp model — đủ ngắn để user chờ, mà nghe thử
   * lại là thao tác chỉ có nghĩa khi kết quả về ngay.
   *
   * Câu mẫu do **main** chọn theo `lang` của voice, renderer không gửi text:
   * để renderer tự do gửi chuỗi bất kỳ là mở một đường tổng hợp không giới hạn
   * mà không đi qua hàng đợi.
   */
  'voices:preview': { in: string; out: Result<VoicePreview> };

  /**
   * Phiên âm do user sửa — tầng 3 của plan.md mục 8.1.
   *
   * Hai tầng dưới (từ điển ship sẵn + luật romaji) lo phần lớn; đây là van an
   * toàn cho tên mà máy đoán sai. Danh sách trả về gồm **cả mục toàn cục lẫn
   * mục của sách** để user thấy được vì sao một từ đang đọc như vậy.
   */
  'pronunciations:list': { in: string; out: Result<PronunciationOverride[]> };
  /**
   * Thêm hoặc sửa một mục. Trùng `term` thì **ghi đè** thay vì báo lỗi — sửa
   * lại cách đọc của cùng một từ là thao tác thường gặp nhất ở màn này.
   *
   * Lưu xong **không** tự generate lại: audio cũ vẫn nằm trên đĩa với cách đọc
   * cũ. Renderer phải nói rõ điều đó và để user tự chọn tạo lại.
   */
  'pronunciations:save': { in: SavePronunciationRequest; out: Result<PronunciationOverride> };
  'pronunciations:remove': { in: string; out: Result<void> };

  /** Xếp segment vào hàng đợi generate */
  'queue:enqueueSegments': { in: EnqueueSegmentsRequest; out: Result<EnqueueResult> };
  /** Xếp cả chương — main tự tra segment chưa có audio */
  'queue:enqueueChapter': { in: EnqueueChapterRequest; out: Result<EnqueueResult> };
  /** Xếp cả sách. UI **phải** hiện `queue:estimateBook` trước khi gọi kênh này */
  'queue:enqueueBook': { in: string; out: Result<EnqueueResult> };
  /** Ước lượng thời lượng/dung lượng của phần chưa generate */
  'queue:estimateChapter': { in: string; out: Result<GenerateEstimateInfo> };
  'queue:estimateBook': { in: string; out: Result<GenerateEstimateInfo> };
  'queue:getStatus': { in: void; out: Result<QueueStatusInfo> };
  /** Job đang chờ/chạy, ưu tiên cao trước. Dùng khi user mở bảng hàng đợi */
  'queue:listPending': { in: void; out: Result<Job[]> };
  /** Tạm dừng sau job hiện tại. Không vứt công đang làm dở */
  'queue:pause': { in: void; out: Result<QueueStatusInfo> };
  'queue:resume': { in: void; out: Result<QueueStatusInfo> };
  /** Huỷ một job. Đang chạy thì cắt luôn request đang bay */
  'queue:cancelJob': { in: string; out: Result<void> };
  'queue:cancelBook': { in: string; out: Result<EnqueueResult> };
  'queue:cancelAll': { in: void; out: Result<EnqueueResult> };

  /** Toàn cảnh dung lượng: theo sách + tổng + file mồ côi. Có quét đĩa nên async */
  'storage:getUsage': { in: void; out: Result<StorageUsageInfo> };
  /** Dung lượng từng chương của một sách — chỉ tải khi user mở sách đó ra xem */
  'storage:getChapterUsage': { in: string; out: Result<ChapterUsageInfo[]> };
  /** Xoá audio một chương, giữ nguyên metadata và tiến độ đọc */
  'storage:deleteChapterAudio': { in: string; out: Result<DeleteAudioResultInfo> };
  'storage:deleteBookAudio': { in: string; out: Result<DeleteAudioResultInfo> };
  /** Xoá audio các chương nằm trước chương đang đọc */
  'storage:deleteReadAudio': { in: string; out: Result<DeleteAudioResultInfo> };
  /** Dọn file `.ogg`/`.json` của sách không còn trong thư viện */
  'storage:deleteOrphans': { in: void; out: Result<DeleteAudioResultInfo> };

  /**
   * Auto-update (P5.5b). Renderer **không** tự tải hay tự cài được: mọi bước
   * đều là lệnh gửi xuống main, còn tiến độ đi ngược lên bằng event.
   */
  'update:getStatus': { in: void; out: Result<UpdateStatus> };
  /** Hỏi GitHub xem có bản mới. Đây là lượt do **user bấm**, không phải lượt nền */
  'update:check': { in: void; out: Result<UpdateStatus> };
  /**
   * Bắt đầu tải. Trả về **ngay** khi đã nhận lệnh chứ không chờ tải xong —
   * cùng lý do với `voices:download`: bản cài ~150 MB, giữ `invoke` treo suốt
   * lượt tải thì renderer reload một cái là mất đường theo dõi.
   */
  'update:download': { in: void; out: Result<UpdateStatus> };
  /**
   * Thoát app và cài. `false` = chưa tải xong nên không làm gì — renderer phải
   * xử lý nhánh đó chứ không giả định app sắp thoát.
   */
  'update:quitAndInstall': { in: void; out: Result<boolean> };

  'window:minimize': { in: void; out: Result<void> };
  'window:toggleMaximize': { in: void; out: Result<WindowState> };
  'window:close': { in: void; out: Result<void> };
  'window:getState': { in: void; out: Result<WindowState> };
};

export type IpcChannel = keyof IpcContract;
export type IpcInput<C extends IpcChannel> = IpcContract[C]['in'];
export type IpcOutput<C extends IpcChannel> = IpcContract[C]['out'];

/**
 * Kiểu event: main chủ động đẩy xuống renderer (một chiều).
 * Renderer đăng ký qua `window.api.on(...)`, trả về hàm huỷ đăng ký.
 */
export type IpcEventContract = {
  'window:stateChanged': WindowState;
  'settings:changed': AppSettings;
  /**
   * Sidecar đổi trạng thái. Đẩy chủ động chứ không để renderer hỏi vòng: sidecar
   * chết bất cứ lúc nào, mà UI cần biết ngay để chặn nút generate.
   */
  'sidecar:statusChanged': SidecarStatus;
  /**
   * Tiến độ tải voice. Đi bằng event chứ không phải giá trị trả về của
   * `voices:download` vì một lượt tải sinh ra hàng trăm mốc tiến độ.
   */
  'voices:downloadProgress': VoiceDownloadProgress;
  /**
   * Hàng đợi generate đổi trạng thái.
   *
   * Đẩy chủ động vì một lượt "generate cả sách" chạy hàng giờ mà không có
   * tương tác nào từ user — hỏi vòng thì UI hoặc trễ, hoặc phí IPC liên tục.
   */
  'queue:statusChanged': QueueStatusInfo;
  /**
   * Một segment vừa xong (hoặc hỏng). Đi riêng khỏi `queue:statusChanged` vì
   * reader cần biết **segment nào** để đổi nút "phát" mà không phải tải lại cả
   * danh sách segment.
   */
  'queue:segmentUpdated': Segment;
  /**
   * Tiến trình cập nhật đổi trạng thái (P5.5b).
   *
   * Đẩy chủ động vì tải bản cài ~150 MB sinh ra hàng trăm mốc tiến độ, và vì
   * lượt kiểm tự động lúc khởi động xảy ra **không** do renderer yêu cầu — hỏi
   * vòng thì UI không bao giờ thấy kết quả lượt đó.
   */
  'update:statusChanged': UpdateStatus;
};

export type IpcEventName = keyof IpcEventContract;
export type IpcEventPayload<E extends IpcEventName> = IpcEventContract[E];

/**
 * Danh sách channel được whitelist ở preload. Mọi channel không nằm trong
 * mảng này sẽ bị từ chối — renderer không thể gọi channel tuỳ ý.
 */
export const IPC_CHANNELS = [
  'app:getInfo',
  'settings:getAll',
  'settings:update',
  'settings:setTheme',
  'settings:pickAudioDir',
  'import:pickFile',
  'import:parseFile',
  'import:getChapterPreview',
  'import:cancel',
  'library:saveBook',
  'library:list',
  'library:openBook',
  'library:setProgress',
  'library:removeBook',
  'library:getStats',
  'bookmarks:list',
  'bookmarks:add',
  'bookmarks:updateNote',
  'bookmarks:remove',
  'reader:getBookFile',
  'reader:getBookHtml',
  'reader:listSegments',
  'reader:getSegmentAudio',
  'sidecar:getStatus',
  'voices:listCatalog',
  'voices:listInstalled',
  'voices:download',
  'voices:cancelDownload',
  'voices:remove',
  'voices:preview',
  'pronunciations:list',
  'pronunciations:save',
  'pronunciations:remove',
  'queue:enqueueSegments',
  'queue:enqueueChapter',
  'queue:enqueueBook',
  'queue:estimateChapter',
  'queue:estimateBook',
  'queue:getStatus',
  'queue:listPending',
  'queue:pause',
  'queue:resume',
  'queue:cancelJob',
  'queue:cancelBook',
  'queue:cancelAll',
  'storage:getUsage',
  'storage:getChapterUsage',
  'storage:deleteChapterAudio',
  'storage:deleteBookAudio',
  'storage:deleteReadAudio',
  'storage:deleteOrphans',
  'update:getStatus',
  'update:check',
  'update:download',
  'update:quitAndInstall',
  'window:minimize',
  'window:toggleMaximize',
  'window:close',
  'window:getState',
] as const satisfies readonly IpcChannel[];

export const IPC_EVENTS = [
  'window:stateChanged',
  'settings:changed',
  'sidecar:statusChanged',
  'voices:downloadProgress',
  'queue:statusChanged',
  'queue:segmentUpdated',
  'update:statusChanged',
] as const satisfies readonly IpcEventName[];

/**
 * `satisfies` ở trên chỉ chặn channel lạ lọt vào mảng, không chặn việc quên
 * thêm channel mới. Hai guard dưới đây bắt lỗi thiếu ngay lúc typecheck.
 */
type MissingChannel = Exclude<IpcChannel, (typeof IPC_CHANNELS)[number]>;
type MissingEvent = Exclude<IpcEventName, (typeof IPC_EVENTS)[number]>;
const _channelsExhaustive: MissingChannel[] = [];
const _eventsExhaustive: MissingEvent[] = [];
void _channelsExhaustive;
void _eventsExhaustive;

/** Type guard dùng ở preload để chặn channel lạ */
export const isIpcChannel = (value: string): value is IpcChannel =>
  (IPC_CHANNELS as readonly string[]).includes(value);

export const isIpcEvent = (value: string): value is IpcEventName =>
  (IPC_EVENTS as readonly string[]).includes(value);
