import type { QuestionResponse, QuestionType } from "../api";

/**
 * Đọc HTML do CKEditor5 xuất ra để (1) validate TRƯỚC khi lưu (chặn nếu còn ô trống "chưa cấu
 * hình") và (2) dựng "Xem trước (học sinh)" ngay trong Admin — mirror CÁCH backend thật sẽ đọc
 * (CkeditorWordBankParser.java, Jsoup): ô trống theo ĐÚNG THỨ TỰ TÀI LIỆU (không phải theo
 * blankId), `data-answer` chỉ tồn tại khi widget đã được cấu hình (xem BlankWidgetPlugin.ts).
 */
/** Nhận diện content/referencePassage là HTML đầy đủ soạn qua tab CKEditor5 (có thẻ mở) thay vì
 * chữ thường cũ (tách "___", cú pháp `**đậm**`) — dùng ở QuestionPreview.tsx/
 * ExerciseStudentPreviewModal.tsx để chọn đúng cách render. */
export function isCkeditorHtml(text: string | null | undefined): boolean {
  return !!text && /<[a-z][\s\S]*>/i.test(text);
}

/** Rút gọn content thành 1 dòng chữ thường cho các chỗ chỉ cần xem lướt (danh sách câu của Bài...) — bóc hết thẻ HTML nếu là CKE, không hiện thẻ thô. */
export function summarizeQuestionContent(content: string, maxLength = 120): string {
  const plain = isCkeditorHtml(content) ? content.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() : content;
  return plain.length > maxLength ? plain.slice(0, maxLength) + "…" : plain;
}

export interface ParsedBlank {
  position: number; // 0-based, = index trong structuredContent.blanks thật ở backend
  blankId: string;
  answer: string;
  /** false = widget chưa từng được GV gán đáp án (kể cả để trống có chủ đích) — chặn Lưu. */
  answered: boolean;
}

export function extractBlanksInDocumentOrder(html: string): ParsedBlank[] {
  const container = document.createElement("div");
  container.innerHTML = html;
  const nodes = Array.from(container.querySelectorAll<HTMLElement>(".q-blank"));
  return nodes.map((node, position) => ({
    position,
    blankId: node.getAttribute("data-blank-id") || `(thiếu id #${position})`,
    answer: node.getAttribute("data-answer") || "",
    answered: node.hasAttribute("data-answer")
  }));
}

/** Xoá "data-answer"/"data-correct" trước khi hiện cho pane "Xem trước (học sinh)" — mirror việc
 * backend không bao giờ trả đáp án đúng cho học viên thật trước khi nộp bài. */
export function stripAnswersForStudentView(html: string): string {
  const container = document.createElement("div");
  container.innerHTML = html;
  container.querySelectorAll(".q-blank").forEach((node) => node.removeAttribute("data-answer"));
  container.querySelectorAll(".q-choice-option").forEach((node) => {
    node.removeAttribute("data-correct");
    node.classList.remove("q-choice-correct");
  });
  container.querySelectorAll(".q-inline-choice, .q-grid-row").forEach((node) => node.removeAttribute("data-correct-index"));
  return container.innerHTML;
}

/** 1 ô trống có thể nhận NHIỀU đáp án đúng, cách nhau bằng "/" (VD "2 dollars/two dollars") — backend
 * chấm đúng khi khớp ÍT NHẤT 1 phương án (ExerciseAttemptService#blankMatches). */
export function splitAcceptedAnswers(answer: string): string[] {
  return answer.split("/").map((a) => a.trim()).filter(Boolean);
}

export function blankAnswerMatches(correct: string, given: string): boolean {
  const normalized = given.trim().toLowerCase();
  const accepted = splitAcceptedAnswers(correct);
  if (accepted.length === 0) return normalized === "";
  return accepted.some((a) => a.toLowerCase() === normalized);
}

export interface ParsedInlineChoice {
  options: string[];
  /** -1 = chưa chọn đáp án đúng. */
  correctIndex: number;
}

/** Mỗi "Lựa chọn trong câu" thành 1 câu trắc nghiệm riêng khi tạo — mirror CkeditorGroupParser.java. */
export function extractInlineChoicesInDocumentOrder(html: string): ParsedInlineChoice[] {
  const container = document.createElement("div");
  container.innerHTML = html;
  return Array.from(container.querySelectorAll<HTMLElement>(".q-inline-choice")).map((node) => {
    const raw = node.getAttribute("data-correct-index");
    return {
      options: (node.getAttribute("data-options") || "").split("|").filter(Boolean),
      correctIndex: raw != null && raw !== "" ? Number(raw) : -1
    };
  });
}

