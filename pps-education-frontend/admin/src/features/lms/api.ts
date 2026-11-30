import i18n from "@/i18n";
import { compressImageForUpload } from "@/lib/imageCompression";
import { ApiError, apiRequest, apiRequestBlob } from "@/lib/apiClient";
import type { ClassResponse } from "@/features/academic/api";
import type { Page } from "@/types";

/**
 * Khớp MediaModule thật của backend — mỗi module quy định content-type/size limit riêng
 * (xem MediaStorageService.java). STUDENT/PARENT/EMPLOYEE (V48): chỉ nhận ảnh, dùng cho
 * ảnh đại diện — path riêng trên R2 ("profiles/students|parents|employees").
 */
export type MediaUploadModule = "LMS_QUESTION" | "CURRICULUM_DOCUMENT" | "REVIEW_VIDEO" | "STUDENT" | "PARENT" | "EMPLOYEE";

/** UC-60/UC-23a: upload file thật lên Cloudflare R2 qua API dùng chung, trả về URL public để lưu vào field fileUrl/audioUrl/imageUrl. */
export function uploadMedia(file: File, module: MediaUploadModule): Promise<{ url: string }> {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("module", module);
  return apiRequest<{ url: string }>("/media/upload", { method: "POST", body: formData });
}

/** Khớp MediaStorageService.MAX_IMAGE_BYTES phía backend — chặn sớm thay vì đợi gửi hết file mới bị từ chối. */
const MAX_AVATAR_BYTES = 10 * 1024 * 1024;
/** Ảnh đã nén chỉ còn vài trăm KB, 90 giây là dư kể cả mạng 3G — quá mức này coi như mạng treo, báo lỗi để thử lại. */
const AVATAR_UPLOAD_TIMEOUT_MS = 90_000;

/** Upload ảnh đại diện (UC-63): nén ảnh trên trình duyệt, kiểm tra dung lượng, rồi gọi API upload có hạn chờ. */
export async function uploadAvatar(file: File, module: Extract<MediaUploadModule, "STUDENT" | "PARENT" | "EMPLOYEE">): Promise<{ url: string }> {
  const compressed = await compressImageForUpload(file);
  if (compressed.size > MAX_AVATAR_BYTES) {
    throw new ApiError(413, i18n.t("common:errors.imageTooLarge", { maxMb: MAX_AVATAR_BYTES / 1024 / 1024 }));
  }
  const formData = new FormData();
  formData.append("file", compressed);
  formData.append("module", module);
  return apiRequest<{ url: string }>("/media/upload", { method: "POST", body: formData, timeoutMs: AVATAR_UPLOAD_TIMEOUT_MS });
}

// ===================== Ngân hàng câu hỏi (UC-40 bước 1) =====================

export interface QuestionBankResponse {
  id: number;
  code: string;
  name: string;
  curriculumId: number | null;
  subjectId: number | null;
  level: string | null;
  isActive: boolean;
}

export interface CreateQuestionBankRequest {
  code: string;
  name: string;
  curriculumId?: number;
  subjectId?: number;
  level?: string;
}

export function listQuestionBanksByCurriculum(curriculumId: number): Promise<QuestionBankResponse[]> {
  return apiRequest<QuestionBankResponse[]>(`/curriculums/${curriculumId}/question-banks`);
}

export function createQuestionBank(request: CreateQuestionBankRequest): Promise<QuestionBankResponse> {
  return apiRequest<QuestionBankResponse>("/question-banks", { method: "POST", body: JSON.stringify(request) });
}

/** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-03 — ẩn/kích hoạt lại CẢ 1 ngân hàng câu hỏi (khác archive từng câu hỏi riêng lẻ đã có sẵn). */
export function updateQuestionBankStatus(id: number, isActive: boolean): Promise<QuestionBankResponse> {
  return apiRequest<QuestionBankResponse>(`/question-banks/${id}/status`, { method: "PUT", body: JSON.stringify({ isActive }) });
}

// ===================== Câu hỏi =====================

/**
 * Khớp Question.QuestionType thật — 8 loại (choices chỉ bắt buộc với 3 loại trắc nghiệm/đúng-sai
 * đầu). WORD_BANK/SENTENCE_BUILDING (V78, bổ sung ngoài SDD gốc, đã xác nhận với người dùng
 * 2026-08-04) dùng structuredContent thay vì choices/correctAnswerText.
 */
export type QuestionType = "MULTIPLE_CHOICE" | "MULTIPLE_ANSWER" | "TRUE_FALSE" | "ESSAY" | "SPEAKING" | "FILL_IN_BLANK" | "WORD_BANK" | "SENTENCE_BUILDING";

/**
 * V78 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-04) — dữ liệu riêng theo
 * questionType: WORD_BANK dùng "blanks" (đáp án đúng theo đúng thứ tự chỗ trống trong content),
 * SENTENCE_BUILDING dùng "chunks" (khối từ/cụm theo ĐÚNG thứ tự câu hoàn chỉnh).
 */
export interface QuestionStructuredContent {
  blanks?: string[];
  chunks?: string[];
  /** Bổ sung 2026-10-21, đã xác nhận với người dùng — SAP_XEP_CAU: thứ tự xáo trộn CỐ ĐỊNH do GV soạn sẵn trong cột "Nội dung" (khớp tập từ với `chunks`, khác thứ tự) khi import Excel/Word. */
  chunkOrder?: string[];
  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-26 — hộp từ vựng hiển thị cho học sinh (WORD_BANK), tách khỏi `blanks` (đáp án đúng) để có thể chứa từ nhiễu. Bỏ trống = dùng `blanks` làm hộp từ như hành vi cũ. */
  wordBankOptions?: string[];
  /**
   * Bổ sung 2026-08-28 (đã xác nhận với người dùng) — hộp từ vựng THAM KHẢO (tĩnh, không phải đáp án
   * đúng) hiện chung 1 lần phía trên cả nhóm câu FILL_IN_BLANK (FillInBlankGroupBuilder) — khớp hình
   * thức "khung từ" trong đề giấy gốc (Ex.1) trong khi mỗi câu vẫn tự chấm độc lập theo
   * correctAnswerText riêng (Cách B). Đặt CÙNG giá trị trên MỌI Question của nhóm (giống cách
   * referencePassage/audioUrl dùng chung của ListeningGroupBuilder), FE chỉ đọc từ câu đầu nhóm.
   */
  wordBox?: string[];
  /** Bổ sung 2026-09-17, đã xác nhận với người dùng — chỉ có ở WORD_BANK: "text" = mỗi chỗ trống hiện ô nhập chữ tự do (học sinh gõ tay) thay vì <select> chọn sẵn. Thiếu field này (undefined) = hành vi cũ (dropdown). */
  inputMode?: "select" | "text";
  /** Bổ sung 2026-10-03 — "form" = Nghe điền phiếu thông tin (NGHE_PHIEU_THONG_TIN): giữ xuống dòng, hiện **chữ đậm**, mỗi ô nhận nhiều đáp án "a/b" và chuẩn hóa số/giờ khi chấm. */
  format?: "form";
  /**
   * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-10-14 — dòng hướng dẫn TÙY CHỌN hiện phía
   * trên câu hỏi (chữ nghiêng, VD "Ex. 1: Fill in each blank..."), đọc từ cột Excel/Word "Hướng dẫn"
   * (xem QuestionImportService). Lúc đầu chỉ 4 kind đọc cột này (TRAC_NGHIEM, TRAC_NGHIEM_VOICE,
   * ANH_TRAC_NGHIEM, DIEN_TU_HOP_TU_VUNG, DIEN_TU_HOP_TU_VUNG_ANH, DIEN_TU_DOAN_VAN, DIEN_TU_NHOM,
   * DOC_HIEU_LUOI) — bổ sung 2026-10-20 (đã xác
   * nhận với người dùng — fix gap thật) mọi kind còn lại đều đọc được, kể cả `format === "form"`
   * (NGHE_PHIEU_THONG_TIN): field này giờ ưu tiên hơn `referencePassage` nếu có, fallback về
   * `referencePassage` (cột Transcript) cho dữ liệu cũ chưa điền cột "Hướng dẫn" (xem
   * WordBankBlock/WordBankPreview).
   */
  instruction?: string;
}

/** Khớp Question.Skill thật (Question.java) — KHÔNG phải free-text, backend chỉ nhận đúng 1 trong 6 giá trị này. */
export type QuestionSkill = "LISTENING" | "READING" | "WRITING" | "SPEAKING" | "GRAMMAR" | "OTHER";

/** Khớp Question.Difficulty thật. */
export type QuestionDifficulty = "EASY" | "MEDIUM" | "HARD";

export interface QuestionChoiceRequest {
  choiceLabel: string;
  content: string;
  /** V143 — ảnh riêng cho lựa chọn (câu hỏi Listening dạng chọn đáp án bằng hình), NULL = đáp án chữ. */
  imageUrl?: string;
  isCorrect: boolean;
  displayOrder: number;
}

export interface QuestionChoiceResponse {
  id: number;
  choiceLabel: string;
  content: string;
  /** V143 — ảnh riêng cho lựa chọn (câu hỏi Listening dạng chọn đáp án bằng hình), NULL = đáp án chữ. */
  imageUrl: string | null;
  isCorrect: boolean;
  displayOrder: number;
}

export interface CreateQuestionRequest {
  questionBankId: number;
  questionType: QuestionType;
  skill?: QuestionSkill;
  difficulty?: QuestionDifficulty;
  content: string;
  audioUrl?: string;
  imageUrl?: string;
  referencePassage?: string;
  explanation?: string;
  /** V54 — chỉ dùng khi questionType=FILL_IN_BLANK, so khớp case-insensitive + trim khi tự chấm. */
  correctAnswerText?: string;
  defaultPoints?: number;
  tags?: string[];
  /** Bắt buộc khi questionType thuộc MULTIPLE_CHOICE/MULTIPLE_ANSWER/TRUE_FALSE — để trống với ESSAY/SPEAKING/FILL_IN_BLANK. */
  choices?: QuestionChoiceRequest[];
  /** V78 — bắt buộc khi questionType=WORD_BANK/SENTENCE_BUILDING. */
  structuredContent?: QuestionStructuredContent;
  /** V78 — dạng "Đọc hiểu — lưới": nhiều câu MULTIPLE_CHOICE cùng groupKey gộp hiển thị 1 referencePassage. */
  groupKey?: string;
  /** V226 (Nghe ép) — lời thoại RIÊNG của câu, mở dần cho học sinh theo số lượt chưa đạt của bài tập con. */
  tapescript?: string;
}

export interface QuestionResponse {
  id: number;
  questionBankId: number;
  questionType: QuestionType;
  skill: QuestionSkill | null;
  difficulty: QuestionDifficulty | null;
  content: string;
  audioUrl: string | null;
  imageUrl: string | null;
  referencePassage: string | null;
  explanation: string | null;
  correctAnswerText: string | null;
  defaultPoints: number | null;
  tags: string[] | null;
  status: string;
  createdBy: number;
  choices: QuestionChoiceResponse[];
  structuredContent: QuestionStructuredContent | null;
  groupKey: string | null;
  /**
   * Key Grammar (filter 2, bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-22) — mảng mã cấu
   * trúc đã gắn cho câu hỏi này, null/rỗng = không kiểm. Chỉ có ý nghĩa khi questionType=ESSAY. Gắn vào
   * CÂU HỎI (không phải Bài) — set 1 lần ở modal "Sửa câu hỏi", áp dụng cho mọi lượt giao Bài chứa câu
   * hỏi này sau này.
   */
  keyGrammar: string[] | null;
  /**
   * Số thứ tự hiển thị ghi đè (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-10-20, V218) — xem
   * Javadoc backend Question.displayNumberOverride. null = giữ nguyên hành vi tự đếm tuần tự cũ khi gắn
   * câu hỏi này vào 1 Bài (xem CreateAndAssignExerciseModal.tsx).
   */
  displayNumberOverride: number | null;
  /** V226 (Nghe ép) — lời thoại RIÊNG của câu (chỉ người soạn thấy, học sinh chỉ nhận qua API tapescript khi câu đã mở). */
  tapescript: string | null;
  /**
   * Nhãn số hiển thị TUỲ CHỌN (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-15) — dùng
   * khi 1 câu "chiếm" nhiều ô đánh số liền nhau trong đề gốc (VD IELTS "Questions 14 and 15 — Choose
   * TWO letters A-E"). null = hiện số thường theo displayOrder/displayNumberOverride như cũ.
   */
  displayNumberLabel: string | null;
}

/** Key Grammar — 1 mã cấu trúc khả dụng để chọn, nguồn cho dropdown ở modal "Sửa câu hỏi". */
export interface KeyGrammarStructureResponse {
  id: string;
  name: string;
  base: boolean;
}

/** Rỗng nếu câu hỏi không phải ESSAY hoặc Khối/chương trình chưa có từ điển Key Grammar (VD Khối 9). */
export function listQuestionKeyGrammarOptions(questionId: number): Promise<KeyGrammarStructureResponse[]> {
  return apiRequest<KeyGrammarStructureResponse[]>(`/questions/${questionId}/key-grammar-options`);
}

/** Bản theo Đề (không lộ questionBankId cho Giáo viên), mirror listQuestionKeyGrammarOptions. */
export function listExamQuestionKeyGrammarOptions(examId: number, questionId: number): Promise<KeyGrammarStructureResponse[]> {
  return apiRequest<KeyGrammarStructureResponse[]>(`/exams/${examId}/questions/${questionId}/key-grammar-options`);
}

export function listQuestions(bankId: number): Promise<QuestionResponse[]> {
  return apiRequest<QuestionResponse[]>(`/question-banks/${bankId}/questions`);
}

/**
 * 1 dòng kết quả tìm kiếm câu hỏi xuyên nhiều ngân hàng/khung chương trình — khớp
 * QuestionSearchItemResponse backend. Bổ sung 2026-10-19 (đã xác nhận với người dùng khi review
 * hiệu năng trang "Ngân hàng câu hỏi") thay cho cách cũ tự tải toàn bộ rồi lọc/phân trang phía
 * client (xem QuestionBankPage.tsx).
 */
