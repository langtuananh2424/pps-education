import i18n from "@/i18n";
import { compressImageForUpload } from "@/lib/imageCompression";
import { ApiError, apiRequest } from "@/lib/apiClient";
import { getAccessToken } from "@/lib/tokenStorage";
import type { Page } from "@/types";

/**
 * Khớp MediaModule thật của backend. REVIEW_VIDEO_SUBMISSION (UC-23b): audio Học sinh nộp trả lời
 * video REFLEX. EXERCISE_ANSWER_SUBMISSION (V78, bổ sung ngoài SDD gốc, đã xác nhận với người dùng
 * 2026-08-04): audio Học sinh nộp cho câu hỏi SPEAKING (Speaking oral / "Nghe & nộp audio").
 */
export type MediaUploadModule = "STUDENT" | "PARENT" | "REVIEW_VIDEO_SUBMISSION" | "EXERCISE_ANSWER_SUBMISSION";

/** UC-63: upload ảnh đại diện thật lên Cloudflare R2 qua API dùng chung, trả về URL public để lưu vào portraitUrl. */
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
export async function uploadAvatar(file: File, module: Extract<MediaUploadModule, "STUDENT" | "PARENT">): Promise<{ url: string }> {
  const compressed = await compressImageForUpload(file);
  if (compressed.size > MAX_AVATAR_BYTES) {
    throw new ApiError(413, i18n.t("common:errors.imageTooLarge", { maxMb: MAX_AVATAR_BYTES / 1024 / 1024 }));
  }
  const formData = new FormData();
  formData.append("file", compressed);
  formData.append("module", module);
  return apiRequest<{ url: string }>("/media/upload", { method: "POST", body: formData, timeoutMs: AVATAR_UPLOAD_TIMEOUT_MS });
}

/** UC-63: Học sinh tự xem/sửa hồ sơ của chính mình — chỉ portraitUrl được phép sửa (field khác vẫn do Giáo vụ quản lý). */
export interface MyStudentProfileResponse {
  id: number;
  fullName: string;
  studentCode: string;
  portraitUrl: string | null;
}

export interface UpdateOwnStudentProfileRequest {
  portraitUrl?: string;
}

export function getMyStudentProfile(): Promise<MyStudentProfileResponse> {
  return apiRequest<MyStudentProfileResponse>("/students/me");
}

export function updateMyStudentProfile(request: UpdateOwnStudentProfileRequest): Promise<MyStudentProfileResponse> {
  return apiRequest<MyStudentProfileResponse>("/students/me", { method: "PUT", body: JSON.stringify(request) });
}

/** UC-63: Học sinh tự tra danh sách phụ huynh liên kết với chính mình. */
export interface ParentStudentResponse {
  id: number;
  parentId: number;
  parentFullName: string;
  parentPhone: string | null;
  studentId: number;
  relationship: string;
  isPrimaryContact: boolean;
  isFinancialResponsible: boolean;
  notes: string | null;
}

export function getMyParents(): Promise<ParentStudentResponse[]> {
  return apiRequest<ParentStudentResponse[]>("/students/me/parents");
}

/**
 * UC-45: tự đổi mật khẩu của chính tài khoản đang đăng nhập (Học sinh/Phụ huynh) — cùng endpoint
 * dùng chung với vai trò nhân viên (xem admin/src/features/auth/api.ts), UC-45 áp dụng cho mọi tài khoản.
 * currentPassword để trống chỉ hợp lệ với tài khoản chưa từng có mật khẩu (chỉ đăng nhập Google — UC-45 A3).
 */
export function changeOwnPassword(currentPassword: string, newPassword: string): Promise<void> {
  return apiRequest<void>("/auth/me/password", {
    method: "PUT",
    body: JSON.stringify({ currentPassword: currentPassword || undefined, newPassword })
  });
}

/** UC-63: Phụ huynh tự xem/sửa hồ sơ của chính mình (khác hồ sơ con em — xem ChildResponse). */
export interface MyParentProfileResponse {
  id: number;
  fullName: string;
  occupation: string | null;
  workplace: string | null;
  address: string | null;
  portraitUrl: string | null;
}

export interface UpdateOwnParentProfileRequest {
  occupation?: string;
  workplace?: string;
  address?: string;
  portraitUrl?: string;
}

export function getMyParentProfile(): Promise<MyParentProfileResponse> {
  return apiRequest<MyParentProfileResponse>("/parents/me");
}

export function updateMyParentProfile(request: UpdateOwnParentProfileRequest): Promise<MyParentProfileResponse> {
  return apiRequest<MyParentProfileResponse>("/parents/me", { method: "PUT", body: JSON.stringify(request) });
}

/** UC-25 Main Flow bước 2 — khớp ChildResponse thật. */
export interface ChildResponse {
  studentId: number;
  studentFullName: string;
  studentCode: string;
}

/** UC-42 — khớp PortalClassOptionResponse thật. */
export interface PortalClassOptionResponse {
  classEnrollmentId: number;
  classId: number;
  className: string;
  classCode: string;
  enrolledDate: string;
  withdrawnDate: string | null;
  status: "ACTIVE" | "COMPLETED" | "SUSPENDED" | "WITHDRAWN";
  recommended: boolean;
  /** Bổ sung 2026-08-12 — dùng để gọi GET /academic-terms?siteId=... lọc "Lịch học & Chuyên cần" theo học kỳ. */
  siteId: number;
}

/** Khớp AcademicTermResponse thật (academic_terms độc lập với classes, chỉ gắn theo site). */
export interface AcademicTermResponse {
  id: number;
  siteId: number;
  siteName: string;
  code: string;
  name: string;
  startDate: string;
  endDate: string;
}

/**
 * UC-20 (V44 — 4 trạng thái, thay hẳn luồng "công bố dự kiến + phúc khảo" V43) —
 * khớp GradeEntryResponse thật. Portal (listMyGrades/listGrades) chỉ trả về bản ghi
 * đã OFFICIAL (Quản lý điểm trường đã duyệt) — DRAFT/SUBMITTED/REJECTED không hiển
 * thị cho Phụ huynh/Học sinh.
 */
export type GradeStatus = "DRAFT" | "SUBMITTED" | "OFFICIAL" | "REJECTED";

export interface GradeEntryResponse {
  id: number;
  classId: number;
  studentId: number;
  studentFullName: string;
  studentCode: string;
  gradeEvaluationComponentId: number;
  academicTermId: number;
  evaluationType: "MID_TERM" | "END_TERM";
  score: number;
  absenceFlag: boolean;
  teacherNote: string | null;
  status: GradeStatus;
  enteredBy: number;
  publishedBy: number | null;
  publishedAt: string | null;
  finalizedAt: string | null;
}

/** UC-53 — Overall/Level/Nhận xét/Ghi chú (V94)/Lưu ý (V100) theo (kỳ học, Giữa/Cuối kỳ), khác DRAFT mới trả về (BE lọc sẵn — xem GradeEntryResponse). */
export interface GradeEvaluationResultResponse {
  id: number;
  classId: number;
  studentId: number;
  studentFullName: string;
  studentCode: string;
  academicTermId: number;
  evaluationType: "MID_TERM" | "END_TERM";
  overallScore: number | null;
  scaleType: "NUMERIC" | "PERCENTAGE" | "BAND";
  level: string | null;
  comment: string | null;
  note: string | null;
  disclaimer: string | null;
  source: "MANUAL" | "EXCEL_IMPORT";
  importJobId: number | null;
  status: GradeStatus;
  enteredBy: number;
  publishedBy: number | null;
  publishedAt: string | null;
  finalizedAt: string | null;
}

/** Chỉ cần đúng field dùng ở Portal. */
export interface PortalClassResponse {
  id: number;
  curriculumId: number;
}

/** V94 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng — consolidate vào academic_terms): thay GradePeriodResponse, gắn (lớp, kỳ học, Giữa/Cuối kỳ) thay vì theo curriculum. */
export interface GradeComponentSetupResponse {
  id: number;
  classId: number;
  academicTermId: number;
  academicTermName: string;
  evaluationType: "MID_TERM" | "END_TERM";
  scaleType: "POINT_10" | "PERCENT" | "IELTS";
  rosterAsOfDate: string;
  commentRequired: boolean;
}

/** Tên đầu điểm (Listening/Reading/...) — GradeEntryResponse chỉ có gradeEvaluationComponentId, phải tra tên qua đây để hiện đúng nhãn. */
export interface GradeEvaluationComponentResponse {
  id: number;
  gradeComponentSetupId: number;
  subjectId: number | null;
  skillId: number | null;
  code: string;
  name: string;
  maxScore: number | null;
  passThreshold: number | null;
  scaleType: "NUMERIC" | "PERCENTAGE" | "BAND";
  displayOrder: number;
}

export function getPortalClass(classId: number): Promise<PortalClassResponse> {
  return apiRequest<PortalClassResponse>(`/classes/${classId}`);
}

/** GET không gate quyền riêng — Học sinh/Phụ huynh tự gọi được để tra danh sách setup sổ điểm của lớp. */
export function listGradeComponentSetups(classId: number): Promise<GradeComponentSetupResponse[]> {
  return apiRequest<GradeComponentSetupResponse[]>(`/classes/${classId}/grade-component-setups`);
}

/** GET không gate quyền riêng — Học sinh/Phụ huynh tự gọi được để tra tên đầu điểm. */
export function listGradeEvaluationComponents(setupId: number): Promise<GradeEvaluationComponentResponse[]> {
  return apiRequest<GradeEvaluationComponentResponse[]>(`/grade-component-setups/${setupId}/components`);
}

/** UC-53/UC-25: Overall/Level/Nhận xét/Ghi chú đã duyệt (OFFICIAL) — 404 nếu chưa có/chưa duyệt (bắt ở nơi gọi, không phải lỗi thật). */
export function getEvaluationResult(studentId: number, classId: number, academicTermId: number, evaluationType: string): Promise<GradeEvaluationResultResponse> {
  return apiRequest<GradeEvaluationResultResponse>(
    `/portal/parent/children/${studentId}/classes/${classId}/academic-terms/${academicTermId}/evaluation/${evaluationType}/result`
  );
}