export interface ParsedGrid {
  options: string[];
  rows: { text: string; correctIndex: number }[];
}

/** Mỗi dòng của "Bảng lưới" thành 1 câu trắc nghiệm riêng, dùng chung bộ đáp án — mirror CkeditorGroupParser.java. */
export function extractGridsInDocumentOrder(html: string): ParsedGrid[] {
  const container = document.createElement("div");
  container.innerHTML = html;
  return Array.from(container.querySelectorAll<HTMLElement>(".q-grid")).map((grid) => ({
    options: (grid.getAttribute("data-options") || "").split("|").filter(Boolean),
    rows: Array.from(grid.querySelectorAll<HTMLElement>(".q-grid-row")).map((row) => {
      const raw = row.getAttribute("data-correct-index");
      return { text: row.textContent?.trim() || "", correctIndex: raw != null && raw !== "" ? Number(raw) : -1 };
    })
  }));
}

export interface ParsedChoiceOption {
  optionId: string;
  text: string;
  /** Giữ nguyên HTML bên trong lựa chọn (có thể chứa ảnh) — `text` (textContent) làm rụng mất ảnh. */
  html: string;
  isCorrect: boolean;
}

export interface ParsedChoiceGroup {
  groupId: string;
  /** Chèn qua nút "Chèn Đúng/Sai" riêng (bổ sung 2026-11-15) — map sang QuestionType.TRUE_FALSE ở
   * backend thay vì suy luận MULTIPLE_CHOICE/MULTIPLE_ANSWER như nhóm thường. */
  trueFalse: boolean;
  options: ParsedChoiceOption[];
}

/**
 * Suy ra kiểu chấm TỪ CHÍNH NỘI DUNG widget: đúng 1 lựa chọn đánh dấu đúng → MULTIPLE_CHOICE
 * (radio); từ 2 lựa chọn đúng trở lên → MULTIPLE_ANSWER (checkbox) — mirror CkeditorChoiceParser.java.
 */
export function extractChoiceGroupsInDocumentOrder(html: string): ParsedChoiceGroup[] {
  const container = document.createElement("div");
  container.innerHTML = html;
  const groups = Array.from(container.querySelectorAll<HTMLElement>(".q-choice-group"));
  return groups.map((group) => ({
    groupId: group.getAttribute("data-group-id") || "",
    trueFalse: group.getAttribute("data-true-false") === "true",
    options: Array.from(group.querySelectorAll<HTMLElement>(".q-choice-option")).map((option) => ({
      optionId: option.getAttribute("data-option-id") || "",
      text: option.textContent?.trim() || "",
      html: option.innerHTML,
      isCorrect: option.getAttribute("data-correct") === "true"
    }))
  }));
}

export interface ParsedChunk {
  chunkId: string;
  text: string;
  order: number | null;
}

export interface ParsedChunkGroup {
  groupKey: string;
  /** Thứ tự HIỂN THỊ cho học sinh — LUÔN giữ y nguyên đúng thứ tự GV gõ trong đề bài, không random. */
  chunks: ParsedChunk[];
}

/**
 * Nhóm các khối "q-chunk" nằm chung 1 câu/dòng (cùng thẻ khối cha gần nhất: p/li/td) thành 1 nhóm
 * cần sắp xếp — mirror CkeditorChunkParser.java (backend).
 */
export function extractChunkGroupsInDocumentOrder(html: string): ParsedChunkGroup[] {
  const container = document.createElement("div");
  container.innerHTML = html;
  const nodes = Array.from(container.querySelectorAll<HTMLElement>(".q-chunk"));

  const groups: ParsedChunkGroup[] = [];
  let currentParent: Element | null = null;
  let currentChunks: ParsedChunk[] = [];
  let groupIndex = 0;

  const flush = () => {
    if (currentChunks.length >= 2) {
      groups.push({ groupKey: `chunkgrp${groupIndex++}`, chunks: currentChunks });
    }
    currentChunks = [];
  };

  nodes.forEach((node) => {
    const parent = node.closest("p, li, td, th, div");
    if (parent !== currentParent) {
      flush();
      currentParent = parent;
    }
    const orderAttr = node.getAttribute("data-order");
    currentChunks.push({
      chunkId: node.getAttribute("data-chunk-id") || "",
      text: node.textContent?.trim() || "",
      order: orderAttr ? Number(orderAttr) : null
    });
  });
  flush();

  return groups;
}