export interface QuestionSearchItem {
  question: QuestionResponse;
  bankId: number;
  bankCode: string;
  bankName: string;
  bankLevel: string | null;
  curriculumId: number | null;
  curriculumCode: string | null;
  curriculumName: string | null;
}

export interface QuestionSearchFilter {
  search?: string;
  questionType?: QuestionType | "ALL";
  difficulty?: QuestionDifficulty | "ALL";
  level?: string;
  page: number;
  size: number;
}

export function searchQuestions(filter: QuestionSearchFilter): Promise<Page<QuestionSearchItem>> {
  const qs = new URLSearchParams({ page: String(filter.page), size: String(filter.size) });
  if (filter.search?.trim()) qs.set("search", filter.search.trim());
  if (filter.questionType && filter.questionType !== "ALL") qs.set("questionType", filter.questionType);
  if (filter.difficulty && filter.difficulty !== "ALL") qs.set("difficulty", filter.difficulty);
  if (filter.level && filter.level !== "ALL") qs.set("level", filter.level);
  return apiRequest<Page<QuestionSearchItem>>(`/questions/search?${qs.toString()}`);
}

export interface UpdateQuestionRequest {
  content: string;
  audioUrl?: string;
  imageUrl?: string;
  referencePassage?: string;
  explanation?: string;
  correctAnswerText?: string;
  structuredContent?: QuestionStructuredContent;
  defaultPoints?: number;
  tags?: string[];
  choices?: QuestionChoiceRequest[];
  status?: "ACTIVE" | "ARCHIVED";
  /**
   * Key Grammar (filter 2, bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-22) — 1-3 mã cấu
   * trúc, khớp từ điển đúng Khối/track. Luôn PHẢN ÁNH TOÀN BỘ trạng thái mong muốn (giống content) —
   * null/rỗng = xoá Key Grammar khỏi câu hỏi này. Chỉ áp dụng được khi questionType=ESSAY.
   */
  keyGrammarIds?: string[] | null;
  /** V226 (Nghe ép) — không truyền = giữ nguyên tapescript hiện có; chuỗi rỗng = xoá. */
  tapescript?: string;
}

/**
 * UC-40 (SDD "Bảo vệ khi sửa"): nếu câu hỏi đã có học viên nộp bài
 * (student_answers), backend từ chối sửa content/đáp án đúng
 * (QuestionLockedException — trả 409/400 tuỳ cấu hình) — phải soạn câu hỏi
 * MỚI, câu cũ tự chuyển ARCHIVED. Không sửa được questionType/skill/
 * difficulty/questionBankId (cố định từ lúc tạo).
 */
export function updateQuestion(id: number, request: UpdateQuestionRequest): Promise<QuestionResponse> {
  return apiRequest<QuestionResponse>(`/questions/${id}`, { method: "PUT", body: JSON.stringify(request) });
}

/**
 * Trả về cả `choices[].isCorrect` — CHỈ dành cho GV/quản lý ngân hàng câu hỏi
 * (quyền lms.question-bank.view), dùng để GV tự xem lại đề kèm đáp án trước khi
 * giao. Học viên KHÔNG được gọi endpoint này (đáp án chỉ lộ ra cho học viên
 * qua luồng nộp bài riêng, có kiểm soát show_correct_answers).
 */
export function getQuestion(id: number): Promise<QuestionResponse> {
  return apiRequest<QuestionResponse>(`/questions/${id}`);
}

/**
 * UC-40 Main Flow bước 1: soạn câu hỏi mới vào ngân hàng. Backend hiện thiếu
 * `@Valid` lồng trên field `choices` (CreateQuestionRequest.java) nên thiếu
 * `choiceLabel` sẽ vỡ 500 ở DB thay vì 400 sạch — FE PHẢI tự validate
 * `choiceLabel` không rỗng trước khi gọi, xem ChoiceListEditor trong
 * QuestionEditorForm.tsx.
 */
export function createQuestion(request: CreateQuestionRequest): Promise<QuestionResponse> {
  return apiRequest<QuestionResponse>("/questions", { method: "POST", body: JSON.stringify(request) });
}

/** V75: request theo Đề, backend tự resolve bank nội bộ — không gửi questionBankId. */
export type CreateExamQuestionRequest = Omit<CreateQuestionRequest, "questionBankId">;

export function listExamQuestions(examId: number): Promise<QuestionResponse[]> {
  return apiRequest<QuestionResponse[]>(`/exams/${examId}/questions`);
}

export function getExamQuestion(examId: number, questionId: number): Promise<QuestionResponse> {
  return apiRequest<QuestionResponse>(`/exams/${examId}/questions/${questionId}`);
}

export function createExamQuestion(examId: number, request: CreateExamQuestionRequest): Promise<QuestionResponse> {
  return apiRequest<QuestionResponse>(`/exams/${examId}/questions`, { method: "POST", body: JSON.stringify(request) });
}

export function updateExamQuestion(examId: number, questionId: number, request: UpdateQuestionRequest): Promise<QuestionResponse> {
  return apiRequest<QuestionResponse>(`/exams/${examId}/questions/${questionId}`, { method: "PUT", body: JSON.stringify(request) });
}

/**
 * Soạn "Ô trống"/"Hộp từ vựng" bằng khung CKEditor5 (tab "Soạn tự do (CKEditor5)" ở
 * CreateAndAssignExerciseModal.tsx) — `html` là nội dung ĐÃ CÓ các widget `.q-blank`/`.q-word-bank`
 * (xem admin/src/features/lms/ckeditor/), backend tự sanitize + trích `structuredContent.blanks`
 * theo thứ tự tài liệu (xem Javadoc backend CkeditorWordBankParser). Khác CreateQuestionRequest —
 * KHÔNG có `questionType`/`choices`/`structuredContent` vì backend tự suy ra toàn bộ từ `html`.
 */
export interface CreateCkeditorWordBankQuestionRequest {
  questionBankId: number;
  html: string;
  skill?: QuestionSkill;
  difficulty?: QuestionDifficulty;
  audioUrl?: string;
  imageUrl?: string;
  referencePassage?: string;
  explanation?: string;
  defaultPoints?: number;
  tags?: string[];
  groupKey?: string;
  displayNumberOverride?: number;
  tapescript?: string;
  /**
   * Nhãn số hiển thị TUỲ CHỌN (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-15) — dùng
   * khi 1 câu "chiếm" nhiều ô đánh số liền nhau trong đề gốc (VD "Questions 14 and 15 — Choose TWO
   * letters A-E"). Để trống = hiện số thường như cũ.
   */
  displayNumberLabel?: string;
}

export type CreateExamCkeditorWordBankQuestionRequest = Omit<CreateCkeditorWordBankQuestionRequest, "questionBankId">;

/** Bản generic bank (trang "Ngân hàng câu hỏi" độc lập) — không dùng trong luồng theo Đề. */
export function createCkeditorWordBankQuestion(request: CreateCkeditorWordBankQuestionRequest): Promise<QuestionResponse> {
  return apiRequest<QuestionResponse>("/questions/ckeditor-word-bank", { method: "POST", body: JSON.stringify(request) });
}

/** V75: bản theo Đề, backend tự resolve bank nội bộ — không gửi questionBankId. */
export function createExamCkeditorWordBankQuestion(examId: number, request: CreateExamCkeditorWordBankQuestionRequest): Promise<QuestionResponse> {
  return apiRequest<QuestionResponse>(`/exams/${examId}/questions/ckeditor-word-bank`, { method: "POST", body: JSON.stringify(request) });
}

/**
 * Soạn "Nhóm lựa chọn" (Trắc nghiệm/Nhiều đáp án, suy ra tự động từ số lựa chọn đúng) bằng khung
 * CKEditor5. Khác CreateCkeditorWordBankQuestionRequest — widget "Nhóm lựa chọn" BỊ BÓC khỏi
 * `html` lúc lưu, chuyển thành `choices[]` chuẩn ở backend (xem Javadoc CkeditorChoiceParser).
 */
export type CreateCkeditorChoiceQuestionRequest = CreateCkeditorWordBankQuestionRequest;
export type CreateExamCkeditorChoiceQuestionRequest = CreateExamCkeditorWordBankQuestionRequest;

/** Bản generic bank (trang "Ngân hàng câu hỏi" độc lập) — không dùng trong luồng theo Đề. */
export function createCkeditorChoiceQuestion(request: CreateCkeditorChoiceQuestionRequest): Promise<QuestionResponse> {
  return apiRequest<QuestionResponse>("/questions/ckeditor-choice", { method: "POST", body: JSON.stringify(request) });
}

/** V75: bản theo Đề, backend tự resolve bank nội bộ — không gửi questionBankId. */
export function createExamCkeditorChoiceQuestion(examId: number, request: CreateExamCkeditorChoiceQuestionRequest): Promise<QuestionResponse> {
  return apiRequest<QuestionResponse>(`/exams/${examId}/questions/ckeditor-choice`, { method: "POST", body: JSON.stringify(request) });
}

/**
 * Soạn "Bảng lưới"/"Lựa chọn trong câu" bằng khung CKEditor5 — 1 lần gửi tạo NHIỀU câu trắc nghiệm
 * cùng nhóm (mỗi dòng lưới / mỗi ô chọn 1 câu). `defaultPoints` là điểm của MỖI câu con. Chỉ có bản
 * theo Đề (xem Javadoc backend CreateCkeditorGroupExamQuestionRequest).
 */
export interface CreateExamCkeditorGroupQuestionRequest {
  html: string;
  difficulty?: QuestionDifficulty;
  explanation?: string;
  defaultPoints?: number;
}

export function createExamCkeditorGroupQuestions(examId: number, request: CreateExamCkeditorGroupQuestionRequest): Promise<QuestionResponse[]> {
  return apiRequest<QuestionResponse[]>(`/exams/${examId}/questions/ckeditor-group`, { method: "POST", body: JSON.stringify(request) });
}

/** Bài nhiều phần ngăn bằng đường kẻ ngang — mỗi phần thành câu riêng, chung 1 groupKey (học sinh thấy chung 1 khung). */
export function createExamCkeditorMultipartQuestions(examId: number, request: CreateExamCkeditorGroupQuestionRequest): Promise<QuestionResponse[]> {
  return apiRequest<QuestionResponse[]>(`/exams/${examId}/questions/ckeditor-multipart`, { method: "POST", body: JSON.stringify(request) });
}

/**
 * Soạn "Khối sắp xếp" (SENTENCE_BUILDING) bằng khung CKEditor5. Khác CreateCkeditorWordBankQuestionRequest
 * — widget "Khối sắp xếp" BỊ BÓC khỏi `html` lúc lưu, chuyển thành `structuredContent.chunks[]`/
 * `chunkOrder[]` chuẩn ở backend (xem Javadoc CkeditorChunkParser).
 */
export type CreateCkeditorChunkQuestionRequest = CreateCkeditorWordBankQuestionRequest;
export type CreateExamCkeditorChunkQuestionRequest = CreateExamCkeditorWordBankQuestionRequest;

/** Bản generic bank (trang "Ngân hàng câu hỏi" độc lập) — không dùng trong luồng theo Đề. */
export function createCkeditorChunkQuestion(request: CreateCkeditorChunkQuestionRequest): Promise<QuestionResponse> {
  return apiRequest<QuestionResponse>("/questions/ckeditor-chunk", { method: "POST", body: JSON.stringify(request) });
}

/** V75: bản theo Đề, backend tự resolve bank nội bộ — không gửi questionBankId. */
export function createExamCkeditorChunkQuestion(examId: number, request: CreateExamCkeditorChunkQuestionRequest): Promise<QuestionResponse> {
  return apiRequest<QuestionResponse>(`/exams/${examId}/questions/ckeditor-chunk`, { method: "POST", body: JSON.stringify(request) });
}

/**
 * Soạn "Tự luận" (ESSAY, chấm AI) bằng khung CKEditor5 — bổ sung 2026-11-15, đã xác nhận với người
 * dùng. KHÁC các loại khác ở chỗ `html` KHÔNG cần widget đáp án nào (không có Ô trống/Nhóm lựa
 * chọn/...) — chỉ là đề bài, luồng chấm AI chạy sẵn theo QuestionType.ESSAY (xem Javadoc backend
 * CkeditorEssayParser). Backend TỪ CHỐI nếu phát hiện widget đáp án lẫn trong `html`.
 */
export type CreateCkeditorEssayQuestionRequest = CreateCkeditorWordBankQuestionRequest;
export type CreateExamCkeditorEssayQuestionRequest = CreateExamCkeditorWordBankQuestionRequest;

/** Bản generic bank (trang "Ngân hàng câu hỏi" độc lập) — không dùng trong luồng theo Đề. */
export function createCkeditorEssayQuestion(request: CreateCkeditorEssayQuestionRequest): Promise<QuestionResponse> {
  return apiRequest<QuestionResponse>("/questions/ckeditor-essay", { method: "POST", body: JSON.stringify(request) });
}

/** V75: bản theo Đề, backend tự resolve bank nội bộ — không gửi questionBankId. */
export function createExamCkeditorEssayQuestion(examId: number, request: CreateExamCkeditorEssayQuestionRequest): Promise<QuestionResponse> {
  return apiRequest<QuestionResponse>(`/exams/${examId}/questions/ckeditor-essay`, { method: "POST", body: JSON.stringify(request) });
}

/** Sửa câu hỏi đã tạo bằng CKEditor5 — backend parse lại HTML, giữ nguyên loại câu (không cho đổi loại). */
export interface UpdateCkeditorQuestionRequest {
  html: string;
  explanation?: string;
  defaultPoints?: number;
}

export function updateCkeditorQuestion(questionId: number, request: UpdateCkeditorQuestionRequest): Promise<QuestionResponse> {
  return apiRequest<QuestionResponse>(`/questions/${questionId}/ckeditor`, { method: "PUT", body: JSON.stringify(request) });
}