/** UC-61: Học sinh tự xem điểm của chính mình (self-service, khác listGrades — Phụ huynh xem theo con+lớp cụ thể). */
export function listMyGrades(classId?: number): Promise<GradeEntryResponse[]> {
  return apiRequest<GradeEntryResponse[]>(`/students/me/grades${classId ? `?classId=${classId}` : ""}`);
}

/** UC-61: Overall/Level/Nhận xét/Ghi chú của chính mình — 404 nếu chưa có/chưa duyệt (bắt ở nơi gọi, không phải lỗi thật). */
export function getMyEvaluationResult(classId: number, academicTermId: number, evaluationType: string): Promise<GradeEvaluationResultResponse> {
  return apiRequest<GradeEvaluationResultResponse>(`/students/me/classes/${classId}/academic-terms/${academicTermId}/evaluation/${evaluationType}/result`);
}

/** UC-15 — khớp AttendanceMarkResponse thật. */
export interface AttendanceMarkResponse {
  id: number;
  attendanceSessionId: number;
  /** UC-64: nối đúng điểm danh vào buổi học cụ thể — BE đã trả sẵn, dùng để hiện ngày/giờ/số buổi ở "Nhật ký chuyên cần". */
  classSessionId: number;
  studentId: number;
  studentFullName: string;
  studentCode: string;
  status: "PRESENT" | "ABSENT" | "LATE" | "EXCUSED" | "EARLY_LEAVE";
  minutesLate: number | null;
  minutesEarlyLeave: number | null;
  absenceReason: string | null;
  notifiedParentAt: string | null;
}

/** UC-22 — khớp StudentCommentResponse thật (chỉ nhận xét đã duyệt được BE lọc sẵn ở portal). */
export interface StudentCommentResponse {
  id: number;
  studentId: number;
  studentFullName: string;
  classId: number;
  teacherId: number;
  commentType: "DAILY";
  classSessionId: number;
  commentDate: string;
  content: string;
  structuredContent: Record<string, unknown> | null;
  severity: string;
  isWarning: boolean;
  status: string;
  submittedAt: string | null;
  approvedAt: string | null;
  approvedBy: number | null;
  visibleToParentAt: string | null;
  rejectionReason: string | null;
  /** Nhận xét Hàng ngày kiểu mới (chỉ có ý nghĩa khi commentType=DAILY) — bổ sung ngoài SDD gốc.
   * Thang thái độ chốt lại 2026-08-12 (StudentComment.Attitude) — Yếu 20%/Trung bình 50%/Khá 70%/
   * Tốt 90%/Xuất sắc 100%. */
  attitude: "WEAK" | "AVERAGE" | "FAIR" | "GOOD" | "EXCELLENT" | null;
  homeworkPreviousScore: string | null;
  homeworkPreviousSpeakingScore: string | null;
  /**
   * V152 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-25) — fix bug thật: interface này
   * (Portal học sinh/phụ huynh) thiếu hẳn 10 field Reading/Writing đã có sẵn ở backend từ V130/V137 và
   * đã dùng ở admin/src/features/academic/api.ts từ lâu — 2 bản interface trùng lặp bị lệch nhau, phía
   * Portal chưa bao giờ được cập nhật theo, khiến FE không đọc được dữ liệu Reading/Writing dù backend
   * đã trả về đầy đủ. V130 — "BTVN buổi trước - Offline" tách Reading/Writing (điểm % GV tự chấm tay),
   * chỉ khác null với buổi teacherType=VIETNAMESE.
   */
  homeworkPreviousReadingScore: string | null;
  homeworkPreviousWritingScore: string | null;
  homeworkNext: string | null;
  /** V130 — "BTVN - Offline" (giao buổi sau) tách Reading/Writing, chỉ khác null với buổi teacherType=VIETNAMESE. */
  homeworkNextReading: string | null;
  homeworkNextWriting: string | null;
  /** V65 (2026-07-30, bổ sung ngoài SDD gốc): id BẢN GIAO (ExerciseAssignment), không phải id Exercise nguồn. */
  homeworkNextExerciseAssignmentId: number | null;
  homeworkNextExerciseTitle: string | null;
  /** V65: id BẢN GIAO (ReviewVideoAssignment, đổi tên từ homeworkNextReviewVideoSetId — trước V65 trỏ thẳng ReviewVideoSet). */
  homeworkNextReviewVideoAssignmentId: number | null;
  homeworkNextReviewVideoSetTitle: string | null;
  /** V137/V150 — "BTVN - Online - Reading/Writing" (mirror homeworkNextExerciseAssignmentId/Title), chỉ khác null với buổi teacherType=VIETNAMESE. */
  homeworkNextReadingExerciseAssignmentId: number | null;
  homeworkNextReadingExerciseTitle: string | null;
  homeworkNextWritingExerciseAssignmentId: number | null;
  homeworkNextWritingExerciseTitle: string | null;
  /** Hạn nộp BTVN buổi sau (lấy từ dueAt của bản giao) — bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-05. */
  homeworkNextDueAt: string | null;
  /** % tự tính từ exercise_attempts của buổi trước — không nhập tay được. */
  grammarPreviousProgress: string | null;
  /** % tự tính từ review_video_progress/submissions của buổi trước — không nhập tay được. */
  videoPreviousProgress: string | null;
  /** V137 — % tự động "BTVN buổi trước - Online - Reading/Writing" (mirror grammarPreviousProgress/videoPreviousProgress), chỉ khác null với buổi teacherType=VIETNAMESE. */
  readingPreviousProgress: string | null;
  writingPreviousProgress: string | null;
  /** BTVN buổi trước từng giao Offline (chữ tự do) — bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-06, phân biệt "BTVN buổi trước" có 3 loại (Offline/kênh Bài/kênh Video). Loại trừ với grammarPreviousProgress. */
  homeworkPreviousOfflineText: string | null;
  note: string | null;
  /** "Bài học hôm nay" của buổi (chỉ có ý nghĩa khi commentType=DAILY) — bổ sung ngoài SDD gốc, 2026-07-29. */
  lessonContent: string | null;
}

/** Mirror ExerciseAssignment record — 1 Bài lẻ trong Lô (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-22). */
export interface HomeworkSkillItemResponse {
  exerciseAssignmentId: number;
  title: string;
  progress: string | null;
  passed: boolean | null;
}

/** UC-64 (bổ sung ngoài SDD gốc, 2026-07-29) — Cổng phụ huynh xem tiến độ BTVN đã giao cho con, chỉ xem không phải giao diện làm bài. */
/** Cửa nộp muộn của 1 bản giao (bổ sung ngoài SDD gốc, 2026-10-19) — mirror LateSubmissionWindowResponse backend; deadline null = không giới hạn. */
export interface LateSubmissionWindow {
  allowed: boolean;
  deadline: string | null;
}

export interface HomeworkProgressResponse {
  commentId: number;
  classSessionId: number | null;
  commentDate: string;
  grammarAssignmentId: number | null;
  grammarTitle: string | null;
  grammarOfflineText: string | null;
  grammarProgress: string | null;
  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-06 — null khi grammarAssignmentId null (chưa giao/giao offline), phân biệt "đạt"/"chưa đạt" thay vì chỉ nhìn %. */
  grammarPassed: boolean | null;
  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-22 — % + đạt/chưa đạt của TỪNG Bài trong Lô (rỗng nếu không có Lô nào giao). */
  grammarItems: HomeworkSkillItemResponse[];
  /** "VOCAB_GRAMMAR" (buổi VIETNAMESE, hiện "Ngữ pháp") hoặc "LISTENING" (buổi FOREIGN, hiện "Nghe") — bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-22, dùng chọn nhãn/badge GV phụ trách cho card BTVN. */
  grammarSkillCategory: "VOCAB_GRAMMAR" | "LISTENING" | null;
  grammarDueAt: string | null;
  grammarLateSubmission: LateSubmissionWindow | null;
  grammarUnitTitle: string | null;
  /** Kênh Đọc hiểu (V137, chỉ áp dụng buổi teacherType=VIETNAMESE) — bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-22, mirror kênh Ngữ pháp ở trên (trước đây có dữ liệu nhưng chưa lộ ra Cổng phụ huynh). */
  readingAssignmentId: number | null;
  readingTitle: string | null;
  readingOfflineText: string | null;
  readingProgress: string | null;
  readingPassed: boolean | null;
  readingItems: HomeworkSkillItemResponse[];
  readingDueAt: string | null;
  readingLateSubmission: LateSubmissionWindow | null;
  readingUnitTitle: string | null;
  /** Kênh Viết — mirror readingXxx ở trên. */
  writingAssignmentId: number | null;
  writingTitle: string | null;
  writingOfflineText: string | null;
  writingProgress: string | null;
  writingPassed: boolean | null;
  writingItems: HomeworkSkillItemResponse[];
  writingDueAt: string | null;
  writingLateSubmission: LateSubmissionWindow | null;
  writingUnitTitle: string | null;
  /** V65 (2026-07-30, bổ sung ngoài SDD gốc): đổi tên từ videoSetId — giờ là id bản giao (ReviewVideoAssignment), không phải id ReviewVideoSet nguồn. */
  videoAssignmentId: number | null;
  videoTitle: string | null;
  videoProgress: string | null;
  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-06 — mirror grammarPassed. */
  videoPassed: boolean | null;
  /** "REFLEX" | "CONNECTION" — bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-22. */
  videoType: "REFLEX" | "CONNECTION" | null;
  videoTeacherType: "VIETNAMESE" | "FOREIGN" | null;
  videoDueAt: string | null;
  videoLateSubmission: LateSubmissionWindow | null;
  videoUnitTitle: string | null;
}