/**
 * Thứ tự dùng để CHẤM ĐIỂM — khác thứ tự HIỂN THỊ (`group.chunks`) ở chỗ có thể đã được GV cấu
 * hình riêng qua panel "Gán thứ tự đúng" (field `order` trên từng khối). Nếu GV CHƯA cấu hình
 * (mọi khối đều `order: null`) thì mặc định thứ tự đúng = thứ tự hiển thị luôn.
 */
export function getCorrectChunkOrder(group: ParsedChunkGroup): string[] {
  const hasCustomOrder = group.chunks.some((c) => c.order !== null);
  if (!hasCustomOrder) return group.chunks.map((c) => c.chunkId);
  return [...group.chunks].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((c) => c.chunkId);
}

/** Số phần của bài nhiều phần — đếm theo đường kẻ ngang (hr cấp ngoài cùng), mirror QuestionBankService#splitCkeditorParts. */
export function countCkeditorParts(html: string): number {
  const body = new DOMParser().parseFromString(html, "text/html").body;
  let parts = 0;
  let current = false;
  for (const node of Array.from(body.childNodes)) {
    if (node.nodeName === "HR") {
      if (current) parts++;
      current = false;
    } else if ((node.textContent ?? "").trim() || (node instanceof Element && (node.matches("img, audio") || node.querySelector("img, audio")))) {
      current = true;
    }
  }
  return current ? parts + 1 : parts;
}

/** Mirror QuestionBankService.DEFAULT_CHUNK_INSTRUCTION — content backend gán cho câu "Khối sắp xếp" soạn bằng CKE không có câu dẫn. */
const CKEDITOR_DEFAULT_CHUNK_INSTRUCTION = "Sắp xếp các khối từ dưới đây thành câu hoàn chỉnh:";

const CKEDITOR_EDITABLE_TYPES = new Set<QuestionType>([
  "WORD_BANK", "ESSAY", "MULTIPLE_CHOICE", "MULTIPLE_ANSWER", "TRUE_FALSE", "SENTENCE_BUILDING", "FILL_IN_BLANK"
]);

/** Loại KHÔNG cần content đã là HTML sẵn — buildCkeditorEditHtml dựng lại được 100% từ choices[]/structuredContent, không phụ thuộc hình dạng content cũ. */
const CKEDITOR_EDITABLE_REGARDLESS_OF_CONTENT: QuestionType[] = ["MULTIPLE_CHOICE", "MULTIPLE_ANSWER", "TRUE_FALSE", "SENTENCE_BUILDING", "ESSAY"];

/**
 * Bổ sung 2026-11-17, đã xác nhận với người dùng — đồng bộ dữ liệu CŨ (tạo trước khi có CKE, bằng
 * Excel/Word import hoặc form tay, content là chữ thường) sang khung CKE khi sửa, thay vì kẹt mãi ở
 * form cũ. Chỉ 1 câu "Hộp từ vựng/Ô trống" (WORD_BANK) chữ thường cũ cần kiểm tra thêm: số "___" trong
 * content phải khớp CHÍNH XÁC số phần tử structuredContent.blanks[] — khảo sát DB dev phát hiện ~8%
 * dữ liệu lịch sử lệch số này (dữ liệu cũ không nhất quán, có thể do sửa tay trước đây) — dựng lại HTML
 * mà lệch số sẽ gán NHẦM đáp án vào SAI ô trống, nên lệch thì KHÔNG cho mở bằng CKE, giữ nguyên form cũ.
 */
function canConvertLegacyWordBank(q: QuestionResponse): boolean {
  const blanks = q.structuredContent?.blanks;
  if (!blanks) return false;
  const underscoreCount = (q.content.match(/_{3,}/g) || []).length;
  return underscoreCount === blanks.length && underscoreCount > 0;
}

/**
 * Câu hỏi mở bằng CKE khi sửa thay vì form cũ (form cũ sẽ hiện HTML thô). Câu thuộc nhóm (Bảng
 * lưới/Lựa chọn trong câu — có groupKey) vẫn sửa từng câu bằng form cũ vì 1 câu con không dựng lại
 * được cả bảng — kể cả dữ liệu CŨ lẫn dữ liệu đã tạo bằng CKE từ đầu.
 */