export function updateExamCkeditorQuestion(examId: number, questionId: number, request: UpdateCkeditorQuestionRequest): Promise<QuestionResponse> {
  return apiRequest<QuestionResponse>(`/exams/${examId}/questions/${questionId}/ckeditor`, { method: "PUT", body: JSON.stringify(request) });
}

// ===================== Soạn đề nhanh: import Excel/Word (UC-40, bổ sung ngoài SDD gốc) =====================

export interface QuestionImportedRow {
  /** null khi đây là kết quả PREVIEW (chưa ghi DB) — xem previewQuestionImport/previewExamQuestionImport. */
  id: number | null;
  content: string;
  defaultPoints: number;
  /**
   * Số thứ tự hiển thị ghi đè (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-10-20, V218) — xem
   * Javadoc backend Question.displayNumberOverride. null = giữ nguyên hành vi tự đếm tuần tự cũ khi gắn
   * vào Bài (xem CreateAndAssignExerciseModal.tsx#handleImportCompleted).
   */
  displayNumberOverride: number | null;
}

/**
 * Bổ sung 2026-10-19 (đã xác nhận với người dùng) — 1 dòng THÔ (nguyên 21 cột, chưa ép kiểu) của file
 * đang xem trước — mirror ParsedQuestionRow backend. Dùng để dựng bảng sửa trực tiếp kiểu Excel:
 * sửa ô nào, dựng lại file .xlsx từ TOÀN BỘ các dòng (buildXlsxTemplateBlob) rồi gửi lại qua preview
 * để validate lại — không tự validate bằng JS (nhiều loại câu hỏi, quy tắc phức tạp, phải đi qua
 * ĐÚNG 1 bộ luật ở backend, xem QuestionImportPanel.tsx).
 */
export interface QuestionImportRowPreview {
  rowNumber: number;
  sheetLabel: string | null;
  kind: string | null;
  difficulty: string | null;
  content: string | null;
  choiceA: string | null;
  choiceB: string | null;
  choiceC: string | null;
  choiceD: string | null;
  choiceE: string | null;
  choiceF: string | null;
  choiceG: string | null;
  choiceH: string | null;
  choiceI: string | null;
  choiceJ: string | null;
  correctAnswer: string | null;
  audioUrl: string | null;
  imageUrl: string | null;
  referencePassage: string | null;
  defaultPoints: string | null;
  explanation: string | null;
  tags: string | null;
  instruction: string | null;
  // Bổ sung 2026-10-19 (đã xác nhận với người dùng) — cột "Kỹ năng" tường minh, xem Javadoc backend
  // QuestionRowParser.ParsedQuestionRow#skill.
  skill: string | null;
  // Bổ sung 2026-10-20 (đã xác nhận với người dùng) — "Số thứ tự hiển thị ghi đè", xem Javadoc backend
  // QuestionRowParser.ParsedQuestionRow#displayNumberOverride.
  displayNumberOverride: string | null;
  valid: boolean;
  error: string | null;
}

export interface QuestionImportResponse {
  /** null khi status="PREVIEW" (chưa tạo ImportJob, chưa ghi DB) — xem Javadoc QuestionImportService#previewImport. */
  id: number | null;
  sourceFileName: string;
  totalRows: number | null;
  successRows: number;
  failedRows: number;
  /** "PREVIEW" (bổ sung 2026-10-19) = mới xem trước, chưa bấm "Xác nhận lưu" — còn lại như cũ (COMPLETED/PARTIAL_SUCCESS/FAILED). */
  status: string;
  errorSummary: { row: number; reason: string }[];
  createdQuestions: QuestionImportedRow[];
  /** Chỉ có dữ liệu khi status="PREVIEW" — rỗng ở kết quả ghi DB thật. */
  rowPreviews: QuestionImportRowPreview[];
}

/**
 * UC-40 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-07-30):
 * soạn đề nhanh — nhập hàng loạt câu hỏi vào 1 ngân hàng qua file .xlsx
 * hoặc .docx theo mẫu cứng (xem QuestionImportService — đúng 5 loại UI mà
 * QuestionEditorForm hỗ trợ, KHÔNG dùng AI/OCR nhận diện tự do).
 */
/**
 * Bổ sung 2026-08-28 (đã xác nhận với người dùng) — {@code defaultKind}: khớp thói quen thật "1 Ex
 * chỉ 1 loại câu hỏi" nên cả file thường cùng 1 giá trị — GV chọn 1 lần ở panel Import thay vì gõ lại
 * cột "Loại câu hỏi" ở MỌI dòng. Dòng nào tự ghi giá trị riêng vẫn ưu tiên giá trị đó (xem
 * QuestionImportService.resolveKind() phía backend).
 */
export function importQuestions(bankId: number, file: File, defaultKind?: string): Promise<QuestionImportResponse> {
  const formData = new FormData();
  formData.append("file", file);
  if (defaultKind) formData.append("defaultKind", defaultKind);
  return apiRequest<QuestionImportResponse>(`/question-banks/${bankId}/questions/import`, { method: "POST", body: formData });
}

export function importExamQuestions(examId: number, file: File, defaultKind?: string): Promise<QuestionImportResponse> {
  const formData = new FormData();
  formData.append("file", file);
  if (defaultKind) formData.append("defaultKind", defaultKind);
  return apiRequest<QuestionImportResponse>(`/exams/${examId}/questions/import`, { method: "POST", body: formData });
}

/**
 * Bổ sung 2026-10-19 (đã xác nhận với người dùng khi review UX import) — xem trước TRƯỚC KHI ghi
 * DB: parse + validate, trả về CHÍNH XÁC cùng shape QuestionImportResponse (status="PREVIEW",
 * id=null, mỗi createdQuestions[].id=null vì chưa tạo) để FE hiện bảng xem trước, chờ GV bấm "Xác
 * nhận lưu" (gọi importQuestions ở trên) mới thực sự ghi DB — xem QuestionImportPanel.tsx.
 */
export function previewQuestionImport(bankId: number, file: File, defaultKind?: string): Promise<QuestionImportResponse> {
  const formData = new FormData();
  formData.append("file", file);
  if (defaultKind) formData.append("defaultKind", defaultKind);
  return apiRequest<QuestionImportResponse>(`/question-banks/${bankId}/questions/import/preview`, { method: "POST", body: formData });
}

/** Mirror previewQuestionImport cho luồng "Soạn Bài mới" theo Đề. */
export function previewExamQuestionImport(examId: number, file: File, defaultKind?: string): Promise<QuestionImportResponse> {
  const formData = new FormData();
  formData.append("file", file);
  if (defaultKind) formData.append("defaultKind", defaultKind);
  return apiRequest<QuestionImportResponse>(`/exams/${examId}/questions/import/preview`, { method: "POST", body: formData });
}

/**
 * File mẫu Word generic legacy. `defaultKind` (bổ sung 2026-08-28, đã xác nhận với người dùng) — khi
 * GV đã chọn "Loại câu hỏi mặc định" ở panel Import, chỉ in đúng 1 ví dụ khớp loại đó thay vì cả bảng
 * tra cứu 12 loại (khớp thói quen "1 Ex chỉ 1 loại câu hỏi").
 */
export function downloadQuestionImportWordTemplate(defaultKind?: string): Promise<Blob> {
  const query = defaultKind ? `?defaultKind=${encodeURIComponent(defaultKind)}` : "";
  return apiRequestBlob(`/question-imports/template.docx${query}`);
}

/**
 * V75: File mẫu Word cho luồng Giáo viên theo Đề.
 *
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-26 — `skillCategory`/`teacherType` optional,
 * lọc template chỉ còn block khớp Nhóm kỹ năng của Bài đang soạn (bỏ trống = in đủ tất cả, mirror
 * hành vi backend QuestionImportService.buildWordTemplate). `defaultKind` (bổ sung 2026-08-28) ưu
 * tiên cao hơn — GV đã chọn 1 loại cụ thể thì chỉ in đúng 1 ví dụ loại đó.
 */
export function downloadExamQuestionImportWordTemplate(skillCategory?: string, teacherType?: string, defaultKind?: string): Promise<Blob> {
  const params = new URLSearchParams();
  if (skillCategory) params.set("skillCategory", skillCategory);
  if (teacherType) params.set("teacherType", teacherType);
  if (defaultKind) params.set("defaultKind", defaultKind);
  const query = params.toString();
  return apiRequestBlob(`/exams/question-imports/template.docx${query ? `?${query}` : ""}`);
}

// ===================== Kho đề (Exam) — "Đề" cha, VD: IELTS Grade 6 =====================
// Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-07-30: tái cấu trúc UC-40 thành 2 cấp
// Đề (Exam)/Bài (Exercise). Đề gán 1 khung chương trình CHỈ để lọc/tìm kiếm trong Kho đề, gán được
// NHIỀU lớp (exam_class_assignments) — đây mới là điều kiện hiển thị DUY NHẤT cho học sinh xem/làm
// được các Bài thuộc Đề. Xem ExamService.java.

/** V74, đã xác nhận với người dùng 2026-08-04: Đề dành cho GV Việt Nam hay GV nước ngoài — dùng lọc khi giao bài. */
export type ExamTeacherType = "VIETNAMESE" | "FOREIGN";

/** V74, đã xác nhận với người dùng 2026-08-04: "Loại đề" — độc lập với ExerciseType, không thay thế. */
export type ExamType = "REVIEW" | "HOMEWORK";

export interface CreateExamRequest {
  code: string;
  title: string;
  curriculumId: number;
  teacherType: ExamTeacherType;
  examType: ExamType;
  /** V144 — Lesson thuộc Sub Topic nào trong mục lục sách (Sách/Khối -> Unit -> Sub Topic -> Lesson). Bỏ trống = chưa phân loại vào cấu trúc mới. */
  subTopicId?: number;
}

export interface UpdateExamRequest {
  title: string;
  teacherType: ExamTeacherType;
  examType: ExamType;
  subTopicId?: number;
}

export interface ExamResponse {
  id: number;
  uuid: string;
  code: string;
  title: string;
  curriculumId: number;
  curriculumCode: string;
  createdBy: number;
  teacherType: ExamTeacherType;
  examType: ExamType;
  questionBankId: number;
  subTopicId: number | null;
  subTopicTitle: string | null;
  /** Bổ sung 2026-09-04 — tên Unit chứa subTopic này (VD "UNIT 1: MY NEW SCHOOL"), phân biệt Lesson trùng tên giữa các Unit/SubTopic khác nhau. */
  unitTitle: string | null;
}

// ===================== V148: Curriculum (chương trình+khối) -> Sách -> Unit -> Sub Topic -> Lesson -> Bài =====================
// Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-24 — Curriculum (chương trình+khối, VD
// "IELTS Grade 6") đã có sẵn (track/gradeLevel); thêm Sách/Unit/SubTopic làm 3 cấp điều hướng mới phía
// trên Lesson (Exam). V148: Unit trước đó (V144) gắn thẳng Curriculum — đổi sang gắn Sách vì "Khung
// chương trình" chỉ là khung, không phải nơi tạo Unit trực tiếp (phản hồi người dùng 2026-08-24).

export interface BookResponse {
  id: number;
  curriculumId: number;
  title: string;
  displayOrder: number;
}

export interface CreateBookRequest {
  title: string;
  displayOrder?: number;
}

export interface UnitResponse {
  id: number;
  bookId: number;
  title: string;
  displayOrder: number;
}

export interface CreateUnitRequest {
  title: string;
  displayOrder?: number;
}

export interface SubTopicResponse {
  id: number;
  unitId: number;
  title: string;
  displayOrder: number;
}

export interface CreateSubTopicRequest {
  title: string;
  displayOrder?: number;
}

export function listBooks(curriculumId: number): Promise<BookResponse[]> {
  return apiRequest<BookResponse[]>(`/curriculums/${curriculumId}/books`);
}

export function createBook(curriculumId: number, request: CreateBookRequest): Promise<BookResponse> {
  return apiRequest<BookResponse>(`/curriculums/${curriculumId}/books`, { method: "POST", body: JSON.stringify(request) });
}

export function listUnits(bookId: number): Promise<UnitResponse[]> {
  return apiRequest<UnitResponse[]>(`/books/${bookId}/units`);
}

export function createUnit(bookId: number, request: CreateUnitRequest): Promise<UnitResponse> {
  return apiRequest<UnitResponse>(`/books/${bookId}/units`, { method: "POST", body: JSON.stringify(request) });
}

export function listSubTopics(unitId: number): Promise<SubTopicResponse[]> {
  return apiRequest<SubTopicResponse[]>(`/units/${unitId}/sub-topics`);
}

export function createSubTopic(unitId: number, request: CreateSubTopicRequest): Promise<SubTopicResponse> {
  return apiRequest<SubTopicResponse>(`/units/${unitId}/sub-topics`, { method: "POST", body: JSON.stringify(request) });
}

// Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-26 — sửa/xóa Sách/Unit/Sub Topic. Xóa BE tự
// chặn (400) nếu còn cấp con (Sách còn Unit / Unit còn Sub Topic) hoặc Sub Topic đang bị 1 Đề/Bộ video
// tham chiếu — lỗi hiện thẳng ra (err.message), không tự kiểm tra trước ở FE.

export interface UpdateBookRequest {
  title: string;
  displayOrder?: number;
}

export function updateBook(id: number, request: UpdateBookRequest): Promise<BookResponse> {
  return apiRequest<BookResponse>(`/books/${id}`, { method: "PUT", body: JSON.stringify(request) });
}

export function deleteBook(id: number): Promise<void> {
  return apiRequest<void>(`/books/${id}`, { method: "DELETE" });
}

export interface UpdateUnitRequest {
  title: string;
  displayOrder?: number;
}

export function updateUnit(id: number, request: UpdateUnitRequest): Promise<UnitResponse> {
  return apiRequest<UnitResponse>(`/units/${id}`, { method: "PUT", body: JSON.stringify(request) });
}