/** UC-18 — khớp ClassSessionResponse thật. */
export interface ClassSessionResponse {
  id: number;
  classId: number;
  sessionDate: string;
  startTime: string;
  endTime: string;
  roomId: number | null;
  roomName: string | null;
  primaryTeacherId: number | null;
  primaryTeacherName: string | null;
  sessionType: string;
  status: string;
  cancellationReason: string | null;
  rescheduledToSessionId: number | null;
  // V60 (bổ sung ngoài SDD gốc, 2026-07-29): loại GV (VIETNAMESE/FOREIGN, null nếu chưa xác định).
  // sessionNumber tính động (1-based, đếm cả CANCELLED) — dùng hiện "Buổi N".
  teacherType: "VIETNAMESE" | "FOREIGN" | null;
  sessionNumber: number;
}

/** UC-30 — khớp InvoiceResponse thật. */
export interface InvoiceItemResponse {
  id: number;
  description: string;
  amount: number;
}

export interface InvoiceResponse {
  id: number;
  invoiceNumber: string;
  studentId: number;
  studentFullName: string;
  studentCode: string;
  classEnrollmentId: number | null;
  payerParentId: number | null;
  billingPeriodFrom: string;
  billingPeriodTo: string;
  issueDate: string;
  dueDate: string;
  subtotal: number;
  discountTotal: number;
  taxAmount: number;
  totalAmount: number;
  paidAmount: number;
  outstandingAmount: number;
  status: "DRAFT" | "ISSUED" | "PARTIAL_PAID" | "PAID" | "OVERDUE" | "CANCELLED";
  qrCodeData: string | null;
  items: InvoiceItemResponse[];
}

/** UC-30 — khớp PaymentLinkResponse thật (link/QR payOS cho phần còn nợ). qrCode là chuỗi VietQR để tự vẽ ảnh. */
export interface PaymentLinkResponse {
  invoiceId: number;
  orderCode: number;
  amount: number;
  status: "PENDING" | "PAID" | "CANCELLED" | "EXPIRED";
  checkoutUrl: string | null;
  qrCode: string | null;
  bin: string | null;
  accountNumber: string | null;
  accountName: string | null;
  description: string | null;
  expiresAt: string;
}

/** Bảng tin — khớp NotificationResponse thật (thông báo hệ thống, không phải tin trường chung). */
export interface NotificationResponse {
  id: number;
  notificationType: string;
  title: string;
  content: string;
  entityType: string | null;
  entityId: number | null;
  priority: string;
  createdAt: string;
  readAt: string | null;
  /** Toạ độ điều hướng (Plan link hoá thông báo, 2026-09-22) — BE chỉ điền field có nghĩa với từng loại, còn lại null. */
  studentId: number | null;
  classId: number | null;
  exerciseAssignmentId: number | null;
  reviewVideoAssignmentId: number | null;
}

export function listMyChildren(): Promise<ChildResponse[]> {
  return apiRequest<ChildResponse[]>("/portal/parent/children");
}

export function listClassOptions(studentId: number): Promise<PortalClassOptionResponse[]> {
  return apiRequest<PortalClassOptionResponse[]>(`/portal/students/${studentId}/class-options`);
}

/** Dùng cho dropdown "Học kỳ" ở tab Lịch học & Chuyên cần — lọc buổi học/điểm danh theo [startDate, endDate] của kỳ chọn. */
export function listAcademicTerms(siteId: number): Promise<AcademicTermResponse[]> {
  return apiRequest<AcademicTermResponse[]>(`/academic-terms?siteId=${siteId}`);
}

export function listGrades(studentId: number, classId: number): Promise<GradeEntryResponse[]> {
  return apiRequest<GradeEntryResponse[]>(`/portal/parent/children/${studentId}/classes/${classId}/grades`);
}

export function listAttendance(studentId: number, classId: number): Promise<AttendanceMarkResponse[]> {
  return apiRequest<AttendanceMarkResponse[]>(`/portal/parent/children/${studentId}/classes/${classId}/attendance`);
}

export function listComments(studentId: number, classId: number): Promise<StudentCommentResponse[]> {
  return apiRequest<StudentCommentResponse[]>(`/portal/parent/children/${studentId}/classes/${classId}/comments`);
}

export function listSchedule(studentId: number, classId: number): Promise<ClassSessionResponse[]> {
  return apiRequest<ClassSessionResponse[]>(`/portal/parent/children/${studentId}/classes/${classId}/schedule`);
}

/** UC-64 (2026-07-29): Cổng phụ huynh xem tiến độ BTVN đã giao cho con (chỉ các buổi có giao BTVN). */
export function listHomeworkProgress(studentId: number, classId: number): Promise<HomeworkProgressResponse[]> {
  return apiRequest<HomeworkProgressResponse[]>(`/portal/parent/children/${studentId}/classes/${classId}/homework`);
}

/** UC-64 (2026-07-29): Học sinh tự xem điểm danh của chính mình theo lớp (self-service, suy studentId từ JWT) — khác listAttendance (Phụ huynh xem theo con+lớp cụ thể). */
export function listMyAttendance(classId: number): Promise<AttendanceMarkResponse[]> {
  return apiRequest<AttendanceMarkResponse[]>(`/students/me/classes/${classId}/attendance`);
}

/** UC-64 (2026-07-29): Học sinh tự xem nhận xét ĐÃ DUYỆT của chính mình theo lớp (self-service, suy studentId từ JWT) — khác listComments (Phụ huynh xem theo con+lớp cụ thể). */
export function listMyComments(classId: number): Promise<StudentCommentResponse[]> {
  return apiRequest<StudentCommentResponse[]>(`/students/me/classes/${classId}/comments`);
}

/** UC-59: Học sinh tự xem lịch học của chính mình (self-service, không cần studentId/classId — suy từ JWT) — khác listSchedule (Phụ huynh xem theo con+lớp cụ thể). */
export function listMySessions(fromDate?: string, toDate?: string, classId?: number): Promise<ClassSessionResponse[]> {
  const params = new URLSearchParams();
  if (fromDate) params.set("fromDate", fromDate);
  if (toDate) params.set("toDate", toDate);
  if (classId) params.set("classId", String(classId));
  const query = params.toString();
  return apiRequest<ClassSessionResponse[]>(`/students/me/sessions${query ? `?${query}` : ""}`);
}

export function listMyInvoices(): Promise<InvoiceResponse[]> {
  return apiRequest<InvoiceResponse[]>("/finance/invoices/my");
}

export function createInvoicePaymentLink(invoiceId: number): Promise<PaymentLinkResponse> {
  return apiRequest<PaymentLinkResponse>(`/finance/invoices/${invoiceId}/payment-link`, { method: "POST" });
}

export function listMyNotifications(page = 0, size = 20): Promise<Page<NotificationResponse>> {
  return apiRequest<Page<NotificationResponse>>(`/notifications?page=${page}&size=${size}`);
}

export function markNotificationRead(id: number): Promise<NotificationResponse> {
  return apiRequest<NotificationResponse>(`/notifications/${id}/read`, { method: "POST" });
}

/**
 * UC-23a — khớp ReviewVideoSetResponse thật. GET /api/classes/{classId}/review-video-sets tự trả
 * đúng phạm vi nhìn thấy của học sinh (V98: bộ đã gán tường minh cho lớp NÀY qua
 * ReviewVideoSetClassAssignment, chỉ status=PUBLISHED — BE tự lọc, Portal không cần gọi thêm
 * endpoint theo curriculum). 404 (không 403) nếu học sinh không thuộc lớp — không lộ tồn tại ngoài
 * phạm vi. curriculumId nay luôn khác null (V98, chỉ dùng lọc/tìm kiếm ở Kho Video, không phải điều
 * kiện hiển thị) — classId không còn trên response.
 */
export interface ReviewVideoSetResponse {
  id: number;
  code: string;
  title: string;
  videoType: "CONNECTION" | "REFLEX";
  curriculumId: number;
  subjectId: number | null;
  displayOrder: number;
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  publishedAt: string | null;
  createdBy: number;
  /** V98 — GV Việt Nam/nước ngoài phụ trách bộ video này. */
  teacherType: "VIETNAMESE" | "FOREIGN";
  /**
   * Bổ sung 2026-09-04 — tên Unit/SubTopic chứa Bộ video này (VD "UNIT 1: MY NEW SCHOOL" / "SUB TOPIC
   * 1: SCHOOL ACTIVITIES AND SUBJECTS"), mirror ExamResponse#unitTitle/subTopicTitle — Bộ đặt tên dễ
   * trùng lặp hình thức giữa nhiều Unit/SubTopic khác nhau. NULL khi Bộ chưa phân loại.
   */
  subTopicId: number | null;
  subTopicTitle: string | null;
  unitTitle: string | null;
}

export interface ReviewVideoResponse {
  id: number;
  reviewVideoSetId: number;
  sourceType: "YOUTUBE_URL" | "R2_VIDEO" | "R2_AUDIO";
  title: string;
  fileUrl: string;
  fileSizeBytes: number | null;
  durationSeconds: number;
  displayOrder: number;
  /** V59 — CONNECTION: % xem tối thiểu (mặc định 80). REFLEX (V168): ngưỡng % đạt viết/nói mỗi câu (mặc định 70). */
  completionThresholdPercent: number;
  /** V59 — chỉ có ý nghĩa với videoType=CONNECTION, mặc định 1. */
  requiredViewCount: number;
  /** V167 — chỉ có ý nghĩa với videoType=CONNECTION, mặc định 100 từ V218 (trước đó 70) — ngưỡng % (số lượt đạt/tổng lượt yêu cầu) để hiện popup nhắc giữa chừng. */
  sessionPassRatioThresholdPercent: number;
}

export interface ReviewVideoProgressResponse {
  reviewVideoId: number;
  watchedSeconds: number;
  durationSeconds: number;
  watchedPercent: number;
  completed: boolean;
  /** V59 — số lượt xem đã đạt completionThresholdPercent (rollup từ review_video_watch_sessions). */
  viewCount: number;
  requiredViewCount: number;
}