export function isCkeditorAuthoredQuestion(q: QuestionResponse): boolean {
  if (q.groupKey || !CKEDITOR_EDITABLE_TYPES.has(q.questionType)) return false;
  if (CKEDITOR_EDITABLE_REGARDLESS_OF_CONTENT.includes(q.questionType)) return true;
  // Bổ sung 2026-11-17, đã xác nhận với người dùng — FILL_IN_BLANK (điền 1 ô, chấm theo
  // correctAnswerText) về bản chất chỉ là WORD_BANK còn đúng 1 ô trống, khác mỗi UI hiển thị (ô nhập
  // RIÊNG dưới đề thay vì NẰM TRONG đề). Luôn dựng lại được — không có rủi ro "lệch số" như WORD_BANK
  // nhiều ô (luôn ĐÚNG 1 đáp án duy nhất, không cần đếm khớp gì cả). Lưu qua CKE sẽ đổi hẳn thành
  // WORD_BANK (xem buildCkeditorEditHtml/backend buildCkeditorUpdateRequest).
  if (q.questionType === "FILL_IN_BLANK") return !!q.correctAnswerText;
  // WORD_BANK: content đã là HTML (câu tạo bằng CKE từ đầu) luôn mở được; content chữ thường cũ chỉ
  // mở được khi dựng lại HTML an toàn (xem canConvertLegacyWordBank).
  return isCkeditorHtml(q.content) || canConvertLegacyWordBank(q);
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Chuyển chữ thường cũ (chưa qua CKE) thành HTML tối thiểu để mở trong CKE: escape, "\n\n" ngắt đoạn, "\n" đơn xuống dòng trong cùng đoạn. */
function plainTextToHtml(text: string): string {
  if (isCkeditorHtml(text)) return text;
  const paragraphs = text.split(/\n{2,}/).map((p) => escapeHtml(p).replace(/\n/g, "<br>"));
  return paragraphs.map((p) => `<p>${p}</p>`).join("");
}

/** Mirror plainTextToHtml nhưng KHÔNG bọc <p> — dùng cho đoạn chữ xen giữa các widget inline (VD ô trống), nơi <p> sẽ cắt gãy dòng chảy chữ. */
function escapeInlineText(text: string): string {
  return escapeHtml(text).replace(/\n/g, "<br>");
}

/**
 * Dựng lại HTML có widget từ câu hỏi đã lưu — ngược với các parser backend: Nhóm lựa chọn/Khối sắp
 * xếp/Audio đã bị BÓC khỏi content lúc tạo (sang choices[]/structuredContent/audioUrl) nên phải ghép
 * lại; Ô trống/Hộp từ vựng/Tự luận giữ nguyên HTML trong content.
 *
 * Fix bug thật 2026-11-30 (đã xác nhận với người dùng qua ảnh chụp — "Sửa cả khung" không hiện ảnh
 * minh hoạ câu hỏi, Lưu xong mất ảnh) — trước đây chỉ nhúng lại `audio`, bỏ sót hẳn `imageUrl` (field
 * RIÊNG của Question, khác ảnh bên trong `.q-choice-option`). Bọc `<img class="q-question-image">` để
 * backend (CkeditorHtmlSanitizer#extractAndRemoveImageSrc, gọi từ CkeditorChoiceParser/ChunkParser/
 * WordBankParser/EssayParser) nhận diện ĐÚNG đây là ảnh minh hoạ của câu (không phải ảnh lựa chọn) để
 * bóc lại khi Lưu — mirror 1:1 cách `audio` đã hoạt động từ trước (giữ nguyên thẻ = ảnh không đổi, GV
 * xoá thẻ = ảnh về null, y hệt audio).
 */
export function buildCkeditorEditHtml(q: QuestionResponse): string {
  // "audio" giữ tên cũ (dùng nguyên văn ở mọi case bên dưới) nhưng giờ gộp CẢ audio lẫn ảnh minh hoạ —
  // 2 field media đơn giản, luôn đặt ở ĐẦU tài liệu, không cần tách riêng theo từng case.
  const audio =
    (q.audioUrl ? `<audio controls="controls" src="${escapeHtml(q.audioUrl)}"></audio>` : "") +
    (q.imageUrl ? `<img class="q-question-image" src="${escapeHtml(q.imageUrl)}">` : "");
  switch (q.questionType) {
    case "MULTIPLE_CHOICE":
    case "MULTIPLE_ANSWER":
    case "TRUE_FALSE": {
      const options = [...q.choices]
        .sort((a, b) => a.displayOrder - b.displayOrder)
        .map((c, i) => {
          // Backend gán nhãn chữ cái làm content khi lựa chọn CHỈ có ảnh (CkeditorChoiceParser) — không hiện lại nhãn đó.
          const imageOnly = !!c.imageUrl && c.content === String.fromCharCode(65 + i);
          const text = imageOnly ? "" : escapeHtml(c.content);
          const img = c.imageUrl ? `<img src="${escapeHtml(c.imageUrl)}">` : "";
          return `<label class="q-choice-option" data-correct="${c.isCorrect ? "true" : "false"}">${text}${img}</label>`;
        })
        .join("");
      const trueFalseAttr = q.questionType === "TRUE_FALSE" ? ' data-true-false="true"' : "";
      return `${audio}${plainTextToHtml(q.content)}<div class="q-choice-group"${trueFalseAttr}>${options}</div>`;
    }
    case "SENTENCE_BUILDING": {
      const correct = q.structuredContent?.chunks ?? [];
      const display = q.structuredContent?.chunkOrder?.length ? q.structuredContent.chunkOrder : correct;
      const used = new Set<number>();
      const spans = display
        .map((text) => {
          // Khối trùng chữ (VD 2 chữ "e" khi xáo chữ cái) hoán đổi được cho nhau — lấy vị trí đúng đầu tiên chưa dùng.
          const index = correct.findIndex((c, i) => !used.has(i) && c === text);
          if (index >= 0) used.add(index);
          const orderAttr = index >= 0 ? ` data-order="${index + 1}"` : "";
          return `<span class="q-chunk"${orderAttr}>${escapeHtml(text)}</span>`;
        })
        .join(" ");
      const stem = q.content === CKEDITOR_DEFAULT_CHUNK_INSTRUCTION ? "" : plainTextToHtml(q.content);
      return `${audio}${stem}<p>${spans}</p>`;
    }
    case "WORD_BANK": {
      if (isCkeditorHtml(q.content)) return `${audio}${q.content}`;
      // Chữ thường cũ (Excel/Word import hoặc form tay) — dựng lại ô trống HTML từ "___" + blanks[],
      // mirror ĐÚNG cách tách content của WordBankBlock#body.split("___") (TakeExerciseModal.tsx) để
      // thứ tự ô trống khớp với thứ tự blanks[] đã lưu — canConvertLegacyWordBank() đã đảm bảo số
      // lượng khớp nhau trước khi hàm này được gọi (xem isCkeditorAuthoredQuestion).
      const blanks = q.structuredContent?.blanks ?? [];
      const parts = q.content.split(/_{3,}/);
      const inner = parts
        .map((part, i) => {
          const text = escapeInlineText(part);
          if (i === parts.length - 1) return text;
          const blankId = `legacy${i}`;
          return `${text}<span class="q-blank" data-blank-id="${blankId}" data-answer="${escapeHtml(blanks[i] ?? "")}"></span>`;
        })
        .join("");
      const body = `<p>${inner}</p>`;
      // wordBankOptions (từ nhiễu, nếu GV có dùng) — dựng lại khối "Hộp từ vựng" y hệt markup
      // WordBankWidgetPlugin.ts#renderBox để hiện đúng như trước khi chuyển.
      const wordBankOptions = q.structuredContent?.wordBankOptions;
      const wordBankBox = wordBankOptions && wordBankOptions.length > 0
        ? `<div class="q-word-bank" style="grid-template-columns: repeat(3, 1fr);">${wordBankOptions
            .map((w) => `<span class="q-word-bank-item">${escapeHtml(w)}</span>`)
            .join("")}</div>`
        : "";
      return `${audio}${wordBankBox}${body}`;
    }
    case "FILL_IN_BLANK": {
      if (isCkeditorHtml(q.content)) return `${audio}${q.content}`;
      // Luôn ĐÚNG 1 đáp án (correctAnswerText) — nếu content có "___" thì đặt ô trống đúng vị trí đó
      // (chỉ lấy LẦN ĐẦU TIÊN, các lần "___" sau nếu lỡ có giữ nguyên chữ thường — câu FILL_IN_BLANK
      // chỉ thiết kế cho ĐÚNG 1 ô); không có "___" thì thêm ô trống vào CUỐI câu (không có vị trí tự
      // nhiên nào khác để đặt).
      const answer = q.correctAnswerText ?? "";
      const blankSpan = `<span class="q-blank" data-blank-id="legacy0" data-answer="${escapeHtml(answer)}"></span>`;
      const firstUnderscoreMatch = q.content.match(/_{3,}/);
      if (firstUnderscoreMatch && firstUnderscoreMatch.index !== undefined) {
        const idx = firstUnderscoreMatch.index;
        const before = escapeInlineText(q.content.slice(0, idx));
        const after = escapeInlineText(q.content.slice(idx + firstUnderscoreMatch[0].length));
        return `${audio}<p>${before}${blankSpan}${after}</p>`;
      }
      return `${audio}<p>${escapeInlineText(q.content)} ${blankSpan}</p>`;
    }
    default:
      return `${audio}${q.content}`;
  }
}