export function deleteUnit(id: number): Promise<void> {
  return apiRequest<void>(`/units/${id}`, { method: "DELETE" });
}

export interface UpdateSubTopicRequest {
  title: string;
  displayOrder?: number;
}

export function updateSubTopic(id: number, request: UpdateSubTopicRequest): Promise<SubTopicResponse> {
  return apiRequest<SubTopicResponse>(`/sub-topics/${id}`, { method: "PUT", body: JSON.stringify(request) });
}

export function deleteSubTopic(id: number): Promise<void> {
  return apiRequest<void>(`/sub-topics/${id}`, { method: "DELETE" });
}

/**
 * UC-72 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-13) —
 * import Excel nhanh mục lục Sách/Unit/Sub Topic/Lesson (Đề)/Bài vào 1
 * khung chương trình, thay vì tạo tay từng cấp. teacherType/examType áp
 * dụng cho mọi Đề MỚI tạo trong file; exerciseType/totalPoints áp dụng
 * cho mọi Bài MỚI tạo — Đề/Bài đã có sẵn đúng mã giữ nguyên giá trị cũ.
 */
export interface BookCatalogImportResponse {
  id: number;
  sourceFileName: string;
  totalRows: number | null;
  successRows: number;
  failedRows: number;
  status: string;
  errorSummary: { row: number; reason: string }[];
}

export function importBookCatalog(
  curriculumId: number,
  file: File,
  teacherType: ExamTeacherType,
  examType: ExamType,
  totalPoints: number
): Promise<BookCatalogImportResponse> {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("teacherType", teacherType);
  formData.append("examType", examType);
  // Mirror CreateAndAssignExerciseModal — FE luôn tạo Bài kiểu ASSIGNED (SELF_PRACTICE không còn được
  // chọn thủ công ở bất kỳ màn nào khác từ V66, xem Javadoc CreateExerciseRequest).
  formData.append("exerciseType", "ASSIGNED");
  formData.append("totalPoints", String(totalPoints));
  return apiRequest<BookCatalogImportResponse>(`/curriculums/${curriculumId}/book-catalog-imports`, {
    method: "POST",
    body: formData
  });
}

export function createExam(request: CreateExamRequest): Promise<ExamResponse> {
  return apiRequest<ExamResponse>("/exams", { method: "POST", body: JSON.stringify(request) });
}

export function updateExam(id: number, request: UpdateExamRequest): Promise<ExamResponse> {
  return apiRequest<ExamResponse>(`/exams/${id}`, { method: "PUT", body: JSON.stringify(request) });
}

export function getExam(id: number): Promise<ExamResponse> {
  return apiRequest<ExamResponse>(`/exams/${id}`);
}

/** Bỏ trống curriculumId/teacherType để không lọc theo tiêu chí đó. */
export function listExams(curriculumId?: number, teacherType?: ExamTeacherType): Promise<ExamResponse[]> {
  const params = new URLSearchParams();
  if (curriculumId) params.set("curriculumId", String(curriculumId));
  if (teacherType) params.set("teacherType", teacherType);
  const query = params.toString() ? `?${params.toString()}` : "";
  return apiRequest<ExamResponse[]>(`/exams${query}`);
}

export function listExercisesByExam(examId: number): Promise<ExerciseResponse[]> {
  return apiRequest<ExerciseResponse[]>(`/exams/${examId}/exercises`);
}

export function assignExamToClass(examId: number, classId: number): Promise<void> {
  return apiRequest<void>(`/exams/${examId}/classes/${classId}`, { method: "POST" });
}

export function unassignExamFromClass(examId: number, classId: number): Promise<void> {
  return apiRequest<void>(`/exams/${examId}/classes/${classId}`, { method: "DELETE" });
}

export function listExamAssignedClasses(examId: number): Promise<ClassResponse[]> {
  return apiRequest<ClassResponse[]>(`/exams/${examId}/classes`);
}

/** V80 — "Xóa Đề" (soft-delete), chỉ xóa được khi mọi Bài thuộc Đề đã lưu trữ (xem deleteExercise). */
export function deleteExam(id: number): Promise<void> {
  return apiRequest<void>(`/exams/${id}`, { method: "DELETE" });
}

// ===================== Bài (Exercise) — UC-40 bước 2-4, thuộc 1 Đề (Exam) =====================

/**
 * FE chỉ dùng các giá trị đúng phạm vi UC-40 (SDD có thêm MOCK_TEST/SKILL_PRACTICE thuộc UC khác,
 * không đưa vào đây). REFLEX_VIDEO (V77, đã rollback ở V79 — bổ sung ngoài SDD gốc, đã xác nhận với
 * người dùng 2026-08-04): Video phản xạ không còn bọc trong Exercise nữa — giao lớp trực tiếp ở Kho
 * Video Ôn tập, y hệt Video kết nối.
 */
export type ExerciseType = "SELF_PRACTICE" | "ASSIGNED";

/**
 * V136 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-21) — nhóm kỹ năng của Bài, ĐỘC LẬP
 * với ExerciseType (cơ chế giao bài) và Exam.examType (mục đích sử dụng) — không thay thế field nào.
 * Cố định từ lúc tạo (không sửa được qua UpdateExerciseRequest). undefined/null = chưa phân loại (dữ
 * liệu cũ). Dùng để lọc dropdown "chọn đề Reading/Writing" ở Nhận xét học viên (UC-21).
 */
export type ExerciseSkillCategory = "READING" | "WRITING" | "VOCAB_GRAMMAR" | "LISTENING";

export interface CreateExerciseRequest {
  code: string;
  title: string;
  examId: number;
  subjectId?: number;
  exerciseType: ExerciseType;
  totalPoints: number;
  timeLimitMinutes?: number;
  allowRetake: boolean;
  maxAttempts?: number;
  showCorrectAnswers: boolean;
  /** V89/V100 — không truyền = dùng mặc định hệ thống (70%, exercises.pass_threshold_percent). */
  passThresholdPercent?: number;
  skillCategory?: ExerciseSkillCategory;
  /** V226 (Nghe ép, đã xác nhận với người dùng 2026-11-09) — chỉ hợp lệ khi skillCategory=LISTENING, cố định từ lúc tạo. */
  forcedListening?: boolean;
  /** V226 — số lượt chưa đạt của 1 bài tập con để mở tapescript câu sai đầu tiên (mặc định 3). */
  tapescriptFirstUnlockAttempts?: number;
  /** V226 — cứ thêm bấy nhiêu lượt chưa đạt thì mở thêm 1 câu (mặc định 2). */
  tapescriptUnlockStep?: number;
}

export interface ExerciseResponse {
  id: number;
  /** V65 — dùng để dán trực tiếp vào Excel BTVN thay cho chọn dropdown khi danh sách quá dài. */
  uuid: string;
  code: string;
  title: string;
  examId: number;
  /** Denormalize từ Đề cha — render nhãn "Mã Đề - Tên bài" không cần round-trip thêm. */
  examCode: string;
  examTitle: string;
  /** Denormalize từ Exam.teacherType (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-05) — dùng để lọc dropdown BTVN buổi sau ở Nhận xét học viên theo loại giáo viên. */
  examTeacherType: ExamTeacherType;
  subjectId: number | null;
  exerciseType: ExerciseType;
  /** V136 — null = chưa phân loại (dữ liệu cũ). */
  skillCategory: ExerciseSkillCategory | null;
  totalPoints: number;
  timeLimitMinutes: number | null;
  allowRetake: boolean;
  maxAttempts: number | null;
  showCorrectAnswers: boolean;
  /** V89/V100 — ngưỡng % để tính đạt/chưa đạt (exercises.pass_threshold_percent), mặc định 70. */
  passThresholdPercent: number;
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  createdBy: number;
  /** true nếu đề có ít nhất 1 câu ESSAY/SPEAKING — cần chấm tay ở UC-41 sau khi học sinh nộp. */
  hasEssayOrSpeaking: boolean;
  /** V226 (Nghe ép) — Bài chia thành các bài tập con (ExerciseSectionResponse), xem listExerciseSections. */
  forcedListening: boolean;
  tapescriptFirstUnlockAttempts: number;
  tapescriptUnlockStep: number;
}

export function createExercise(request: CreateExerciseRequest): Promise<ExerciseResponse> {
  return apiRequest<ExerciseResponse>("/exercises", { method: "POST", body: JSON.stringify(request) });
}

/** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-04 — sửa lại thông tin 1 Bài đã soạn (không sửa được code/examId/exerciseType). */
export interface UpdateExerciseRequest {
  title: string;
  subjectId?: number;
  totalPoints: number;
  allowRetake: boolean;
  maxAttempts?: number;
  showCorrectAnswers: boolean;
  /** V89/V100 — không truyền = giữ nguyên giá trị hiện tại (backend chỉ ghi đè khi có giá trị). */
  passThresholdPercent?: number;
  /**
   * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-10 — cho sửa Nhóm kỹ năng SAU khi tạo,
   * nhưng backend CHỈ chấp nhận khi Bài chưa có câu hỏi nào (báo lỗi 400 nếu đã có câu hỏi mà đổi giá
   * trị khác hiện tại). Không truyền = giữ nguyên.
   */
  skillCategory?: ExerciseSkillCategory;
  /** V226 (Nghe ép) — không truyền = giữ nguyên; chỉ có nghĩa với Bài forcedListening. */
  tapescriptFirstUnlockAttempts?: number;
  tapescriptUnlockStep?: number;
}

export function updateExercise(id: number, request: UpdateExerciseRequest): Promise<ExerciseResponse> {
  return apiRequest<ExerciseResponse>(`/exercises/${id}`, { method: "PUT", body: JSON.stringify(request) });
}

/** V80 — "Xóa Bài" = lưu trữ (status=ARCHIVED), ẩn khỏi Kho đề nhưng không xóa cứng. */
export function deleteExercise(id: number): Promise<void> {
  return apiRequest<void>(`/exercises/${id}`, { method: "DELETE" });
}

export function getExercise(id: number): Promise<ExerciseResponse> {
  return apiRequest<ExerciseResponse>(`/exercises/${id}`);
}

/** V65 — Publish giờ chỉ đánh dấu đề "đủ điều kiện dùng làm nguồn", không còn giao lớp (xem Javadoc ExerciseService). */
export function publishExercise(id: number): Promise<ExerciseResponse> {
  return apiRequest<ExerciseResponse>(`/exercises/${id}/publish`, { method: "POST" });
}

export interface AddExerciseQuestionRequest {
  questionId: number;
  displayOrder: number;
  points: number;
  /** V226 (Nghe ép) — bắt buộc với Bài forcedListening, phải bỏ trống với Bài thường. */
  sectionId?: number;
  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — xem Javadoc ExerciseQuestionResponse.partLabel. */
  partLabel?: string;
}

/** V226 (Nghe ép) — kết quả import Excel riêng; có errors thì KHÔNG tạo gì (mỗi lỗi ghi số dòng). */
export interface ForcedListeningImportResponse {
  createdSections: number;
  createdQuestions: number;
  errors: string[];
}

export function importForcedListening(exerciseId: number, file: File): Promise<ForcedListeningImportResponse> {
  const formData = new FormData();
  formData.append("file", file);
  return apiRequest<ForcedListeningImportResponse>(`/exercises/${exerciseId}/forced-listening/import`, { method: "POST", body: formData });
}

// ===================== Nghe ép: bài tập con (V226, bổ sung ngoài SDD gốc, xác nhận 2026-11-09) =====================

export interface ExerciseSectionResponse {
  id: number;
  exerciseId: number;
  title: string;
  displayOrder: number;
  /** null = dùng mức cần đạt của Bài. */
  passThresholdPercent: number | null;
  effectivePassThresholdPercent: number;
  questionCount: number;
}

export interface ExerciseSectionRequest {
  title: string;
  displayOrder?: number;
  /** 0.01-100, bỏ trống = dùng mức của Bài. */
  passThresholdPercent?: number;
}

export function listExerciseSections(exerciseId: number): Promise<ExerciseSectionResponse[]> {
  return apiRequest<ExerciseSectionResponse[]>(`/exercises/${exerciseId}/sections`);
}

/** Chỉ tạo/sửa/xoá được khi Bài còn DRAFT (backend tự chặn 400). Tối đa 12 bài tập con/Bài. */
export function createExerciseSection(exerciseId: number, request: ExerciseSectionRequest): Promise<ExerciseSectionResponse> {
  return apiRequest<ExerciseSectionResponse>(`/exercises/${exerciseId}/sections`, { method: "POST", body: JSON.stringify(request) });
}

export function updateExerciseSection(exerciseId: number, sectionId: number, request: ExerciseSectionRequest): Promise<ExerciseSectionResponse> {
  return apiRequest<ExerciseSectionResponse>(`/exercises/${exerciseId}/sections/${sectionId}`, { method: "PUT", body: JSON.stringify(request) });
}

/** Chỉ xoá được bài tập con đã hết câu hỏi. */
export function deleteExerciseSection(exerciseId: number, sectionId: number): Promise<void> {
  return apiRequest<void>(`/exercises/${exerciseId}/sections/${sectionId}`, { method: "DELETE" });
}

/** Khớp backend ExerciseQuestionChoiceResponse — KHÔNG kèm isCorrect (endpoint dùng chung với học sinh, xem Javadoc backend). */
export interface ExerciseQuestionChoiceResponse {
  id: number;
  choiceLabel: string;
  content: string;
  /** V143 — ảnh riêng cho lựa chọn (câu hỏi Listening dạng chọn đáp án bằng hình), NULL = đáp án chữ. */
  imageUrl: string | null;
  displayOrder: number;
}