export function listReviewVideoSetsByClass(classId: number): Promise<ReviewVideoSetResponse[]> {
  return apiRequest<ReviewVideoSetResponse[]>(`/classes/${classId}/review-video-sets`);
}

/**
 * V65/V70 self-service (fix bug thiếu hạn nộp ở Portal, 2026-07-31) — hạn nộp (dueAt) của (các)
 * bộ Video Ôn tập đã được giao "BTVN buổi sau" cho lớp tôi đang học ACTIVE. Trước đây chỉ có
 * GET /api/classes/{classId}/review-video-assignments (yêu cầu quyền Giáo viên, Học sinh gọi bị
 * chặn) — không có nguồn nào đọc được dueAt cho Portal. Mirror AssignedExerciseResponse (bài ngữ pháp).
 */
export interface MyReviewVideoAssignmentResponse {
  assignmentId: number;
  reviewVideoSetId: number;
  reviewVideoSetTitle: string;
  videoType: "CONNECTION" | "REFLEX";
  classId: number;
  className: string;
  availableFrom: string;
  dueAt: string;
  /** V123 — ngày buổi học GV đã giao BTVN này — null với bản giao TRƯỚC V123. */
  sessionDate: string | null;
  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-13 — phân biệt "quá hạn nhưng còn cho nộp muộn" (còn thao tác được) với "quá hạn và đã khóa hẳn" (mirror AssignedExerciseResponse.lateSubmissionAllowed). */
  lateSubmissionAllowed: boolean;
  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-13 — hạn chót nộp muộn cụ thể (null = không giới hạn), mirror AssignedExerciseResponse.lateSubmissionDeadline. */
  lateSubmissionDeadline: string | null;
}

export function listMyReviewVideoAssignments(classId?: number): Promise<MyReviewVideoAssignmentResponse[]> {
  return apiRequest<MyReviewVideoAssignmentResponse[]>(`/students/me/review-video-assignments${classId ? `?classId=${classId}` : ""}`);
}

export function listReviewVideos(setId: number): Promise<ReviewVideoResponse[]> {
  return apiRequest<ReviewVideoResponse[]>(`/review-video-sets/${setId}/videos`);
}

/** UC-23a (V59): mở 1 LƯỢT xem mới — gọi khi mở/mở lại video CONNECTION, TRƯỚC lần reportProgress đầu tiên. sessionId dùng cho mọi lần reportProgress tiếp theo của lượt này. */
export interface StartWatchSessionResponse {
  sessionId: number;
}

export function startReviewVideoWatchSession(videoId: number, assignmentId: number): Promise<StartWatchSessionResponse> {
  return apiRequest<StartWatchSessionResponse>(`/review-videos/${videoId}/watch-sessions?assignmentId=${assignmentId}`, { method: "POST" });
}

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-06 — đọc lại tiến độ ĐÃ LƯU (không mở
 * lượt xem mới) — dùng để hiện đúng trạng thái đạt/chưa đạt ngay khi mở modal (không đợi report
 * sống) và để danh sách "Bài tập về nhà" tính đúng CONNECTION vào bộ đếm Cần hoàn thành/Đã nộp.
 */
export function getReviewVideoProgress(videoId: number, assignmentId: number): Promise<ReviewVideoProgressResponse> {
  return apiRequest<ReviewVideoProgressResponse>(`/review-videos/${videoId}/progress?assignmentId=${assignmentId}`);
}

/** UC-23a Main Flow bước 3 (V59): báo tiến độ xem (giây) cho ĐÚNG 1 lượt xem (watchSessionId) — BE tự lấy max(cũ, mới) trong phạm vi lượt đó, không bao giờ giảm. */
export function reportReviewVideoProgress(videoId: number, watchSessionId: number, watchedSeconds: number): Promise<ReviewVideoProgressResponse> {
  return apiRequest<ReviewVideoProgressResponse>(`/review-videos/${videoId}/progress`, {
    method: "PUT",
    body: JSON.stringify({ watchSessionId, watchedSeconds })
  });
}

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-13 — học sinh chủ động chọn "Dừng, xem
 * kết quả" ở popup ngưỡng (đã đạt sessionPassRatioThresholdPercent số lượt yêu cầu): tính hẳn là ĐÃ
 * HOÀN THÀNH (completed=true) dù chưa đủ 100% requiredViewCount, để thẻ BTVN bên ngoài + đếm "Cần
 * hoàn thành" phản ánh đúng ngay (BE validate lại tỷ lệ đã đạt ngưỡng, không tin thẳng client).
 */
export function stopReviewVideoEarly(videoId: number, assignmentId: number): Promise<ReviewVideoProgressResponse> {
  return apiRequest<ReviewVideoProgressResponse>(`/review-videos/${videoId}/stop-early?assignmentId=${assignmentId}`, { method: "POST" });
}

/**
 * 2026-10-17 (đã xác nhận với người dùng) — học sinh đã hoàn thành clip Kết nối chọn "Làm lại từ đầu": BE lưu trữ
 * các lượt cũ (vẫn xem được lịch sử ở trang thống kê) và đưa tiến độ/đáp án về 0. Sau khi hoàn thành, BE từ chối
 * mở lượt xem mới nếu chưa gọi hàm này.
 */
export function retakeReviewVideo(videoId: number, assignmentId: number): Promise<ReviewVideoProgressResponse> {
  return apiRequest<ReviewVideoProgressResponse>(`/review-videos/${videoId}/retake?assignmentId=${assignmentId}`, { method: "POST" });
}

/** UC-23b (V57) — câu hỏi gắn 1 mốc thời gian trong video REFLEX, mỗi câu tự có thời lượng ghi âm/số lần nộp lại riêng. */
export interface ReviewVideoQuestionResponse {
  id: number;
  reviewVideoId: number;
  timestampSeconds: number;
  prompt: string | null;
  maxRecordingSeconds: number;
  /** null = không giới hạn số lần nộp lại. */
  maxAttempts: number | null;
  displayOrder: number;
  /** V200 — dạng đề (SHORT/PART2/PET4/PICTURE); null = câu hỏi cũ. Học sinh không bao giờ nhận ảnh/mô tả tranh. */
  questionFormat?: "SHORT" | "PART2" | "PET4" | "PICTURE" | null;
}

export function listReviewVideoQuestions(videoId: number): Promise<ReviewVideoQuestionResponse[]> {
  return apiRequest<ReviewVideoQuestionResponse[]>(`/review-videos/${videoId}/questions`);
}

/** UC-23b (V57) — khớp ReviewVideoSubmissionResponse thật (dùng chung Học sinh xem bài của mình + Giáo viên chấm). 1 dòng = 1 attempt, giữ lịch sử. */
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
}

/**
 * UC-23b Main Flow bước 3 (V57): nộp audio trả lời cho 1 CÂU HỎI — nộp lại tạo attempt MỚI, giữ lịch sử
 * (không ghi đè); từ chối nếu đã hết maxAttempts của câu hỏi đó (409/422 từ BE).
 * integrityEvents (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-07-31, tùy chọn): UC-23b không có
 * "phiên bắt đầu ghi âm" ở backend nên sự kiện giám sát thoát ra ngoài trong lúc ghi âm được đệm ở client
 * (xem useIntegrityMonitor) rồi gửi kèm cùng lúc nộp, thay vì real-time như Exercise — xem
 * recordIntegrityEvents cho nhánh Exercise.
 */
export function submitReviewVideoQuestionAudio(
  questionId: number,
  assignmentId: number,
  audioUrl: string,
  integrityEvents?: RecordIntegrityEventsRequest
): Promise<ReviewVideoSubmissionResponse> {
  return apiRequest<ReviewVideoSubmissionResponse>(`/review-video-questions/${questionId}/submissions?assignmentId=${assignmentId}`, {
    method: "PUT",
    body: JSON.stringify({ audioUrl, integrityEvents: integrityEvents ?? null })
  });
}

/** Attempt MỚI NHẤT đã nộp cho 1 câu hỏi — trả về undefined (204) nếu chưa nộp lần nào. */
export function getMyLatestReviewVideoSubmission(questionId: number, assignmentId: number): Promise<ReviewVideoSubmissionResponse | undefined> {
  return apiRequest<ReviewVideoSubmissionResponse | undefined>(`/review-video-questions/${questionId}/submissions/latest?assignmentId=${assignmentId}`);
}

/**
 * V139 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-22) — UC-23b V2: tiến trình tuần tự
 * viết → AI chấm ngữ pháp → đạt → ghi âm → AI chấm nội dung → đạt của 1 câu hỏi Video phản xạ (REFLEX).
 * Không giới hạn số lần thử lại — nộp lại chỉ sửa đè dòng tiến trình hiện có (không giữ lịch sử như
 * ReviewVideoSubmissionResponse ở luồng cũ).
 */