export interface ExerciseQuestionResponse {
  id: number;
  exerciseId: number;
  questionId: number;
  questionType: QuestionType;
  questionContent: string;
  displayOrder: number;
  points: number;
  /**
   * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-06 — trước đây thiếu field này trong
   * type khai báo dù backend luôn trả kèm choices, khiến GV không tra được đáp án học sinh đã chọn
   * (chỉ thấy raw choice id) ở màn "Chi tiết kết quả" — xem AssignmentStatsDetailPage.tsx.
   */
  choices: ExerciseQuestionChoiceResponse[];
  skill: QuestionSkill | null;
  audioUrl: string | null;
  referencePassage: string | null;
  structuredContent: QuestionStructuredContent | null;
  groupKey: string | null;
  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-03 — ảnh minh họa (ESSAY/WORD_BANK/SENTENCE_BUILDING), backend luôn trả kèm nhưng type khai báo trước đây thiếu field này (mirror portal/src/features/portal/api.ts). */
  imageUrl: string | null;
  /** V226 (Nghe ép) — bài tập con chứa câu này, null với Bài thường. */
  sectionId: number | null;
  /** Nhãn số hiển thị TUỲ CHỌN (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-15) — VD
   * "14-15" khi 1 câu chiếm nhiều ô đánh số liền nhau trong đề gốc. null = hiện số thường. */
  displayNumberLabel: string | null;
  /** Chỉ có ở MULTIPLE_ANSWER: số lượng đáp án đúng — xem Javadoc backend
   * ExerciseQuestionResponse#multipleAnswerRequiredCount (mirror portal/src/features/portal/api.ts). */
  multipleAnswerRequiredCount: number | null;
  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — nhãn "Phần A/B..." trong Bài này;
   * MỌI câu cùng 1 Phần mang CHUNG giá trị, null = không thuộc Phần nào (hiển thị phẳng như trước). */
  partLabel: string | null;
}

export function addExerciseQuestion(exerciseId: number, request: AddExerciseQuestionRequest): Promise<ExerciseQuestionResponse> {
  return apiRequest<ExerciseQuestionResponse>(`/exercises/${exerciseId}/questions`, { method: "POST", body: JSON.stringify(request) });
}

export function listExerciseQuestions(exerciseId: number): Promise<ExerciseQuestionResponse[]> {
  return apiRequest<ExerciseQuestionResponse[]>(`/exercises/${exerciseId}/questions`);
}

/** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-07-31 — chỉ gỡ được khi Bài còn DRAFT (backend tự chặn 400 nếu đã Publish). */
/**
 * Xuất Excel toàn bộ câu hỏi của 1 Bài (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-10-03) —
 * đúng định dạng file mẫu import nên import lại được, xem Javadoc ExerciseQuestionExportService (BE).
 */
export function exportExerciseQuestions(exerciseId: number): Promise<Blob> {
  return apiRequestBlob(`/exercises/${exerciseId}/questions/export.xlsx`);
}

export function removeExerciseQuestion(exerciseId: number, exerciseQuestionId: number): Promise<void> {
  return apiRequest<void>(`/exercises/${exerciseId}/questions/${exerciseQuestionId}`, { method: "DELETE" });
}

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-10-19 — gỡ nhiều câu hỏi khỏi Bài cùng 1 lần
 * gọi (trước đây phải gọi removeExerciseQuestion lặp lại từng câu, chậm khi cần dọn nhiều câu). Chỉ gỡ
 * được khi Bài còn DRAFT, giống removeExerciseQuestion.
 */
export function removeExerciseQuestions(exerciseId: number, exerciseQuestionIds: number[]): Promise<void> {
  return apiRequest<void>(`/exercises/${exerciseId}/questions`, {
    method: "DELETE",
    body: JSON.stringify({ exerciseQuestionIds })
  });
}

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-17 — gộp N câu (Question.id, KHÔNG phải
 * exerciseQuestionId) đứng riêng trong Bài thành 1 nhóm "bài nhiều phần" (groupKey "multipart-...") để
 * dùng được "Sửa cả khung". Chỉ gộp được khi Bài còn DRAFT, không câu nào đã có học sinh làm.
 */
export function mergeQuestionsIntoMultipartGroup(exerciseId: number, questionIds: number[]): Promise<QuestionResponse[]> {
  return apiRequest<QuestionResponse[]>(`/exercises/${exerciseId}/questions/merge-multipart`, {
    method: "POST",
    body: JSON.stringify({ questionIds })
  });
}

/**
 * Fix bug thật 2026-11-18, đã xác nhận với người dùng — thay thế hoàn toàn cách cũ "gỡ N câu cũ +
 * gắn M câu mới" bằng N+M lệnh gọi rời rạc (removeExerciseQuestions + addExerciseQuestion lặp, xem
 * ExerciseAssignPage.tsx#handleGroupUpdated cũ) — 1 lệnh giữa chừng lỗi (thường do vượt tổng điểm Bài)
 * để lại trạng thái dở dang, và lần sửa SAU lại gỡ nhầm id đã mất nên kẹt vĩnh viễn. Gọi endpoint
 * atomic này ngay sau khi nội dung "Sửa cả khung" lưu thành công — không cần truyền id câu cũ nào.
 *
 * Fix bug thật 2026-11-27 (đã xác nhận với người dùng qua ảnh chụp) — khi "Sửa cả khung" gộp về ĐÚNG
 * 1 câu, backend tự bỏ groupKey của câu kết quả (xem Javadoc ExamQuestionService#updateCkeditorMultipartQuestions),
 * nên endpoint này không còn tự tra lại được câu mới theo groupKey cũ nữa — bắt buộc truyền thẳng
 * `newQuestionIds` (lấy từ kết quả Lưu vừa trả về, xem handleGroupUpdated).
 */
export function reattachExerciseQuestionGroup(
  exerciseId: number,
  groupKey: string,
  newQuestionIds: number[]
): Promise<ExerciseQuestionResponse[]> {
  return apiRequest<ExerciseQuestionResponse[]>(`/exercises/${exerciseId}/questions/groups/${encodeURIComponent(groupKey)}/reattach`, {
    method: "POST",
    body: JSON.stringify(newQuestionIds)
  });
}

/** "Sửa cả khung" — lấy lại N câu của 1 nhóm bài nhiều phần để mở CKE. 404/400 nếu groupKey không hợp lệ hoặc không thuộc đề này. */
export function loadExamCkeditorMultipartGroup(examId: number, groupKey: string): Promise<QuestionResponse[]> {
  return apiRequest<QuestionResponse[]>(`/exams/${examId}/questions/groups/${encodeURIComponent(groupKey)}/ckeditor-multipart`);
}

/** "Sửa cả khung" — lưu trữ N câu cũ, tạo lại M câu mới từ HTML vừa sửa, dùng lại đúng groupKey. 400 nếu có câu đã có học sinh làm. */
export function updateExamCkeditorMultipartQuestions(
  examId: number,
  groupKey: string,
  request: CreateExamCkeditorGroupQuestionRequest
): Promise<QuestionResponse[]> {
  return apiRequest<QuestionResponse[]>(`/exams/${examId}/questions/groups/${encodeURIComponent(groupKey)}/ckeditor-multipart`, {
    method: "PUT",
    body: JSON.stringify(request)
  });
}

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-18 — sửa điểm 1 câu hỏi đã gắn vào Bài.
 * Chỉ sửa được khi Bài còn DRAFT; backend chặn nếu tổng điểm vượt quá exercise.totalPoints.
 */
export function updateExerciseQuestionPoints(exerciseId: number, exerciseQuestionId: number, points: number): Promise<ExerciseQuestionResponse> {
  return apiRequest<ExerciseQuestionResponse>(`/exercises/${exerciseId}/questions/${exerciseQuestionId}/points`, {
    method: "PUT",
    body: JSON.stringify({ points })
  });
}

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — gán/gỡ nhãn "Phần A/B..." cho N câu đã
 * chọn trong 1 Bài (xem Javadoc ExerciseQuestionResponse.partLabel). `partLabel` null/rỗng = gỡ khỏi
 * Phần. KHÔNG giới hạn theo trạng thái Bài (khác updateExerciseQuestionPoints/mergeQuestionsIntoMultipartGroup).
 */
export function assignExerciseQuestionsToPart(
  exerciseId: number,
  exerciseQuestionIds: number[],
  partLabel: string | null
): Promise<ExerciseQuestionResponse[]> {
  return apiRequest<ExerciseQuestionResponse[]>(`/exercises/${exerciseId}/questions/part-label`, {
    method: "PUT",
    body: JSON.stringify({ exerciseQuestionIds, partLabel })
  });
}

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — tách 1 câu WORD_BANK đã gộp nhiều ô
 * (VD do migration gộp FILL_IN_BLANK) thành lại N câu WORD_BANK 1-ô riêng biệt, giữ nguyên vị trí/điểm
 * (chia đều)/Phần trong Bài. Backend tự báo lỗi nếu câu chỉ có 1 ô (không cần tách) hoặc đã có học sinh
 * làm (khoá an toàn) — xem Javadoc ExerciseService#splitMergedWordBankQuestion.
 */
export function splitMergedWordBankQuestion(exerciseId: number, exerciseQuestionId: number): Promise<QuestionResponse[]> {
  return apiRequest<QuestionResponse[]>(`/exercises/${exerciseId}/questions/${exerciseQuestionId}/split-word-bank`, {
    method: "POST"
  });
}

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — ngược lại splitMergedWordBankQuestion:
 * gộp N câu WORD_BANK 1-ô đã chọn (đứng riêng, không groupKey, chỉ dùng trong đúng Bài này) thành 1 câu
 * WORD_BANK N-ô duy nhất. Dùng khi cần 1 "Hộp từ vựng" dùng chung hiện đúng 1 lần cho cả nhóm.
 */
export function mergeWordBankQuestionsIntoOne(exerciseId: number, exerciseQuestionIds: number[]): Promise<QuestionResponse> {
  return apiRequest<QuestionResponse>(`/exercises/${exerciseId}/questions/merge-word-bank`, {
    method: "POST",
    body: JSON.stringify({ exerciseQuestionIds })
  });
}

/**
 * V65 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-07-30): giao đề không còn thao tác
 * riêng ở "Soạn & Giao đề" nữa — id (bản giao) tự động phát sinh khi Giáo viên chọn 1 Exercise làm
 * "BTVN Ngữ pháp buổi sau" ở Nhận xét học viên. Bổ sung 2026-09-12 (đã xác nhận với người dùng) —
 * lựa chọn này chuyển sang academic/api.ts ApplyClassHomeworkRequest.grammarExamId (nút "Áp dụng cho
 * cả lớp", tách khỏi CreateStudentCommentRequest). Interface/hàm dưới đây CHỈ còn dùng để GV xem lại
 * bản giao đã phát sinh (lịch sử) hoặc để DailyCommentPanel tra ngược "bản giao này ứng với Exercise
 * nào" khi tải lại 1 comment đã chọn sẵn — trước đây không còn cách nào tạo bản giao thủ công từ FE
 * (endpoint POST .../assign cũ đã bị xóa bên BE ở V65). Bổ sung ngoài SDD gốc, đã xác nhận với người
 * dùng 2026-09-19 — thêm lại 1 đường "gán nhanh" khác (quickAssignExerciseToClass bên dưới, path khác
 * hẳn endpoint cũ), không phục hồi endpoint cũ.
 */
export interface ExerciseAssignmentResponse {
  id: number;
  uuid: string;
  exerciseId: number;
  exerciseTitle: string;
  exerciseCode: string;
  classId: number;
  assignedBy: number;
  availableFrom: string;
  dueAt: string | null;
  lateSubmissionAllowed: boolean;
  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-13 — hạn chót nộp muộn cụ thể (null = không giới hạn). */
  lateSubmissionDeadline: string | null;
  latePenaltyPercent: number | null;
  targetStudentIds: number[] | null;
  status: "ACTIVE" | "CANCELLED" | "COMPLETED";
}

/** Giáo viên xem lại các bản giao (tự động phát sinh từ Nhận xét học viên, V65) của 1 lớp — API lọc sẵn status=ACTIVE. */
export function listAssignmentsForClass(classId: number): Promise<ExerciseAssignmentResponse[]> {
  return apiRequest<ExerciseAssignmentResponse[]>(`/classes/${classId}/exercises`);
}

/** Kho đề: nguồn cho dropdown "BTVN buổi sau" ở Nhận xét học viên — mọi loại Bài đã Publish, thuộc 1 Đề đã gán cho lớp (không còn theo khung chương trình). */
export function listPublishedExercisesForClass(classId: number): Promise<ExerciseResponse[]> {
  return apiRequest<ExerciseResponse[]>(`/classes/${classId}/exercises/published`);
}

/**
 * V150 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-24) — "Lô giao BTVN theo kỹ năng":
 * 1 entry/Lesson (Đề) có >=1 Bài Published cùng skillCategory, thay cho danh sách Exercise lẻ/bản gộp
 * cũ ở kênh "BTVN online" của Nhận xét học viên (UC-21). value gửi lên (grammarExamId/readingExamId/
 * writingExamId trong ApplyClassHomeworkRequest) là examId của nhóm này, KHÔNG còn là 1 exerciseId đơn.
 *
 * Bổ sung 2026-09-23 (đã xác nhận với người dùng) — trước đây chọn 1 nhóm là giao TOÀN BỘ exerciseCount
 * Bài trong đó cùng lúc, không chọn lọc được. `exercises` cho phép GV bỏ bớt Bài không muốn giao (xem
 * checklist ở DailyCommentPanel) — gửi kèm *ExerciseIds tương ứng trong ApplyClassHomeworkRequest.
 */
export interface HomeworkSkillGroupResponse {
  examId: number;
  examCode: string;
  examTitle: string;
  examTeacherType: ExamTeacherType;
  skillCategory: ExerciseSkillCategory;
  exerciseCount: number;
  questionCount: number;
  /** Bổ sung 2026-09-04 — tên Unit/SubTopic chứa Lesson này, phân biệt Lesson trùng tên giữa các Unit khác nhau. */
  unitTitle: string | null;
  subTopicTitle: string | null;
  /** Bổ sung 2026-09-23 — từng Bài PUBLISHED trong nhóm, nguồn cho checklist chọn lọc. */
  exercises: HomeworkSkillGroupExercise[];
}

/** 1 dòng checklist trong 1 nhóm kỹ năng — mirror BE HomeworkSkillGroupResponse.ExerciseSummary. */
export interface HomeworkSkillGroupExercise {
  id: number;
  code: string;
  title: string;
  questionCount: number;
}

export function listHomeworkSkillGroupsForClass(classId: number, skillCategory: ExerciseSkillCategory): Promise<HomeworkSkillGroupResponse[]> {
  return apiRequest<HomeworkSkillGroupResponse[]>(`/classes/${classId}/homework-skill-groups?skillCategory=${skillCategory}`);
}

// ===================== Kho Video Ôn tập (UC-23/UC-23a) =====================

/** Khớp ReviewVideoSet.VideoType thật — CONNECTION: ôn từ vựng buổi học; REFLEX: hỏi-đáp luyện nói. */
export type ReviewVideoType = "CONNECTION" | "REFLEX";
export type ReviewVideoSetStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";

/** V98, đã xác nhận với người dùng 2026-08-06: Bộ dành cho GV Việt Nam hay GV nước ngoài — dùng lọc khi giao bài (mirror ExamTeacherType). */
export type ReviewVideoTeacherType = "VIETNAMESE" | "FOREIGN";

/**
 * V98 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-06) —
 * đổi mô hình gán lớp giống hệt Kho đề: curriculumId luôn khác null
 * (CHỈ dùng lọc/tìm kiếm trong Kho Video), điều kiện hiển thị cho lớp là
 * gán tường minh riêng (xem assignReviewVideoSetToClass) — classId
 * không còn trên response.
 */
export interface ReviewVideoSetResponse {
  id: number;
  /** V55 — dùng để dán trực tiếp vào Excel BTVN thay cho chọn dropdown khi danh sách quá dài. */
  uuid: string;
  code: string;
  title: string;
  videoType: ReviewVideoType;
  curriculumId: number;
  curriculumCode: string;
  subjectId: number | null;
  teacherType: ReviewVideoTeacherType;
  displayOrder: number;
  status: ReviewVideoSetStatus;
  publishedAt: string | null;
  createdBy: number;
  /** V155 — Bộ thuộc Sub Topic nào trong mục lục sách (Sách/Khối -> Unit -> Sub Topic -> Bộ). NULL = chưa phân loại vào cấu trúc mới. */
  subTopicId: number | null;
  subTopicTitle: string | null;
  /** Bổ sung 2026-09-04 — tên Unit chứa subTopic này, phân biệt Bộ trùng tên giữa các Unit khác nhau. */
  unitTitle: string | null;
}

export interface CreateReviewVideoSetRequest {
  code: string;
  title: string;
  videoType: ReviewVideoType;
  curriculumId: number;
  teacherType: ReviewVideoTeacherType;
  subjectId?: number;
  displayOrder?: number;
  subTopicId?: number;
}

/** Khớp UpdateReviewVideoSetRequest thật — không đổi được code/khung chương trình sau khi tạo, teacherType sửa được cùng title (V98). Đổi status để công bố (PUBLISHED, publishedAt chỉ set 1 lần) hoặc gỡ (ARCHIVED, soft-remove). */
export interface UpdateReviewVideoSetRequest {
  title: string;
  teacherType: ReviewVideoTeacherType;
  subjectId?: number;
  displayOrder?: number;
  status: ReviewVideoSetStatus;
  subTopicId?: number;
}

/** UC-23 Main Flow bước 1: chỉ Giáo viên được phân công dạy 1 lớp thuộc đúng khung mới tạo được — BE tự chặn theo class_teachers, không phải theo permission. */
export function createReviewVideoSet(request: CreateReviewVideoSetRequest): Promise<ReviewVideoSetResponse> {
  return apiRequest<ReviewVideoSetResponse>("/review-video-sets", { method: "POST", body: JSON.stringify(request) });
}

export function updateReviewVideoSet(id: number, request: UpdateReviewVideoSetRequest): Promise<ReviewVideoSetResponse> {
  return apiRequest<ReviewVideoSetResponse>(`/review-video-sets/${id}`, { method: "PUT", body: JSON.stringify(request) });
}

/** V156 — "Xóa Bộ" (soft-delete), chỉ xóa được khi Bộ đã hết Video (BE tự chặn 400 nếu còn). */
export function deleteReviewVideoSet(id: number): Promise<void> {
  return apiRequest<void>(`/review-video-sets/${id}`, { method: "DELETE" });
}

export function listReviewVideoSetsByClass(classId: number): Promise<ReviewVideoSetResponse[]> {
  return apiRequest<ReviewVideoSetResponse[]>(`/classes/${classId}/review-video-sets`);
}

/** Kho Video — lọc theo khung chương trình/loại giáo viên (V98, mirror listExams). Bỏ trống để không lọc theo tiêu chí đó. */
export function listReviewVideoSets(curriculumId?: number, teacherType?: ReviewVideoTeacherType): Promise<ReviewVideoSetResponse[]> {
  const params = new URLSearchParams();
  if (curriculumId) params.set("curriculumId", String(curriculumId));
  if (teacherType) params.set("teacherType", teacherType);
  const query = params.toString() ? `?${params.toString()}` : "";
  return apiRequest<ReviewVideoSetResponse[]>(`/review-video-sets${query}`);
}

/** V98 (mirror assignExamToClass) — gán Bộ cho 1 lớp, điều kiện hiển thị DUY NHẤT cho học sinh lớp đó. */
export function assignReviewVideoSetToClass(setId: number, classId: number): Promise<void> {
  return apiRequest<void>(`/review-video-sets/${setId}/classes/${classId}`, { method: "POST" });
}

export function unassignReviewVideoSetFromClass(setId: number, classId: number): Promise<void> {
  return apiRequest<void>(`/review-video-sets/${setId}/classes/${classId}`, { method: "DELETE" });
}

export function listReviewVideoSetAssignedClasses(setId: number): Promise<ClassResponse[]> {
  return apiRequest<ClassResponse[]>(`/review-video-sets/${setId}/classes`);
}

/**
 * UC-73 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-14) —
 * import Excel hàng loạt "bộ" + video vào Kho Video Ôn tập, mirror
 * importBookCatalog (UC-72). Không nhận thêm tham số mặc định nào — mọi
 * giá trị (khung chương trình, loại video/giáo viên, Sách/Unit/Sub Topic)
 * đọc thẳng từ file, KHÁC UC-72 (không có cột khung chương trình).
 */
export interface ReviewVideoCatalogImportResponse {
  id: number;
  sourceFileName: string;
  totalRows: number | null;
  successRows: number;
  failedRows: number;
  status: string;
  errorSummary: { row: number; reason: string }[];
}

export function importReviewVideoCatalog(file: File): Promise<ReviewVideoCatalogImportResponse> {
  const formData = new FormData();
  formData.append("file", file);
  return apiRequest<ReviewVideoCatalogImportResponse>("/review-video-sets/imports", {
    method: "POST",
    body: formData
  });
}

/**
 * V65 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-07-30): giao Video Ôn tập không còn
 * xảy ra khi Publish nữa — bản giao (ReviewVideoAssignment) tự động phát sinh khi Giáo viên chọn 1
 * bộ làm "BTVN buổi sau" ở Nhận xét học viên. Dùng để DailyCommentPanel tra ngược "bản giao này ứng
 * với bộ video nào" khi tải lại 1 comment đã chọn sẵn (StudentCommentResponse chỉ trả id bản giao).
 */
export interface ReviewVideoAssignmentResponse {
  id: number;
  uuid: string;
  reviewVideoSetId: number;
  reviewVideoSetTitle: string;
  classId: number;
  assignedBy: number;
  availableFrom: string;
  dueAt: string | null;
  /** V165 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-07). */
  lateSubmissionAllowed: boolean;
  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-13 — hạn chót nộp muộn cụ thể (null = không giới hạn). */
  lateSubmissionDeadline: string | null;
  targetStudentIds: number[] | null;
  status: "ACTIVE" | "CANCELLED" | "COMPLETED";
}

/** Giáo viên xem lại các bản giao Video Ôn tập ACTIVE của 1 lớp (V65). */
export function listReviewVideoAssignmentsForClass(classId: number): Promise<ReviewVideoAssignmentResponse[]> {
  return apiRequest<ReviewVideoAssignmentResponse[]>(`/classes/${classId}/review-video-assignments`);
}

/**
 * UC-66 bổ sung ngoài SDD gốc (đã xác nhận với người dùng 2026-08-11) — 1 dòng "BTVN Video Ôn tập" cho
 * trang "Thống kê BTVN theo lớp" (gộp cùng ExerciseAssignmentStatsResponse ở features/academic/api.ts).
 * Không có passedCount/passRatePercent — Video Ôn tập chưa có khái niệm ngưỡng điểm đạt/rớt trong schema.
 */
export interface ReviewVideoAssignmentStatsResponse {
  assignmentId: number;
  reviewVideoSetId: number;
  reviewVideoSetCode: string;
  reviewVideoSetTitle: string;
  /** Bổ sung ngoài SDD gốc (đã xác nhận với người dùng 2026-11-02) — tên Unit chứa Bộ này, NULL khi chưa phân loại vào cấu trúc Sách/Unit/SubTopic. Dùng để FE nhóm các dòng thống kê theo Unit ở UC-66. */
  unitTitle: string | null;
  videoType: ReviewVideoType;
  /** Bổ sung ngoài SDD gốc (đã xác nhận với người dùng 2026-08-11) — dùng lọc GV Việt Nam/nước ngoài ở UC-66. */
  teacherType: ReviewVideoTeacherType;
  availableFrom: string;
  dueAt: string | null;
  /** V165 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-07) — cho bật/tắt lại ở trang "Xem chi tiết". */
  lateSubmissionAllowed: boolean;
  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-13 — hạn chót nộp muộn cụ thể (null = không giới hạn). */
  lateSubmissionDeadline: string | null;
  status: "ACTIVE" | "CANCELLED" | "COMPLETED";
  totalStudents: number;
  completedCount: number;
  completionPercent: number;
  /** Bổ sung ngoài SDD gốc (đã xác nhận với người dùng 2026-08-11) — chỉ có giá trị cho bộ CONNECTION (điểm trắc nghiệm ≥ ngưỡng % pass). NULL cho bộ REFLEX — chưa có khái niệm đạt/rớt. */
  passedCount: number | null;
  passRatePercent: number | null;
}

export function listReviewVideoAssignmentStatsForClass(classId: number): Promise<ReviewVideoAssignmentStatsResponse[]> {
  return apiRequest<ReviewVideoAssignmentStatsResponse[]>(`/classes/${classId}/review-video-assignments/stats`);
}

/**
 * UC-66 bổ sung ngoài SDD gốc (đã xác nhận với người dùng 2026-08-12) — trang "Xem chi tiết" 1
 * BTVN Video Ôn tập cụ thể (mirror ExerciseAssignmentStudentStatsResponse ở features/academic/api.ts).
 * Field CONNECTION-only/REFLEX-only null ở nhóm còn lại — 1 response luôn cùng 1 videoType.
 */
export interface ReviewVideoAssignmentStudentRow {
  studentId: number;
  studentCode: string;
  studentFullName: string;
  viewCount: number;
  requiredViewCount: number;
  /**
   * CONNECTION: đã xem hết % thời lượng yêu cầu. REFLEX (bổ sung ngoài SDD gốc, đã xác nhận với người
   * dùng 2026-10-14): đã LÀM xong hết mọi câu hỏi (đạt thật HOẶC hết lượt nộp mà vẫn chưa đạt) — KHÁC
   * `passed` (đạt điểm ngưỡng). Trước đây field này bị gộp nhầm với `passed` cho REFLEX (V145).
   */
  completed: boolean;
  /** CONNECTION only */
  correctCount: number | null;
  totalQuestions: number | null;
  /** CONNECTION: điểm trắc nghiệm ≥ ngưỡng % pass. REFLEX: MỌI câu hỏi đạt ngưỡng % (cả viết lẫn nói). */
  passed: boolean | null;
  /** REFLEX only */
  answeredQuestionCount: number | null;
  totalReflexQuestions: number | null;
  averageScore: number | null;
  averageMaxScore: number | null;
  /** V165 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-07) — true nếu học sinh từng nộp muộn (mirror status "TRE_HAN" bên Exercise). Luôn false với CONNECTION. */
  lateSubmission: boolean;
  /** V198 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-29) — REFLEX: lần ghi âm gần nhất của ít nhất 1 câu cần giáo viên soát điểm Ngữ pháp. Luôn false với CONNECTION. */
  grammarReviewRequired: boolean;
  /** Tổng thời gian làm bài (giây) — cộng các phiên làm bài, null = chưa có dữ liệu. */
  timeSpentSeconds: number | null;
}

export interface ReviewVideoAssignmentStudentStatsResponse {
  assignment: ReviewVideoAssignmentStatsResponse;
  students: ReviewVideoAssignmentStudentRow[];
}

export function getReviewVideoAssignmentStudentStats(assignmentId: number): Promise<ReviewVideoAssignmentStudentStatsResponse> {
  return apiRequest<ReviewVideoAssignmentStudentStatsResponse>(`/review-video-assignments/${assignmentId}/stats/students`);
}

/**
 * V165 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-07) — bật/tắt lại "Cho phép nộp bài
 * muộn" cho 1 bản giao Video Ôn tập ĐÃ tạo.
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-13 — mirror updateExerciseAssignmentLateSubmissionAllowed.
 */
export function updateReviewVideoAssignmentLateSubmissionAllowed(
  assignmentId: number,
  lateSubmissionAllowed: boolean,
  lateSubmissionDeadline?: string | null
): Promise<ReviewVideoAssignmentResponse> {
  return apiRequest<ReviewVideoAssignmentResponse>(`/review-video-assignments/${assignmentId}/late-submission-allowed`, {
    method: "PUT",
    body: JSON.stringify({ lateSubmissionAllowed, lateSubmissionDeadline: lateSubmissionDeadline ?? null })
  });
}