export interface ReflexQuestionProgressResponse {
  questionId: number;
  answerText: string | null;
  writingScorePercent: number | null;
  /** V181 — nay CHỈ có giá trị khi AI chấm thất bại (thông báo lỗi); chấm thành công xem writingMarkedAnswer. */
  writingFeedback: string | null;
  /**
   * V181 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-16) — chính câu trả lời của học
   * sinh, có đánh dấu lỗi ngữ pháp/từ vựng bằng markup `{{err}}...{{/err}}` quanh phần lỗi — tự
   * regex-split để bôi đỏ/gạch chân khi hiện ra (xem renderHighlightedErrors trong ReflexVideoTaskPage.tsx),
   * đồng nhất cách hiển thị với speakingTranscript (V178). Thay cho feedback văn xuôi dài dòng trước đây.
   */
  writingMarkedAnswer: string | null;
  /**
   * V204 (bổ sung ngoài SDD gốc, bản bàn giao 30/9, §D.5) — "cách luyện" cho học sinh tự luyện, TÁCH khỏi
   * writingFeedback (vẫn cấm gợi ý sửa, dành cho giáo viên). NULL khi bài không có lỗi hoặc chưa chấm được
   * bằng rubric hỗ trợ trường này — chỉ hiện từ lần nộp thứ 2 trở đi (xem writingAttemptCount).
   */
  writingHint: string | null;
  writingPassed: boolean;
  writingAttemptCount: number;
  /**
   * V141 — gợi ý câu trả lời đã sửa lỗi ngữ pháp (CHỈ sửa lỗi trong câu học sinh viết, không phải câu
   * mẫu tự bịa). NULL khi đã đạt hoặc chưa nộp/chưa chấm được — chỉ hiện khi writingAttemptCount >= 3
   * VÀ vẫn chưa đạt.
   */
  writingCorrectedAnswer: string | null;
  audioUrl: string | null;
  speakingScorePercent: number | null;
  speakingFeedback: string | null;
  /**
   * V178 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-16) — transcript audio, có đánh dấu
   * lỗi ngữ pháp/từ vựng bằng markup `{{err}}...{{/err}}` quanh phần lỗi — tự regex-split để bôi
   * đỏ/gạch chân khi hiện ra, xem renderHighlightedErrors trong ReflexVideoTaskPage.tsx.
   */
  speakingTranscript: string | null;
  /** V204 — như writingHint, cho bước nói. */
  speakingHint: string | null;
  /** V178 — % từng tiêu chí rubric, tách riêng khỏi speakingFeedback (trước đây nhúng trong feedback). */
  speakingCriteriaScores: { criterion: string; percent: number }[] | null;
  /**
   * Bổ sung 2026-10-22 (đã xác nhận với người dùng) — chi tiết phát âm TỪNG TỪ/ÂM VỊ do Azure Pronunciation
   * Assessment chấm. Chỉ có khi lượt nói đi qua pipeline trực tiếp Groq+Claude+Azure — NULL khi chấm bằng
   * luồng cũ (9Router/Gemini) hoặc Azure lỗi. accuracyScore/errorType ở mức từ, phonemes ở mức âm vị
   * (ký hiệu gần ARPAbet, FE tự chuyển sang IPA để hiển thị — xem ARPABET_TO_IPA trong ReflexVideoTaskPage.tsx).
   */
  speakingPronunciationWords:
    | { word: string; accuracyScore: number | null; errorType: string | null; phonemes: { phoneme: string; accuracyScore: number | null }[] }[]
    | null;
  speakingPassed: boolean;
  speakingAttemptCount: number;
  /** true khi CẢ 2 bước đã đạt THẬT (điểm >= ngưỡng) — KHÁC questionFinalized (xem field đó). */
  questionPassed: boolean;
  /**
   * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-10-07 — đã dùng hết writingMaxAttempts lần
   * nộp bước viết mà vẫn CHƯA đạt ngưỡng %. true thì writingUnlocked cũng true (ghi âm vẫn được mở, chỉ
   * là mở do hết lượt chứ không phải đạt thật) — dùng để hiện "Hết lượt viết" thay vì "Đạt".
   */
  writingExhausted: boolean;
  /** Số lần nộp tối đa bước viết (mirror ReflexSequentialGradingService#MAX_STEP_ATTEMPTS). */
  writingMaxAttempts: number;
  /**
   * Bước viết đã "xong" (đạt thật HOẶC hết lượt) — dùng field này (KHÔNG dùng writingPassed) để quyết
   * định mở khoá panel ghi âm, vì hết lượt cũng phải mở khoá.
   */
  writingUnlocked: boolean;
  /** Như writingExhausted, cho bước nói. */
  speakingExhausted: boolean;
  /** Số lần nộp tối đa bước nói. */
  speakingMaxAttempts: number;
  /**
   * Câu hỏi đã "xong" (đạt thật CẢ 2 bước HOẶC bước nói hết lượt) — dùng field này (KHÔNG dùng
   * questionPassed) để quyết định mở khoá câu tiếp theo/chạy tiếp video, vì hết lượt bước nói cũng phải
   * cho qua câu, dù câu đó coi là KHÔNG đạt (questionPassed=false).
   */
  questionFinalized: boolean;
  updatedAt: string;
  /**
   * V222 — trạng thái chấm AI của bước viết khi server bật hàng đợi: PENDING = đang chờ chấm (hỏi lại tiến trình đến
   * khi hết PENDING, xem waitForReflexGrading), GRADED, FAILED = AI lỗi hết số lần thử (đã hoàn lượt, chờ giáo viên
   * chấm tay), REJECTED = bản ghi bị từ chối. NONE khi server chấm đồng bộ.
   */
  writingGradingStatus: ReflexGradingStatus;
  /** V222 — như writingGradingStatus, cho bước nói. */
  speakingGradingStatus: ReflexGradingStatus;
}

export type ReflexGradingStatus = "NONE" | "PENDING" | "GRADED" | "FAILED" | "REJECTED";

/** Bước 1: nộp câu trả lời viết, AI chấm ngữ pháp ngay (đạt ngưỡng % cấu hình theo video, mặc định 70). */
export function submitReflexWrittenAnswer(questionId: number, assignmentId: number, answerText: string): Promise<ReflexQuestionProgressResponse> {
  return apiRequest<ReflexQuestionProgressResponse>(`/review-video-questions/${questionId}/reflex-progress/writing?assignmentId=${assignmentId}`, {
    method: "PUT",
    body: JSON.stringify({ answerText })
  });
}

/** Bước 2 — CHỈ chấp nhận khi bước 1 đã đạt: nộp audio (đã upload sẵn qua uploadMedia), AI transcribe + chấm nội dung ngay. */
/** @param recordingFilter V199 — bản ghi đã qua bộ lọc thu âm (true) hay là bản thô (false); lưu lại để so sánh hai chế độ. */
export function submitReflexSpokenAnswer(questionId: number, assignmentId: number, audioUrl: string, recordingFilter: boolean): Promise<ReflexQuestionProgressResponse> {
  return apiRequest<ReflexQuestionProgressResponse>(`/review-video-questions/${questionId}/reflex-progress/speaking?assignmentId=${assignmentId}`, {
    method: "PUT",
    body: JSON.stringify({ audioUrl, recordingFilter })
  });
}

const REFLEX_GRADING_POLL_MS = 2000;
/** Hàng đợi thử lại tối đa 5 lần, mỗi lần AI có thể mất tới ~90 giây — chờ tối đa 10 phút rồi trả bản đang PENDING cho caller báo "vẫn đang chấm". */
const REFLEX_GRADING_MAX_WAIT_MS = 10 * 60 * 1000;

/**
 * V222 — server bật hàng đợi thì nộp bài trả về ngay với trạng thái PENDING; hàm này hỏi lại tiến trình đến khi bước
 * `step` của câu hỏi hết PENDING. Lỗi mạng tạm thời khi hỏi lại thì bỏ qua và hỏi tiếp (kết quả vẫn nằm ở server).
 */
export async function waitForReflexGrading(
  assignmentId: number,
  initial: ReflexQuestionProgressResponse,
  step: "writing" | "speaking"
): Promise<ReflexQuestionProgressResponse> {
  const statusOf = (p: ReflexQuestionProgressResponse) => (step === "writing" ? p.writingGradingStatus : p.speakingGradingStatus);
  let latest = initial;
  const deadline = Date.now() + REFLEX_GRADING_MAX_WAIT_MS;
  while (statusOf(latest) === "PENDING" && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, REFLEX_GRADING_POLL_MS));
    try {
      const all = await listMyReflexProgress(assignmentId);
      latest = all.find((p) => p.questionId === initial.questionId) ?? latest;
    } catch {
      // mạng chập chờn: hỏi lại ở vòng sau
    }
  }
  return latest;
}

/** V199 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-29) — công tắc bộ lọc thu âm ở Cài đặt hệ thống. */
export interface ReflexRecordingConfig {
  filterEnabled: boolean;
}

export function getReflexRecordingConfig(): Promise<ReflexRecordingConfig> {
  return apiRequest<ReflexRecordingConfig>("/reflex-recording-config");
}

/** Tiến trình đã lưu của MỌI câu hỏi thuộc video này trong lần giao đang mở — dùng để dựng lại đúng trạng thái khoá/mở khi vào/tải lại trang. */
export function listMyReflexProgress(assignmentId: number): Promise<ReflexQuestionProgressResponse[]> {
  return apiRequest<ReflexQuestionProgressResponse[]>(`/review-video-assignments/${assignmentId}/reflex-progress`);
}

/**
 * Bổ sung 2026-10-22 (đã xác nhận với người dùng) — tải lại byte audio ĐÃ GHI ÂM qua backend (không
 * qua apiRequest vì hàm đó luôn parse JSON) để vẽ dạng sóng âm. KHÔNG dùng để phát audio (vẫn phát qua
 * audioUrl trực tiếp như cũ) — chỉ vì Web Audio API cần fetch() đọc được byte, mà bucket lưu audio
 * (R2 public-base-url) không bật CORS cho việc đó, trong khi gọi API backend của chính hệ thống thì
 * không bị chặn CORS (cùng origin qua proxy dev/production).
 */