/** CONNECTION only — phân tích câu hay bị sai, mirror ExerciseAssignmentQuestionStatsResponse. Rỗng cho assignment REFLEX. */
export interface ReviewVideoAssignmentWrongStudent {
  studentId: number;
  studentCode: string;
  studentFullName: string;
}

export interface ReviewVideoAssignmentQuestionRow {
  questionId: number;
  reviewVideoId: number;
  reviewVideoTitle: string;
  displayOrder: number;
  prompt: string;
  answeredCount: number;
  wrongCount: number;
  wrongRatePercent: number;
  wrongStudents: ReviewVideoAssignmentWrongStudent[];
}

export interface ReviewVideoAssignmentQuestionStatsResponse {
  questions: ReviewVideoAssignmentQuestionRow[];
}

/**
 * V191 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-21) — UC-23b (Video phản xạ): 1 dòng
 * lịch sử AI chấm (viết hoặc ghi âm) — mirror ReflexQuestionProgressHistoryResponse backend.
 */
export interface ReflexQuestionProgressHistoryEntry {
  questionId: number;
  questionPrompt: string;
  questionDisplayOrder: number;
  attemptType: "WRITING" | "SPEAKING";
  attemptNumber: number;
  answerText: string | null;
  audioUrl: string | null;
  score: number | null;
  maxScore: number | null;
  feedback: string | null;
  markedAnswer: string | null;
  /** V204 — "cách luyện" (§D.5, bản 30/9) hiện cho học sinh ở lần chấm này; null = trước V204 hoặc rubric không hỗ trợ. */
  hint: string | null;
  transcript: string | null;
  criteriaScores: { criterion: string; percent: number }[] | null;
  gradedAt: string | null;
  /** V198 — lần ghi âm có ≥2 lỗi đỏ ngữ pháp ở nhánh chấm lại từ transcript: điểm Ngữ pháp chỉ là tham khảo, giáo viên cần soát. */
  grammarReviewRequired: boolean;
  /** V198 — các đoạn transcript bị tô đỏ ngữ pháp (chỗ cần nghe lại). */
  grammarReviewQuotes: string[];
  /** V199 — chế độ thu âm thực tế: true = đã lọc, false = thô, null = không rõ (trước V199 / bài viết). */
  recordingFilter: boolean | null;
  /** reflex_question_progress.id của câu hỏi — dùng để chấm lại điểm chính thức. */
  progressId: number | null;
  /** Lần này đang là điểm CHÍNH THỨC của bước (lần nộp mới nhất); các lần cũ chỉ để xem lịch sử, không tính. */
  official: boolean;
  /** Giáo viên đã chấm lại điểm chính thức — khi true, score/feedback là của giáo viên, aiScore/aiFeedback là bản gốc của AI. */
  reviewed: boolean;
  aiScore: number | null;
  aiFeedback: string | null;
  reviewerName: string | null;
  reviewedAt: string | null;
  /** V218 — giáo viên đã chọn lần này làm kết quả chính thức (khác mặc định "lần mới nhất"). */
  selectedByTeacher: boolean;
  /** Band AI gốc khi giáo viên đã sửa band (khi đó criteriaScores là bản của giáo viên); null = chưa sửa band. */
  aiCriteriaScores: { criterion: string; percent: number }[] | null;
}

/** V191 — giáo viên nghe lại audio + xem kết quả AI chấm theo TỪNG lần làm của 1 học sinh (Video phản xạ). */
export function getReflexStudentHistory(assignmentId: number, studentId: number): Promise<ReflexQuestionProgressHistoryEntry[]> {
  return apiRequest<ReflexQuestionProgressHistoryEntry[]>(`/review-video-assignments/${assignmentId}/stats/students/${studentId}/reflex-history`);
}

/** V191 — xuất toàn bộ audio (mọi lần ghi âm, mọi học sinh) + kết quả AI chấm của 1 lần giao thành ZIP. */
export function exportReflexAssignmentData(assignmentId: number): Promise<Blob> {
  return apiRequestBlob(`/review-video-assignments/${assignmentId}/export-reflex-data`);
}

export function getReviewVideoAssignmentQuestionStats(assignmentId: number): Promise<ReviewVideoAssignmentQuestionStatsResponse> {
  return apiRequest<ReviewVideoAssignmentQuestionStatsResponse>(`/review-video-assignments/${assignmentId}/stats/questions`);
}

/** Khớp ReviewVideo.SourceType thật. */
export type ReviewVideoSourceType = "YOUTUBE_URL" | "R2_VIDEO" | "R2_AUDIO";

/** Khớp AddReviewVideoRequest thật — durationSeconds BẮT BUỘC cho cả 3 nguồn, FE phải tự dò trước khi gọi (BE không tự dò). fileUrl lấy từ uploadMedia (module REVIEW_VIDEO) hoặc dán trực tiếp link YouTube. */
export interface AddReviewVideoRequest {
  sourceType: ReviewVideoSourceType;
  title: string;
  fileUrl: string;
  fileSizeBytes?: number;
  durationSeconds: number;
  displayOrder?: number;
  /** V59 — chỉ có ý nghĩa với videoType=CONNECTION, để trống dùng mặc định 80. */
  completionThresholdPercent?: number;
  /** V59 — chỉ có ý nghĩa với videoType=CONNECTION, để trống dùng mặc định 1. */
  requiredViewCount?: number;
  /** V167 — chỉ có ý nghĩa với videoType=CONNECTION, để trống dùng mặc định 70 — ngưỡng % (số lượt đạt/tổng lượt yêu cầu) để phía học viên hiện popup nhắc giữa chừng. */
  sessionPassRatioThresholdPercent?: number;
  /** V213 — chỉ có ý nghĩa với videoType=REFLEX, để trống dùng mặc định 70 — ngưỡng % SỐ CÂU đạt (khác completionThresholdPercent là ngưỡng điểm từng câu) để tính Đạt/Chưa đạt tổng thể. */
  passRatioThresholdPercent?: number;
}

export interface ReviewVideoResponse {
  id: number;
  reviewVideoSetId: number;
  sourceType: ReviewVideoSourceType;
  title: string;
  fileUrl: string;
  fileSizeBytes: number | null;
  durationSeconds: number;
  displayOrder: number;
  completionThresholdPercent: number;
  requiredViewCount: number;
  sessionPassRatioThresholdPercent: number;
  passRatioThresholdPercent: number;
}

export function addReviewVideo(setId: number, request: AddReviewVideoRequest): Promise<ReviewVideoResponse> {
  return apiRequest<ReviewVideoResponse>(`/review-video-sets/${setId}/videos`, { method: "POST", body: JSON.stringify(request) });
}

export function listReviewVideos(setId: number): Promise<ReviewVideoResponse[]> {
  return apiRequest<ReviewVideoResponse[]>(`/review-video-sets/${setId}/videos`);
}

/** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-26 — BE tự chặn (400) nếu video đã có học sinh xem/làm bài. */
export function deleteReviewVideo(videoId: number): Promise<void> {
  return apiRequest<void>(`/review-videos/${videoId}`, { method: "DELETE" });
}

/** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-08 — sửa lại 3 ngưỡng cấu hình của 1 video đã tạo (không sửa title/fileUrl/sourceType). Áp dụng từ thời điểm sửa trở đi, không backfill tiến độ đã tính trước đó. */
export interface UpdateReviewVideoThresholdsRequest {
  completionThresholdPercent: number;
  requiredViewCount: number;
  sessionPassRatioThresholdPercent: number;
  passRatioThresholdPercent: number;
}

export function updateReviewVideoThresholds(videoId: number, request: UpdateReviewVideoThresholdsRequest): Promise<ReviewVideoResponse> {
  return apiRequest<ReviewVideoResponse>(`/review-videos/${videoId}/thresholds`, { method: "PUT", body: JSON.stringify(request) });
}

/** Khớp VideoHeader/StatsCell thật — ma trận học sinh × video (roster LEFT JOIN tiến độ, học sinh chưa xem gì vẫn hiện 0%). */
export interface ReviewVideoStatsHeader {
  videoId: number;
  title: string;
  durationSeconds: number;
  /** V59 — chỉ có ý nghĩa với video CONNECTION. */
  requiredViewCount: number;
}

export interface ReviewVideoStatsCell {
  studentId: number;
  videoId: number;
  watchedSeconds: number;
  watchedPercent: number;
  completed: boolean;
  /** V59 — số lượt xem đã đạt ngưỡng %, chỉ có ý nghĩa với video CONNECTION. */
  viewCount: number;
}

export interface ReviewVideoSetStatsResponse {
  videos: ReviewVideoStatsHeader[];
  cells: ReviewVideoStatsCell[];
}

/** UC-23a Main Flow bước 4: chỉ Giáo viên được phân công (requireOwnerScope) mới xem được — classId bắt buộc nếu bộ gán theo khung chương trình. */
export function getReviewVideoSetStats(setId: number, classId?: number): Promise<ReviewVideoSetStatsResponse> {
  const query = classId ? `?classId=${classId}` : "";
  return apiRequest<ReviewVideoSetStatsResponse>(`/review-video-sets/${setId}/stats${query}`);
}

// ===================== Kho Video Ôn tập — Câu hỏi Video phản xạ (UC-23b, V57) =====================

/** Câu hỏi gắn 1 mốc thời gian trong video REFLEX — thời lượng ghi âm/số lần nộp lại đặt riêng theo TỪNG câu hỏi. */
export interface ReviewVideoQuestionResponse {
  id: number;
  reviewVideoId: number;
  timestampSeconds: number;
  prompt: string | null;
  maxRecordingSeconds: number;
  /** null = không giới hạn số lần nộp lại. */
  maxAttempts: number | null;
  displayOrder: number;
  /** V200 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-29) — dạng đề; null = câu hỏi cũ (hệ thống suy theo thời lượng). */
  questionFormat: ReflexQuestionFormat | null;
  /** V200 — dạng tả tranh: ảnh tranh (chỉ giáo viên thấy). */
  pictureImageUrl: string | null;
  /** V200 — dạng tả tranh: mô tả tranh dùng để AI xét lạc đề (không trả cho học sinh). */
  pictureBrief: string | null;
}

export interface AddReviewVideoQuestionRequest {
  timestampSeconds: number;
  prompt?: string;
  maxRecordingSeconds: number;
  maxAttempts?: number;
  displayOrder?: number;
  /** V200 — bỏ trống = để hệ thống suy dạng đề theo thời lượng như trước. */
  questionFormat?: ReflexQuestionFormat;
  pictureImageUrl?: string;
  pictureBrief?: string;
}

/** V200 — dạng đề câu hỏi Video phản xạ (trùng cột ngưỡng rubric v3). */
export type ReflexQuestionFormat = "SHORT" | "PART2" | "PET4" | "PICTURE";

export interface ReflexQuestionFormatOption {
  format: ReflexQuestionFormat;
  /** Tên dạng đề theo bộ tiêu chí, VD "IELTS Speaking Part 2". */
  label: string;
  /** Thời gian ghi âm mà ngưỡng rubric được hiệu chuẩn theo — điền sẵn khi chọn dạng đề. */
  recommendedSeconds: number;
  requiresPictureBrief: boolean;
}

/** V200 — các dạng đề chọn được cho chương trình của bộ video; rỗng = chương trình chưa có bộ tiêu chí (luồng cũ). */
export function getReflexQuestionFormats(curriculumId: number): Promise<ReflexQuestionFormatOption[]> {
  return apiRequest<ReflexQuestionFormatOption[]>(`/reflex-question-formats?curriculumId=${curriculumId}`);
}

/** V200 — chụp khung hình của video (đã tải lên hệ thống) tại mốc câu hỏi. Video YouTube không chụp được. */
export function captureReflexPicture(videoUrl: string, timestampSeconds: number): Promise<{ imageUrl: string }> {
  return apiRequest<{ imageUrl: string }>("/reflex-picture/capture", { method: "POST", body: JSON.stringify({ videoUrl, timestampSeconds }) });
}

export interface ReflexPictureBriefDraft {
  brief: string;
  pictureFound: boolean;
  aiAvailable: boolean;
}

/** V200 — AI viết NHÁP mô tả tranh 2–3 dòng; giáo viên bắt buộc đối chiếu với ảnh và sửa trước khi lưu. */
export function draftReflexPictureBrief(imageUrl: string): Promise<ReflexPictureBriefDraft> {
  return apiRequest<ReflexPictureBriefDraft>("/reflex-picture/brief", { method: "POST", body: JSON.stringify({ imageUrl }) });
}

export function addReviewVideoQuestion(videoId: number, request: AddReviewVideoQuestionRequest): Promise<ReviewVideoQuestionResponse> {
  return apiRequest<ReviewVideoQuestionResponse>(`/review-videos/${videoId}/questions`, { method: "POST", body: JSON.stringify(request) });
}

export function listReviewVideoQuestions(videoId: number): Promise<ReviewVideoQuestionResponse[]> {
  return apiRequest<ReviewVideoQuestionResponse[]>(`/review-videos/${videoId}/questions`);
}

/** Bổ sung ngoài SDD gốc (đã xác nhận với người dùng 2026-08-12) — sửa 1 câu hỏi REFLEX đã có (trước đây chỉ thêm mới được). */
export type UpdateReviewVideoQuestionRequest = AddReviewVideoQuestionRequest;

export function updateReviewVideoQuestion(questionId: number, request: UpdateReviewVideoQuestionRequest): Promise<ReviewVideoQuestionResponse> {
  return apiRequest<ReviewVideoQuestionResponse>(`/review-video-questions/${questionId}`, { method: "PUT", body: JSON.stringify(request) });
}

/** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-24 — BE chặn (400) nếu câu đã có học sinh làm bài. */
export function deleteReviewVideoQuestion(questionId: number): Promise<void> {
  return apiRequest<void>(`/review-video-questions/${questionId}`, { method: "DELETE" });
}

// ===================== Kho Video Ôn tập — Import Excel câu hỏi (bổ sung ngoài SDD gốc, đã xác nhận với người dùng) =====================

export interface ReviewVideoQuestionImportedRow {
  id: number;
  summary: string;
}

export interface ReviewVideoQuestionImportResponse {
  jobId: number;
  sourceFileName: string;
  totalRows: number | null;
  successRows: number;
  failedRows: number;
  status: string;
  errorSummary: { row: number; reason: string }[];
  createdQuestions: ReviewVideoQuestionImportedRow[];
}

/** Soạn hàng loạt câu hỏi REFLEX (mốc thời gian + ghi âm) qua file .xlsx theo mẫu — mirror importQuestions (Kho đề, UC-40). */
export function importReviewVideoQuestions(videoId: number, file: File): Promise<ReviewVideoQuestionImportResponse> {
  const formData = new FormData();
  formData.append("file", file);
  return apiRequest<ReviewVideoQuestionImportResponse>(`/review-videos/${videoId}/questions/import`, { method: "POST", body: formData });
}

// ===================== Kho Video Ôn tập — Chấm bài Video phản xạ (UC-23b Main Flow bước 3-4) =====================

/** UC-23b: dùng chung cho cả Học sinh xem bài của mình và Giáo viên xem danh sách/chấm điểm. 1 dòng = 1 attempt (giữ lịch sử). */
export interface ReviewVideoSubmissionResponse {
  id: number;
  reviewVideoQuestionId: number;
  attemptNumber: number;
  studentId: number;
  studentFullName: string;
  audioUrl: string;
  submittedAt: string;
  score: number | null;
  maxScore: number | null;
  feedback: string | null;
  gradedByUserId: number | null;
  gradedAt: string | null;
  /** Bổ sung ngoài SDD gốc, xác nhận 2026-08-17 — chỉ có giá trị khi trả về từ listReviewVideoSubmissionsForClass (hàng chờ chấm gộp nhiều Bộ theo lớp), null ở mọi nơi khác. */
  reviewVideoSetId: number | null;
  reviewVideoSetTitle: string | null;
  reviewVideoId: number | null;
  reviewVideoTitle: string | null;
  reviewVideoDisplayOrder: number | null;
  questionPrompt: string | null;
  timestampSeconds: number | null;
}

/** Giáo viên xem danh sách bài audio đã nộp theo bộ + lớp cụ thể — chỉ attempt MỚI NHẤT mỗi (câu hỏi, học sinh). classId bắt buộc (BE từ chối nếu thiếu). */
export function listReviewVideoSubmissionsForGrading(setId: number, classId: number): Promise<ReviewVideoSubmissionResponse[]> {
  return apiRequest<ReviewVideoSubmissionResponse[]>(`/review-video-sets/${setId}/submissions?classId=${classId}`);
}

/** Bổ sung ngoài SDD gốc, xác nhận 2026-08-17 — tóm tắt số bài chưa chấm theo TỪNG lớp giáo viên đang đứng lớp thật, dùng cho badge Sidebar + landing "Hàng chờ chấm bài". */
export interface PendingGradingClassSummaryResponse {
  classId: number;
  classCode: string;
  className: string;
  pendingSubmissionCount: number;
}

export function listPendingGradingClasses(): Promise<PendingGradingClassSummaryResponse[]> {
  return apiRequest<PendingGradingClassSummaryResponse[]>("/review-video-submissions/pending-grading");
}

/** Bổ sung ngoài SDD gốc, xác nhận 2026-08-17 — hàng chờ chấm GỘP mọi Bộ REFLEX đã gán cho 1 lớp, không cần tự chọn Bộ trước. */
export function listReviewVideoSubmissionsForClass(classId: number): Promise<ReviewVideoSubmissionResponse[]> {
  return apiRequest<ReviewVideoSubmissionResponse[]>(`/classes/${classId}/review-video-submissions`);
}

export interface GradeReviewVideoSubmissionRequest {
  score: number;
  maxScore: number;
  feedback?: string;
}

export function gradeReviewVideoSubmission(submissionId: number, request: GradeReviewVideoSubmissionRequest): Promise<ReviewVideoSubmissionResponse> {
  return apiRequest<ReviewVideoSubmissionResponse>(`/review-video-submissions/${submissionId}/grade`, {
    method: "POST",
    body: JSON.stringify(request)
  });
}

/**
 * Chấm lần 2 (bổ sung ngoài SDD gốc, xác nhận 2026-10-19) — giáo viên chỉnh điểm chính thức của 1 bước (Viết/Nói)
 * Video phản xạ ngay trong popup "Lịch sử chấm AI". Điểm % 0-100 như điểm AI; điểm AI gốc vẫn được giữ.
 * Gửi criteriaScores (điểm từng band, 2026-10-22) thì server tự tính lại điểm tổng từ band và bỏ qua score.
 */
export function reviewReflexStep(progressId: number, step: "WRITING" | "SPEAKING", request: { score?: number; feedback?: string; criteriaScores?: { criterion: string; percent: number }[] }): Promise<void> {
  return apiRequest<void>(`/reflex-progress/${progressId}/review/${step}`, { method: "POST", body: JSON.stringify(request) });
}

/** V218 (xác nhận 2026-10-20) — giáo viên chọn lần Viết/Nói tốt nhất làm kết quả chính thức của bước. */
export function selectReflexAttempt(progressId: number, step: "WRITING" | "SPEAKING", attemptNumber: number): Promise<void> {
  return apiRequest<void>(`/reflex-progress/${progressId}/select/${step}/${attemptNumber}`, { method: "POST" });
}

// ===================== Kho Video Ôn tập — Câu hỏi trắc nghiệm Video Kết nối (V76) =====================

export interface ConnectionChoiceRequest {
  choiceLabel: string;
  content: string;
  isCorrect: boolean;
  displayOrder: number;
}

/** isCorrect = null khi trả về cho HỌC SINH (chưa nộp bài) — chỉ Giáo viên soạn bài mới thấy giá trị thật. */
export interface ReviewVideoConnectionChoiceResponse {
  id: number;
  choiceLabel: string;
  content: string;
  isCorrect: boolean | null;
  displayOrder: number;
}

export interface ReviewVideoConnectionQuestionResponse {
  id: number;
  reviewVideoId: number;
  prompt: string;
  displayOrder: number;
  choices: ReviewVideoConnectionChoiceResponse[];
}

export interface AddReviewVideoConnectionQuestionRequest {
  prompt: string;
  displayOrder?: number;
  choices: ConnectionChoiceRequest[];
}

export function addReviewVideoConnectionQuestion(
  videoId: number,
  request: AddReviewVideoConnectionQuestionRequest
): Promise<ReviewVideoConnectionQuestionResponse> {
  return apiRequest<ReviewVideoConnectionQuestionResponse>(`/review-videos/${videoId}/connection-questions`, {
    method: "POST",
    body: JSON.stringify(request)
  });
}

/** Soạn hàng loạt câu hỏi trắc nghiệm CONNECTION qua file .xlsx theo mẫu — mirror importReviewVideoQuestions (REFLEX). */
export function importReviewVideoConnectionQuestions(videoId: number, file: File): Promise<ReviewVideoQuestionImportResponse> {
  const formData = new FormData();
  formData.append("file", file);
  return apiRequest<ReviewVideoQuestionImportResponse>(`/review-videos/${videoId}/connection-questions/import`, { method: "POST", body: formData });
}

export function listReviewVideoConnectionQuestions(videoId: number): Promise<ReviewVideoConnectionQuestionResponse[]> {
  return apiRequest<ReviewVideoConnectionQuestionResponse[]>(`/review-videos/${videoId}/connection-questions`);
}

/**
 * Bổ sung ngoài SDD gốc (đã xác nhận với người dùng 2026-08-12) — sửa nội dung câu hỏi + nội dung/đáp
 * án đúng của từng đáp án ĐÃ CÓ (trước đây chỉ thêm mới được). choiceId bắt buộc khớp đúng đáp án đang
 * sửa — KHÔNG thêm/bớt số lượng đáp án qua đường này (xem UpdateConnectionChoiceRequest phía backend).
 */
export interface UpdateConnectionChoiceRequest {
  choiceId: number;
  content: string;
  isCorrect: boolean;
}

export interface UpdateReviewVideoConnectionQuestionRequest {
  prompt: string;
  displayOrder?: number;
  choices: UpdateConnectionChoiceRequest[];
}

export function updateReviewVideoConnectionQuestion(
  questionId: number,
  request: UpdateReviewVideoConnectionQuestionRequest
): Promise<ReviewVideoConnectionQuestionResponse> {
  return apiRequest<ReviewVideoConnectionQuestionResponse>(`/review-video-connection-questions/${questionId}`, {
    method: "PUT",
    body: JSON.stringify(request)
  });
}

/** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-24 — BE chặn (400) nếu câu đã có học sinh trả lời, hoặc là câu cuối của video trong bộ đã Publish. */
export function deleteReviewVideoConnectionQuestion(questionId: number): Promise<void> {
  return apiRequest<void>(`/review-video-connection-questions/${questionId}`, { method: "DELETE" });
}

// ===================== Kho tài liệu tham khảo (UC-60) =====================

export type CurriculumDocumentType = "VIDEO" | "PDF" | "AUDIO" | "SLIDE" | "IMAGE" | "OTHER";
export type CurriculumDocumentStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";

/** Khớp CurriculumDocumentResponse thật — độc lập với Kho Video Ôn tập (UC-23), chỉ gắn theo curriculum, không gắn 1 bộ video cụ thể nào. */
export interface CurriculumDocumentResponse {
  id: number;
  curriculumId: number;
  title: string;
  description: string | null;
  documentType: CurriculumDocumentType;
  fileUrl: string;
  displayOrder: number;
  status: CurriculumDocumentStatus;
  createdBy: number;
  /** V48: ảnh bìa hiển thị ở card, upload qua POST /api/media/upload (module CURRICULUM_DOCUMENT). */
  coverImageUrl: string | null;
}

export interface CreateCurriculumDocumentRequest {
  title: string;
  description?: string;
  documentType: CurriculumDocumentType;
  fileUrl: string;
  displayOrder?: number;
  coverImageUrl?: string;
}

export interface UpdateCurriculumDocumentRequest {
  title: string;
  description?: string;
  displayOrder?: number;
  status: CurriculumDocumentStatus;
  coverImageUrl?: string;
}

/** UC-60: chỉ tài khoản có quyền lms.document.create/update (mặc định gán cho TEACHER) mới tạo/sửa được. */
export function createCurriculumDocument(curriculumId: number, request: CreateCurriculumDocumentRequest): Promise<CurriculumDocumentResponse> {
  return apiRequest<CurriculumDocumentResponse>(`/curriculums/${curriculumId}/documents`, { method: "POST", body: JSON.stringify(request) });
}

export function updateCurriculumDocument(id: number, request: UpdateCurriculumDocumentRequest): Promise<CurriculumDocumentResponse> {
  return apiRequest<CurriculumDocumentResponse>(`/documents/${id}`, { method: "PUT", body: JSON.stringify(request) });
}

/** Xem mọi trạng thái (staff quản lý) — khác hẳn GET /api/students/me/documents (Học sinh, chỉ PUBLISHED, self-service). */
export function listCurriculumDocuments(curriculumId: number): Promise<CurriculumDocumentResponse[]> {
  return apiRequest<CurriculumDocumentResponse[]>(`/curriculums/${curriculumId}/documents`);
}

// ===================== Chờ chấm thủ công (UC-41/UC-26) — dùng cho Dashboard Giáo viên =====================

/** UC-41 Main Flow bước 1: hàng chờ chấm tay của bài tập/đề (Essay/Speaking) thuộc thẩm quyền GV đang đăng nhập. */
export interface PendingGradingResponse {
  studentAnswerId: number;
  exerciseAttemptId: number;
  exerciseId: number;
  exerciseTitle: string;
  studentId: number;
  studentFullName: string;
  questionId: number;
  questionType: string;
  questionContent: string;
  answerText: string | null;
  audioAnswerUrl: string | null;
}

export function listPendingGrading(): Promise<PendingGradingResponse[]> {
  return apiRequest<PendingGradingResponse[]>("/grading/pending");
}

/** UC-26: hàng chờ chấm tay riêng cho lượt luyện Nói đã nộp — tách khỏi ManualGradingController. */
export interface PendingListeningGradingResponse {
  practiceAttemptId: number;
  practiceItemId: number;
  practiceItemTitle: string;
  studentId: number;
  studentFullName: string;
  audioAnswerUrl: string | null;
  scriptText: string | null;
}

export function listPendingListeningGrading(): Promise<PendingListeningGradingResponse[]> {
  return apiRequest<PendingListeningGradingResponse[]>("/listening-practice/grading/pending");
}

export interface ConnectionHistoryAnswer {
  questionOrder: number;
  prompt: string;
  selectedLabel: string;
  selectedContent: string;
  correctLabel: string | null;
  correctContent: string | null;
  correct: boolean;
}

export interface ConnectionHistorySession {
  watchSessionId: number;
  sessionNumber: number;
  videoTitle: string;
  startedAt: string;
  watchedSeconds: number;
  durationSeconds: number;
  qualified: boolean;
  quizAttemptCount: number;
  quizPassed: boolean;
  quizCompletedAt: string | null;
  /** true = lượt đã lưu trữ khi học sinh "Làm lại từ đầu" (chỉ còn để xem lịch sử). */
  archived: boolean;
  answers: ConnectionHistoryAnswer[];
}

/** 2026-10-17 — chi tiết từng lượt làm clip Kết nối của 1 học sinh (icon con mắt ở trang thống kê), gồm cả lượt đã lưu trữ. */
export function getConnectionStudentHistory(assignmentId: number, studentId: number): Promise<{ sessions: ConnectionHistorySession[] }> {
  return apiRequest<{ sessions: ConnectionHistorySession[] }>(`/review-video-assignments/${assignmentId}/stats/students/${studentId}/connection-history`);
}