export async function fetchSpeakingAudioArrayBuffer(questionId: number, assignmentId: number): Promise<ArrayBuffer> {
  const token = getAccessToken();
  const res = await fetch(`/api/review-video-questions/${questionId}/reflex-progress/speaking-audio?assignmentId=${assignmentId}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
  if (!res.ok) throw new ApiError(res.status, res.statusText);
  return res.arrayBuffer();
}

/**
 * V76 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-04) — câu hỏi trắc nghiệm tự chấm
 * của video CONNECTION, hiện SAU KHI xem xong 1 lượt (khác REFLEX gắn mốc thời gian giữa video).
 * isCorrect luôn null ở đây (chưa nộp bài) — chỉ lộ đúng/sai sau khi submitReviewVideoConnectionAnswers.
 */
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

export function listReviewVideoConnectionQuestions(videoId: number): Promise<ReviewVideoConnectionQuestionResponse[]> {
  return apiRequest<ReviewVideoConnectionQuestionResponse[]>(`/review-videos/${videoId}/connection-questions`);
}

/**
 * Bổ sung ngoài SDD gốc (đã xác nhận với người dùng 2026-08-11) — chỉ trả về NHÓM câu hỏi đã gán cho
 * đúng lượt xem này (khác listReviewVideoConnectionQuestions trả toàn bộ ngân hàng câu hỏi của video).
 */
export function listReviewVideoConnectionQuestionsForSession(watchSessionId: number): Promise<ReviewVideoConnectionQuestionResponse[]> {
  return apiRequest<ReviewVideoConnectionQuestionResponse[]>(`/review-video-watch-sessions/${watchSessionId}/connection-questions`);
}

export interface ConnectionAnswerItem {
  questionId: number;
  selectedChoiceId: number;
}

export interface ConnectionAnswerResult {
  questionId: number;
  selectedChoiceId: number;
  correct: boolean;
  correctChoiceId: number | null;
}

/**
 * finalized=false: sai nhưng còn lượt thử — BE giữ nguyên watchSessionId, cho nộp lại CẢ FORM.
 * finalized=true: lượt đã kết thúc hẳn — `passed` mới có ý nghĩa (đúng 100% hay đã hết lượt thử mà
 * vẫn sai). Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-05 (V160).
 */
export interface ReviewVideoConnectionQuizResultResponse {
  results: ConnectionAnswerResult[];
  progress: ReviewVideoProgressResponse;
  finalized: boolean;
  passed: boolean;
  attemptsUsed: number;
  maxAttempts: number;
}

/**
 * Nộp TOÀN BỘ câu trả lời cho ĐÚNG 1 lượt xem (watchSessionId) — khớp cặp 1-1 "xem lượt nào, trả
 * lời lượt đó". BE chặn (422) nếu lượt chưa đạt ngưỡng xem hoặc lượt đó đã kết thúc hẳn rồi (xem
 * `finalized` — sai nhưng còn lượt thử thì KHÔNG bị chặn, có thể gọi lại API này để nộp lại cả form).
 */
export function submitReviewVideoConnectionAnswers(
  watchSessionId: number,
  answers: ConnectionAnswerItem[]
): Promise<ReviewVideoConnectionQuizResultResponse> {
  return apiRequest<ReviewVideoConnectionQuizResultResponse>(`/review-video-watch-sessions/${watchSessionId}/connection-answers`, {
    method: "PUT",
    body: JSON.stringify({ answers })
  });
}

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-07 — toàn bộ câu trả lời của học sinh
 * qua các lượt xem ĐÃ ĐẠT (qualified + quizPassed) của video CONNECTION/1 bản giao, dùng cho popup
 * "Hoàn thành"/"Kết quả" (xem ReviewVideoTaskModal) khi đạt ngưỡng sessionPassRatioThresholdPercent
 * giữa chừng hoặc hoàn thành đủ requiredViewCount. Khác ConnectionAnswerResult (chỉ id, vì popup
 * mỗi-lượt tự map với bộ câu hỏi đang fetch) — ở đây lượt cũ đã đóng nên trả kèm nội dung câu hỏi/lựa chọn.
 */
export interface ReviewVideoConnectionAnswerHistoryResponse {
  sessions: {
    watchSessionId: number;
    viewNumber: number;
    answers: {
      questionId: number;
      prompt: string;
      choices: { id: number; choiceLabel: string; content: string }[];
      selectedChoiceId: number;
      correctChoiceId: number | null;
      correct: boolean;
    }[];
  }[];
}

export function getReviewVideoConnectionAnswerHistory(videoId: number, assignmentId: number): Promise<ReviewVideoConnectionAnswerHistoryResponse> {
  return apiRequest<ReviewVideoConnectionAnswerHistoryResponse>(`/review-videos/${videoId}/connection-answer-history?assignmentId=${assignmentId}`);
}

/** Toàn bộ lịch sử các lần đã nộp cho 1 câu hỏi (mới nhất trước). */
export function listMyReviewVideoSubmissionHistory(questionId: number, assignmentId: number): Promise<ReviewVideoSubmissionResponse[]> {
  return apiRequest<ReviewVideoSubmissionResponse[]>(`/review-video-questions/${questionId}/submissions/history?assignmentId=${assignmentId}`);
}

/**
 * UC-40 (phía học viên): đề đã được giao cho (các) lớp tôi đang học —
 * self-service thật (KHÁC `GET /api/classes/{classId}/exercises`, hàm đó
 * chỉ dành cho Giáo viên của lớp, học sinh gọi vào luôn bị 403). Khớp
 * AssignedExerciseResponse thật — 3 field myLatestAttempt... cho biết
 * ngay đã làm/đang làm dở/đã có điểm, không cần gọi thêm API nào.
 */
export interface AssignedExerciseResponse {
  exerciseId: number;
  exerciseCode: string;
  title: string;
  exerciseType: "SELF_PRACTICE" | "ASSIGNED";
  assignmentId: number;
  classId: number;
  className: string;
  availableFrom: string;
  dueAt: string | null;
  lateSubmissionAllowed: boolean;
  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-13 — hạn chót nộp muộn cụ thể (null = không giới hạn). */
  lateSubmissionDeadline: string | null;
  myLatestAttemptId: number | null;
  myLatestAttemptStatus: "IN_PROGRESS" | "AUTO_GRADED" | "FULLY_GRADED" | null;
  myLatestTotalScore: number | null;
  /** V89, bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-05: BTVN <ngưỡng đạt phải làm lại — NULL khi chưa chấm xong (totalScore null). */
  myLatestPercentage: number | null;
  myLatestPassed: boolean | null;
  /** V123 — GV Việt Nam/nước ngoài phụ trách Đề chứa Bài này (Exam.teacherType). */
  teacherType: "VIETNAMESE" | "FOREIGN";
  /** V123 — ngày buổi học GV đã giao BTVN này (chọn ở Nhận xét học viên UC-21) — null với bản giao TRƯỚC V123. */
  sessionDate: string | null;
  /**
   * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-22 — true khi bấm làm lại được NGAY
   * (còn lượt theo allowRetake/maxAttempts, bản giao còn ACTIVE) — KHÔNG đòi hỏi lượt gần nhất phải
   * FULLY_GRADED trước, khác với suy luận cũ của FE (xem needsRetake/canRetryWhilePending ở
   * AssignmentsTab.tsx).
   */
  canStartNewAttempt: boolean;
  /**
   * V150 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-24) — NULL = bản giao lẻ 1 Bài
   * (hành vi cũ). Có giá trị = 1 trong N thẻ BTVN cùng thuộc 1 "Lô giao theo kỹ năng" (giáo viên chọn
   * 1 Lesson ở Nhận xét học viên, hệ thống giao TOÀN BỘ Bài Published cùng kỹ năng trong đó) — FE gom
   * các thẻ cùng homeworkBatchId thành 1 thẻ/1 màn làm bài liên tục, xem AssignmentsTab.tsx.
   */
  homeworkBatchId: number | null;
  /** V150 — điểm tối đa của Bài, dùng để cộng dồn % gộp trên thẻ/modal 1 Lô (xem BatchTakeExerciseModal). */
  exerciseTotalPoints: number;
  /** V150 — id/tên Lesson (Exam) + nhóm kỹ năng chứa Bài này, dùng dựng tiêu đề gộp cho 1 Lô (VD "Ngữ pháp — Lesson 1"). */
  examId: number;
  examTitle: string;
  skillCategory: "READING" | "WRITING" | "VOCAB_GRAMMAR" | "LISTENING" | null;
  /**
   * Bổ sung 2026-09-04 — tên Unit/SubTopic chứa Lesson (Exam) này (VD "UNIT 1: MY NEW SCHOOL" / "SUB
   * TOPIC 1: SCHOOL ACTIVITIES AND SUBJECTS") — Lesson đánh số lặp lại (Lesson 1, 2, 3...) giữa các
   * Unit/SubTopic khác nhau nên chỉ hiện examTitle dễ nhầm lẫn. NULL khi Exam chưa phân loại.
   */
  unitTitle: string | null;
  subTopicTitle: string | null;
}

export function listMyAssignedExercises(classId?: number): Promise<AssignedExerciseResponse[]> {
  return apiRequest<AssignedExerciseResponse[]>(`/students/me/exercises${classId ? `?classId=${classId}` : ""}`);
}

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-06 — chỉ lấy
 * allowRetake/maxAttempts/passThresholdPercent để hiện popup kết quả sau
 * khi nộp bài (số lượt còn lại để làm lại). Học sinh xem được đề đã được
 * giao cho mình (rào requireCanViewExercise ở BE, cùng rào listExerciseQuestions).
 */
export interface ExerciseMetaResponse {
  id: number;
  title: string;
  allowRetake: boolean;
  maxAttempts: number | null;
  passThresholdPercent: number;
  /** Bổ sung ngoài SDD gốc (đã xác nhận với người dùng 2026-08-22) — thời gian làm bài tính từ lúc mở
   * bài (ExerciseAttempt.startedAt), khác hạn nộp (dueAt). NULL = không giới hạn. */
  timeLimitMinutes: number | null;
  /** V226 (Nghe ép, đã xác nhận với người dùng 2026-11-09) — Bài chia thành các bài tập con, mỗi bài chấm riêng, chưa đạt phải làm lại. */
  forcedListening: boolean;
  tapescriptFirstUnlockAttempts: number;
  tapescriptUnlockStep: number;
}

export function getExercise(exerciseId: number): Promise<ExerciseMetaResponse> {
  return apiRequest<ExerciseMetaResponse>(`/exercises/${exerciseId}`);
}

/** UC-24/UC-27 (BE bổ sung): phương án chọn cho câu trắc nghiệm — CHỦ Ý không có isCorrect, chỉ lộ qua StudentAnswerResponse.correctChoiceIds sau khi nộp bài. */
export interface ExerciseQuestionChoiceResponse {
  id: number;
  choiceLabel: string;
  content: string;
  /** V143 — ảnh riêng cho lựa chọn (câu hỏi Listening dạng chọn đáp án bằng hình), NULL = đáp án chữ. */
  imageUrl: string | null;
  displayOrder: number;
}

/**
 * choices chỉ có giá trị với câu MULTIPLE_CHOICE/MULTIPLE_ANSWER/TRUE_FALSE — rỗng với
 * ESSAY/SPEAKING/FILL_IN_BLANK/WORD_BANK/SENTENCE_BUILDING. skill/audioUrl/referencePassage/
 * structuredContent/groupKey (V78, bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-04):
 * dùng để render Điền từ - Hộp từ vựng/Sắp xếp câu (structuredContent), audio prompt của Nghe
 * (skill=LISTENING), và gộp "Đọc hiểu — lưới" theo groupKey.
 */
export interface ExerciseQuestionResponse {
  id: number;
  exerciseId: number;
  questionId: number;
  questionType: string;
  questionContent: string;
  displayOrder: number;
  points: number;
  choices: ExerciseQuestionChoiceResponse[];
  skill: string | null;
  audioUrl: string | null;
  referencePassage: string | null;
  structuredContent: {
    blanks?: string[];
    chunks?: string[];
    /** Bổ sung 2026-10-21, đã xác nhận với người dùng — SAP_XEP_CAU: thứ tự xáo trộn CỐ ĐỊNH do GV soạn sẵn trong cột "Nội dung" (khớp tập từ với `chunks`, khác thứ tự) — có thì SentenceBuildingBlock hiện đúng thứ tự này thay vì tự xáo trộn ngẫu nhiên. */
    chunkOrder?: string[];
    wordBankOptions?: string[];
    wordBox?: string[];
    /** Bổ sung 2026-09-17, đã xác nhận với người dùng — chỉ có ở WORD_BANK: "text" = mỗi chỗ trống hiện ô nhập chữ tự do (học sinh gõ tay) thay vì <select> chọn sẵn (mirror ExerciseStudentPreviewModal#WordBankPreview). Thiếu field này (undefined) = hành vi cũ (dropdown). */
    inputMode?: "select" | "text";
    /** Bổ sung 2026-10-03 — "form" = Nghe điền phiếu thông tin (NGHE_PHIEU_THONG_TIN): giữ xuống dòng, hiện **chữ đậm**, mỗi ô nhận nhiều đáp án "a/b" và chuẩn hóa số/giờ khi chấm. */
    format?: "form";
    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-10-14 — dòng hướng dẫn TÙY CHỌN hiện phía
     * trên câu hỏi (chữ nghiêng, VD "Ex. 1: Fill in each blank..."), đọc từ cột Excel/Word "Hướng dẫn"
     * lúc soạn đề (xem QuestionImportService). Lúc đầu chỉ 4 kind đọc cột này (TRAC_NGHIEM,
     * TRAC_NGHIEM_VOICE, ANH_TRAC_NGHIEM, DIEN_TU_HOP_TU_VUNG, DIEN_TU_HOP_TU_VUNG_ANH,
     * DIEN_TU_DOAN_VAN, DIEN_TU_NHOM, DOC_HIEU_LUOI) — bổ sung
     * 2026-10-20 (đã xác nhận với người dùng — fix gap thật) mọi kind còn lại đều đọc được, kể cả
     * `format === "form"` (NGHE_PHIEU_THONG_TIN): field này giờ ưu tiên hơn `referencePassage` nếu có,
     * fallback về `referencePassage` (cột Transcript) cho dữ liệu cũ chưa điền cột "Hướng dẫn" (xem
     * TakeExerciseModal#WordBankBlock).
     */
    instruction?: string;
  } | null;
  groupKey: string | null;
  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-26 — ảnh minh họa dùng cho ESSAY/WORD_BANK/SENTENCE_BUILDING. */
  imageUrl: string | null;
  /** V226 (Nghe ép) — bài tập con chứa câu này, NULL với Bài thường. */
  sectionId: number | null;
  /** Nhãn số hiển thị TUỲ CHỌN (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-15) — VD
   * "14-15" khi câu này chiếm nhiều ô đánh số liền nhau trong đề gốc (IELTS "Questions 14 and 15 —
   * Choose TWO letters A-E"). null = hiện số thường theo displayOrder. */
  displayNumberLabel: string | null;
  /** Sửa lại 2026-11-15 (đã xác nhận với người dùng) — chỉ có ở MULTIPLE_ANSWER: số lượng đáp án
   * đúng (KHÔNG phải danh tính). FE dùng để giới hạn số ô được tick, mirror ràng buộc "số ô trả lời
   * cố định" của đề giấy IELTS thật. null với mọi loại câu khác. */
  multipleAnswerRequiredCount: number | null;
  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — nhãn "Phần A/B..." trong Bài này;
   * MỌI câu cùng 1 Phần mang CHUNG giá trị, null = không thuộc Phần nào (hiển thị phẳng như trước). */
  partLabel: string | null;
}

export function listExerciseQuestions(exerciseId: number): Promise<ExerciseQuestionResponse[]> {
  return apiRequest<ExerciseQuestionResponse[]>(`/exercises/${exerciseId}/questions`);
}

// ===================== UC-24/UC-27: Làm bài + nộp bài =====================

export interface ExerciseAttemptResponse {
  id: number;
  exerciseId: number;
  exerciseAssignmentId: number | null;
  studentId: number;
  attemptNumber: number;
  startedAt: string;
  submittedAt: string | null;
  autoGradeScore: number | null;
  manualGradeScore: number | null;
  totalScore: number | null;
  status: "IN_PROGRESS" | "AUTO_GRADED" | "FULLY_GRADED";
  isLateSubmission: boolean;
  /** V89, bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-05: NULL khi totalScore chưa có (chưa chấm xong). */
  percentage: number | null;
  passed: boolean | null;
}

/** Main Flow bước 1: mở lượt làm mới — LUÔN tạo attempt mới (không tự resume), chỉ gọi khi thật sự chưa có attempt nào hoặc muốn làm lại. */
export function startAttempt(exerciseId: number, assignmentId: number, reopenSectionIds?: number[]): Promise<ExerciseAttemptResponse> {
  // V226 (Nghe ép) — reopenSectionIds: các bài tập con ĐÃ ĐẠT muốn làm lại tự nguyện.
  const reopen = reopenSectionIds && reopenSectionIds.length > 0 ? `&reopenSectionIds=${reopenSectionIds.join(",")}` : "";
  return apiRequest<ExerciseAttemptResponse>(`/exercises/${exerciseId}/attempts?assignmentId=${assignmentId}${reopen}`, { method: "POST" });
}

export function getAttempt(attemptId: number): Promise<ExerciseAttemptResponse> {
  return apiRequest<ExerciseAttemptResponse>(`/attempts/${attemptId}`);
}

export interface SaveAnswerRequest {
  questionId: number;
  answerText?: string;
  selectedChoiceIds?: number[];
  audioAnswerUrl?: string;
  /** V78 — WORD_BANK (đáp án theo đúng thứ tự chỗ trống) / SENTENCE_BUILDING (thứ tự khối đã chọn). */
  structuredAnswer?: string[];
}

/**
 * correctChoiceIds/correctAnswerText/correctStructuredContent chỉ được điền khi attempt đã nộp
 * (không còn IN_PROGRESS) VÀ exercise.showCorrectAnswers=true. explanation điền thêm khi: câu KHÔNG
 * tự chấm được (ESSAY/SPEAKING, luôn hiện) HOẶC câu tự chấm được nhưng trả lời SAI (isCorrect=false)
 * — V54. structuredAnswer/correctStructuredContent (V78, bổ sung ngoài SDD gốc, đã xác nhận với
 * người dùng 2026-08-04): WORD_BANK/SENTENCE_BUILDING.
 *
 * UC-24/A4, UC-27/A2 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-05): nếu đề có
 * exercises.max_attempts, 3 field correctChoiceIds/correctAnswerText/correctStructuredContent (và
 * explanation cho câu tự chấm) CHỈ được điền từ lượt làm CUỐI CÙNG (attemptNumber == maxAttempts)
 * trở đi — các lượt trước dù isAutoGradable đã có isCorrect vẫn null hết 3 field trên. Chỉ áp dụng
 * cho câu tự chấm được (isAutoGradable=true) — ESSAY/SPEAKING không bị gate, giữ hành vi cũ.
 */
export interface StudentAnswerResponse {
  id: number;
  exerciseAttemptId: number;
  questionId: number;
  answerText: string | null;
  selectedChoiceIds: number[] | null;
  audioAnswerUrl: string | null;
  isAutoGradable: boolean;
  autoScore: number | null;
  isCorrect: boolean | null;
  correctChoiceIds: number[] | null;
  /** V54 — chỉ có ý nghĩa với câu FILL_IN_BLANK. */
  correctAnswerText: string | null;
  explanation: string | null;
  structuredAnswer: string[] | null;
  correctStructuredContent: { blanks?: string[]; chunks?: string[] } | null;
  /**
   * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-22 — điểm/nhận xét câu tự luận/nói
   * (ESSAY/SPEAKING) đã chấm (tay hoặc AI). NULL khi câu tự chấm được (xem autoScore/isCorrect thay)
   * HOẶC chưa được chấm (VD đang chờ AI/GV).
   */
  gradingScore: number | null;
  gradingMaxScore: number | null;
  gradingFeedback: string | null;
  gradingSource: "HUMAN" | "AI" | null;
  /**
   * V182 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-16, PILOT Khối 7 IELTS) — chính bài
   * viết của học sinh, đánh dấu lỗi bằng markup `{{mã|đoạn văn bản}}` (5 loại lỗi × 2 mức độ, xem
   * renderMarkedEssay trong TakeExerciseModal.tsx). NULL khi chưa chấm bằng rubric "v3" — khi đó vẫn
   * dùng gradingFeedback dạng văn bản như trước.
   */
  gradingMarkedAnswer: string | null;
  /** V182 — % từng tiêu chí rubric v3 (TR/TA, CC, LR, GRA...), tách riêng khỏi gradingFeedback. */
  gradingCriteriaScores: { criterion: string; percent: number }[] | null;
  /**
   * V196 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-22, Key Grammar filter 2) — NULL khi
   * Bài không gắn Key Grammar hoặc chưa chấm bằng rubric "v3". `redoRequired=true` → hiện dải cảnh báo
   * "cần viết lại bài".
   */
  gradingKeyGrammar:
    | { status: "pass" | "fail" | "unparsed"; correct: number; attempts: number; redoRequired: boolean; note: string | null }
    | null;
  /**
   * V177 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-15) — UC-24/UC-27 A2: câu này được
   * mang nguyên nội dung từ lượt làm TRƯỚC (đã đúng) sang lượt "Làm lại" hiện tại — hiện dạng chỉ xem/
   * khoá, không cho sửa (BE cũng chặn nếu cố gọi saveAnswer).
   */
  carriedOverFromPreviousAttempt: boolean;
}

/** Main Flow bước 2: trả lời 1 câu — ghi/ghi đè, gọi lại nhiều lần trong lúc attempt còn IN_PROGRESS. */
export function saveAnswer(attemptId: number, request: SaveAnswerRequest): Promise<StudentAnswerResponse> {
  return apiRequest<StudentAnswerResponse>(`/attempts/${attemptId}/answers`, { method: "POST", body: JSON.stringify(request) });
}

export function listAnswers(attemptId: number): Promise<StudentAnswerResponse[]> {
  return apiRequest<StudentAnswerResponse[]>(`/attempts/${attemptId}/answers`);
}

/** Main Flow bước 3-4: nộp bài — BE tự chấm trắc nghiệm ngay, chuyển AUTO_GRADED (còn câu tự luận/nói chờ chấm) hoặc FULLY_GRADED (toàn trắc nghiệm). */
export function submitAttempt(attemptId: number): Promise<ExerciseAttemptResponse> {
  return apiRequest<ExerciseAttemptResponse>(`/attempts/${attemptId}/submit`, { method: "POST" });
}

/**
 * V152 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-25) — UC-24/A4, UC-27/A2: học sinh
 * ĐÃ ĐẠT nhưng còn lượt làm lại (retake) tự nguyện dừng lại NGAY, đổi lại được xem đáp án đúng của
 * lượt vừa đạt (bình thường phải làm hết maxAttempts mới xem được). Đóng LUÔN bản giao — không hoàn
 * tác được, FE phải hỏi xác nhận trước khi gọi (xem TakeExerciseModal/BatchTakeExerciseModal).
 */
export function revealAndCloseAttempt(attemptId: number): Promise<ExerciseAttemptResponse> {
  return apiRequest<ExerciseAttemptResponse>(`/attempts/${attemptId}/reveal-and-close`, { method: "POST" });
}

// ===================== Giám sát thoát màn hình khi làm bài (bổ sung ngoài SDD gốc, xác nhận 2026-07-31) =====================

/** Khớp AttemptIntegrityEvent.EventType thật ở backend. */
export type IntegrityEventType = "OUT_OF_FOCUS" | "FULLSCREEN_EXITED";

export interface IntegrityEventInput {
  eventType: IntegrityEventType;
  startedAt: string;
  endedAt: string;
  userAgent?: string;
}

/** Khớp RecordIntegrityEventsRequest thật — chỉ gửi khoảng "thoát ra ngoài" ĐÃ KẾT THÚC, không gửi trạng thái đang diễn ra. */
export interface RecordIntegrityEventsRequest {
  events: IntegrityEventInput[];
}

export interface IntegrityEventBatchResponse {
  savedCount: number;
  totalViolationCount: number;
  totalViolationDurationSeconds: number;
  notifiedByThisBatch: boolean;
  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-06 — true = bài làm vừa bị hệ thống dừng ép do vượt ngưỡng vi phạm. */
  attemptStopped: boolean;
}

/** Bổ sung 2026-10-26 — gửi ngầm số giây học sinh thực sự ở trên màn hình làm bài, xem useActiveTimeTracker. Server trả 204, lượt đã nộp thì bỏ qua êm. */
export function recordActiveTime(attemptId: number, seconds: number): Promise<void> {
  return apiRequest<void>(`/attempts/${attemptId}/active-time`, {
    method: "POST",
    body: JSON.stringify({ seconds })
  });
}

/** Học sinh gửi theo lô các sự kiện thoát ra ngoài khi đang làm 1 lượt Exercise — dùng chung với useIntegrityMonitor. */
export function recordIntegrityEvents(attemptId: number, request: RecordIntegrityEventsRequest): Promise<IntegrityEventBatchResponse> {
  return apiRequest<IntegrityEventBatchResponse>(`/attempts/${attemptId}/integrity-events`, {
    method: "POST",
    body: JSON.stringify(request)
  });
}

/**
 * Bổ sung 2026-09-04 (đã xác nhận với người dùng) — luồng "Lô giao BTVN theo kỹ năng"
 * (BatchTakeExerciseModal): tự đếm vi phạm CỤC BỘ ở client, đủ ngưỡng thì tự nộp hết mọi Bài đang dở
 * (submitAttempt bình thường, không có API "nộp cả Lô" riêng) RỒI gọi API này ĐÚNG 1 LẦN để báo Giáo
 * viên phụ trách lớp — KHÔNG qua cơ chế đếm-ngưỡng real-time của recordIntegrityEvents (Bài lẻ), KHÔNG
 * báo phụ huynh. `representativeAttemptId` = attempt của Bài đầu tiên trong Lô, chỉ dùng để tra học
 * sinh/lớp — xem Javadoc AttemptIntegrityService#notifyTeachersForBatchViolation ở BE.
 */
export function notifyBatchIntegrityViolation(representativeAttemptId: number, violationCount: number): Promise<void> {
  return apiRequest<void>(`/attempts/${representativeAttemptId}/batch-integrity-violation-notify?violationCount=${violationCount}`, {
    method: "POST"
  });
}

// ===================== Gợi ý tapescript khi Nghe (bổ sung ngoài SDD gốc, xác nhận 2026-08-06) =====================

export interface ListeningPlayProgressResponse {
  playCount: number;
  hintUnlockThreshold: number;
  hintUnlocked: boolean;
}

/** V144 — gợi ý chỉ còn transcript (không còn lộ đáp án đúng/giải thích), xem Javadoc ListeningHintService#getHint. */
export interface ListeningHintResponse {
  transcript: string | null;
}

/** Gọi mỗi khi audio của 1 câu hỏi Nghe phát tới cuối (sự kiện `ended`) — KHÔNG gọi khi chỉ bấm Play/tạm dừng giữa chừng. */
export function recordListeningPlay(attemptId: number, questionId: number): Promise<ListeningPlayProgressResponse> {
  return apiRequest<ListeningPlayProgressResponse>(`/attempts/${attemptId}/listening-plays`, {
    method: "POST",
    body: JSON.stringify({ questionId })
  });
}

/** Chỉ gọi khi hintUnlocked=true (từ recordListeningPlay) — gọi thành công sẽ được backend ghi 1 lượt dùng gợi ý để thống kê. */
export function getListeningHint(attemptId: number, questionId: number): Promise<ListeningHintResponse> {
  return apiRequest<ListeningHintResponse>(`/attempts/${attemptId}/listening-hint?questionId=${questionId}`);
}

// ===================== Nghe ép (V226, bổ sung ngoài SDD gốc, xác nhận 2026-11-09) =====================

/** Kết quả 1 bài tập con. CỐ TÌNH không có câu nào đúng/sai — chỉ biết câu sai khi tapescript câu đó đã mở (unlockedQuestionIds). */
export interface SectionResultResponse {
  sectionId: number;
  title: string;
  displayOrder: number;
  passThresholdPercent: number;
  passed: boolean;
  latestScorePercent: number | null;
  /** NULL đến khi đạt lần đầu; sau đó là điểm đạt cao nhất. */
  bestScorePercent: number | null;
  failedAttemptsCount: number;
  /** NULL khi bài đã đạt. */
  attemptsUntilNextTapescript: number | null;
  unlockedQuestionIds: number[];
}

export interface SectionResultsResponse {
  sections: SectionResultResponse[];
  allPassed: boolean;
  /** Trung bình cộng điểm cao nhất các bài — chỉ có khi mọi bài đã đạt. */
  overallPercent: number | null;
  canRevealAnswers: boolean;
  answersRevealed: boolean;
}

export function getSectionResults(attemptId: number): Promise<SectionResultsResponse> {
  return apiRequest<SectionResultsResponse>(`/attempts/${attemptId}/section-results`);
}

/** Mỗi lần gọi thành công BE ghi 1 lượt xem (thống kê giáo viên) — chỉ gọi khi học sinh thật sự mở lời thoại. */
export function viewTapescript(attemptId: number, questionId: number): Promise<{ questionId: number; tapescript: string | null }> {
  return apiRequest<{ questionId: number; tapescript: string | null }>(`/attempts/${attemptId}/tapescripts/${questionId}/views`, { method: "POST" });
}

/**
 * UC-60: Kho tài liệu tham khảo — độc lập với Kho bài giảng (UC-23, gắn 1 bài giảng cụ
 * thể), chỉ gắn theo khung chương trình để "tự học thêm", không qua bài giảng nào.
 */
export interface CurriculumDocumentResponse {
  id: number;
  curriculumId: number;
  title: string;
  description: string | null;
  documentType: "VIDEO" | "PDF" | "AUDIO" | "SLIDE" | "IMAGE" | "OTHER";
  fileUrl: string;
  coverImageUrl: string | null;
  displayOrder: number;
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  createdBy: number;
}

/** Self-service — chỉ trả PUBLISHED, theo curriculum của (các) lớp tôi đang ghi danh ACTIVE (BE lọc sẵn). */
export function listMyDocuments(curriculumId?: number): Promise<CurriculumDocumentResponse[]> {
  return apiRequest<CurriculumDocumentResponse[]>(`/students/me/documents${curriculumId ? `?curriculumId=${curriculumId}` : ""}`);
}
