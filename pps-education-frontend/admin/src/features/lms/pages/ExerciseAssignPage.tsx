import React, { Suspense, lazy, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, ClipboardList, Download, Layers, Pencil, Plus, Scissors, Trash2, Upload, Users, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ApiError } from "@/lib/apiClient";
import { useApp } from "@/context/AppContext";
import { useEligibleClasses } from "@/features/academic/hooks/useEligibleClasses";
import { CurriculumResponse, listCurriculums } from "@/features/academic/api";
import {
  BookResponse,
  ExamResponse,
  ExamTeacherType,
  ExamType,
  ExerciseQuestionResponse,
  ExerciseResponse,
  ExerciseSkillCategory,
  QuestionResponse,
  SubTopicResponse,
  UnitResponse,
  UpdateExamRequest,
  UpdateExerciseRequest,
  assignExamToClass,
  assignExerciseQuestionsToPart,
  mergeWordBankQuestionsIntoOne,
  splitMergedWordBankQuestion,
  createExam,
  deleteExam,
  deleteExercise,
  exportExerciseQuestions,
  getExamQuestion,
  listBooks,
  listExamAssignedClasses,
  listExercisesByExam,
  listExerciseQuestions,
  listExams,
  listSubTopics,
  listUnits,
  loadExamCkeditorMultipartGroup,
  mergeQuestionsIntoMultipartGroup,
  publishExercise,
  reattachExerciseQuestionGroup,
  removeExerciseQuestion,
  removeExerciseQuestions,
  unassignExamFromClass,
  updateExam,
  updateExamCkeditorMultipartQuestions,
  updateExercise,
  updateExerciseQuestionPoints
} from "../api";
import CreateAndAssignExerciseModal, { ExerciseQuestionsStep } from "../components/CreateAndAssignExerciseModal";
import BulkMediaUploadModal from "../components/BulkMediaUploadModal";
import ExercisePreviewModal from "../components/ExercisePreviewModal";
import ExerciseStudentPreviewModal from "../components/ExerciseStudentPreviewModal";
import QuestionEditorForm from "../components/QuestionEditorForm";
import { isCkeditorAuthoredQuestion, summarizeQuestionContent } from "../ckeditor/blankParser";
import UnitSubTopicPicker from "../components/UnitSubTopicPicker";
import Button from "@/components/ui/Button";
import Badge from "@/components/ui/Badge";
import Modal from "@/components/ui/Modal";
import Select from "@/components/ui/Select";
import { downloadBlob } from "@/lib/xlsxTemplate";
import { useToast } from "@/lib/useToast";
import Toast from "@/components/ui/Toast";
import Pagination from "@/components/ui/Pagination";
import { useDialog } from "@/components/ui/DialogProvider";
import FloatingError from "@/components/ui/FloatingError";

const CkeditorWordBankComposer = lazy(() => import("../components/CkeditorWordBankComposer"));

const inputClass = "w-full bg-slate-50 border border-slate-200 text-sm p-2.5 rounded-lg focus:outline-none";
const labelClass = "text-[12px] uppercase font-bold text-slate-500 block mb-1";

const statusVariants: Record<ExerciseResponse["status"], "neutral" | "success" | "danger"> = {
  DRAFT: "neutral",
  PUBLISHED: "success",
  ARCHIVED: "danger"
};

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-10 — GV muốn xem/lọc nhanh xem các Bài
 * trong 1 Đề (Lesson) đã được gán đúng Nhóm kỹ năng chưa (VD 1 bài Nghe bị gán nhầm Từ vựng & Ngữ
 * pháp). Dùng lại ĐÚNG 4 giá trị ExerciseSkillCategory + label sẵn có ở assignModal.infoStep (không
 * tạo label mới trùng nghĩa).
 */
const skillCategoryBadgeVariants: Record<ExerciseSkillCategory, "info" | "success" | "warning" | "brand"> = {
  LISTENING: "info",
  READING: "success",
  WRITING: "warning",
  VOCAB_GRAMMAR: "brand"
};

/** Hậu tố khớp key i18n "assignModal.infoStep.skillCategory<Suffix>" đã có sẵn. */
const skillCategoryLabelSuffix: Record<ExerciseSkillCategory, string> = {
  LISTENING: "Listening",
  READING: "Reading",
  WRITING: "Writing",
  VOCAB_GRAMMAR: "VocabGrammar"
};

/**
 * Kho đề (UC-40, bổ sung ngoài SDD gốc, đã xác nhận với người dùng
 * 2026-07-30) — tái cấu trúc "Soạn & Giao đề" thành 2 cấp: "Đề" (Exam, VD
 * IELTS Grade 6 — gán 1 khung chương trình CHỈ để lọc/tìm kiếm, gán được
 * NHIỀU lớp) chứa nhiều "Bài" (Exercise, VD Unit 1 — giữ nguyên hạ tầng
 * câu hỏi/soạn đề nhanh/chấm bài). Đề gán lớp là điều kiện hiển thị DUY
 * NHẤT cho học sinh — giao bài thật (tự động cho cả lớp, hạn nộp = buổi
 * kế tiếp) chỉ xảy ra khi Giáo viên chọn 1 Bài đã Publish làm "BTVN buổi
 * sau" ở Nhận xét học viên (UC-21).
 */
export default function ExerciseAssignPage() {
  const { t } = useTranslation("lms-question-authoring");
  const { hasPermission } = useApp();
  const canManage = hasPermission("lms.exam.create");

  const [curriculums, setCurriculums] = useState<CurriculumResponse[]>([]);
  const [curriculumFilter, setCurriculumFilter] = useState<number | null>(null);
  const [teacherTypeFilter, setTeacherTypeFilter] = useState<ExamTeacherType | null>(null);
  // V144/V148 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-24) — lọc thêm theo Sách/Unit
  // để biết các Lesson nào thuộc Unit nào (BE /exams chưa hỗ trợ lọc theo bookId/unitId/subTopicId —
  // Exam chỉ lưu thẳng subTopicId, không có unitId/bookId — nên lọc phía FE: tải Sách theo Khối đang
  // chọn -> chọn 1 Sách thì tải Unit của Sách đó -> chọn 1 Unit thì tải Sub Topic để có tập subTopicId
  // cần khớp).
  const [bookFilterOptions, setBookFilterOptions] = useState<BookResponse[]>([]);
  const [bookFilter, setBookFilter] = useState<number | null>(null);
  const [unitFilterOptions, setUnitFilterOptions] = useState<UnitResponse[]>([]);
  const [unitFilter, setUnitFilter] = useState<number | null>(null);
  // Tập subTopicId dùng để lọc — khi đã chọn Unit cụ thể thì chỉ lấy subTopic của Unit đó; khi mới chọn
  // Sách (chưa chọn Unit) thì phải gộp subTopicId của TẤT CẢ Unit thuộc Sách đó, nếu không chọn Sách sẽ
  // không có tác dụng lọc gì cả (bug đã xác nhận với người dùng 2026-09-17 — trước đây chỉ tính set này
  // khi có unitFilter nên chọn riêng Sách bị rơi về "không lọc", hiện hết Đề/Video của cả Khung).
  const [filterSubTopicIds, setFilterSubTopicIds] = useState<Set<number> | null>(null);
  const [exams, setExams] = useState<ExamResponse[]>([]);
  const [loadingExams, setLoadingExams] = useState(false);
  const [selectedExamId, setSelectedExamId] = useState<number | null>(null);
  const [createExamOpen, setCreateExamOpen] = useState(false);
  const [bulkUploadOpen, setBulkUploadOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { message: toastMessage, showToast } = useToast();

  useEffect(() => {
    listCurriculums().then(setCurriculums).catch(() => undefined);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setBookFilter(null);
    if (!curriculumFilter) {
      setBookFilterOptions([]);
      return;
    }
    listBooks(curriculumFilter)
      .then((res) => !cancelled && setBookFilterOptions(res))
      .catch(() => !cancelled && setBookFilterOptions([]));
    return () => {
      cancelled = true;
    };
  }, [curriculumFilter]);

  useEffect(() => {
    let cancelled = false;
    setUnitFilter(null);
    if (!bookFilter) {
      setUnitFilterOptions([]);
      return;
    }
    listUnits(bookFilter)
      .then((res) => !cancelled && setUnitFilterOptions(res))
      .catch(() => !cancelled && setUnitFilterOptions([]));
    return () => {
      cancelled = true;
    };
  }, [bookFilter]);

  useEffect(() => {
    let cancelled = false;
    if (unitFilter) {
      listSubTopics(unitFilter)
        .then((subTopics) => !cancelled && setFilterSubTopicIds(new Set(subTopics.map((s) => s.id))))
        .catch(() => !cancelled && setFilterSubTopicIds(new Set()));
      return () => {
        cancelled = true;
      };
    }
    if (bookFilter) {
      listUnits(bookFilter)
        .then((units) => Promise.all(units.map((u) => listSubTopics(u.id).catch(() => [] as SubTopicResponse[]))))
        .then((perUnit) => !cancelled && setFilterSubTopicIds(new Set(perUnit.flat().map((s) => s.id))))
        .catch(() => !cancelled && setFilterSubTopicIds(new Set()));
      return () => {
        cancelled = true;
      };
    }
    setFilterSubTopicIds(null);
    return () => {
      cancelled = true;
    };
  }, [bookFilter, unitFilter]);

  // Đổi filter liên tiếp (Curriculum/TeacherType) trước khi request trước hoàn tất từng làm response cũ
  // về sau ghi đè state mới (selectedExamId nhảy lung tung -> tự kích lại loadExercises/loadAssignedClassCount
  // ở ExamDetailPanel liên hồi) — chỉ áp dụng response của lần gọi loadExams() mới nhất.
  const examsRequestIdRef = useRef(0);
  const loadExams = () => {
    const requestId = ++examsRequestIdRef.current;
    setLoadingExams(true);
    listExams(curriculumFilter ?? undefined, teacherTypeFilter ?? undefined)
      .then((res) => {
        if (requestId !== examsRequestIdRef.current) return;
        setExams(res);
        if (!res.some((e) => e.id === selectedExamId)) setSelectedExamId(res[0]?.id ?? null);
      })
      .catch((err) => {
        if (requestId !== examsRequestIdRef.current) return;
        setError(err instanceof ApiError ? err.message : t("assignPage.loadExamsFailed"));
      })
      .finally(() => {
        if (requestId === examsRequestIdRef.current) setLoadingExams(false);
      });
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(loadExams, [curriculumFilter, teacherTypeFilter]);

  const selectedExam = exams.find((e) => e.id === selectedExamId) ?? null;

  // V144/V148 — lọc thêm theo Sách/Unit (phía FE, xem ghi chú filterSubTopicIds ở trên) TRƯỚC khi phân trang.
  const unitFilteredExams = filterSubTopicIds
    ? exams.filter((e) => e.subTopicId != null && filterSubTopicIds.has(e.subTopicId))
    : exams;

  // "Kho đề" toàn khung chương trình có thể tăng lên hàng trăm Đề theo thời gian — backend GET
  // /exams chưa hỗ trợ phân trang, phân trang phía client. Reset về trang 1 mỗi khi đổi bộ lọc/tải lại.
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  useEffect(() => setPage(0), [exams, bookFilter, unitFilter]);
  const pageExams = unitFilteredExams.slice(page * pageSize, (page + 1) * pageSize);

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4 flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-bold font-display tracking-tight text-slate-900">{t("assignPage.title")}</h1>
          <p className="text-sm text-slate-500 mt-1">{t("assignPage.description")}</p>
        </div>
        {canManage && (
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => setBulkUploadOpen(true)}>
              <Upload className="w-3.5 h-3.5" />
              {t("bulkUpload.open")}
            </Button>
            <Button variant="primary" size="sm" onClick={() => setCreateExamOpen(true)}>
              <Plus className="w-3.5 h-3.5" />
              {t("assignPage.createExam")}
            </Button>
          </div>
        )}
      </div>

      {bulkUploadOpen && <BulkMediaUploadModal onClose={() => setBulkUploadOpen(false)} />}

      <FloatingError message={error} onClose={() => setError(null)} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 shadow-soft overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-100 bg-slate-50 grid grid-cols-2 gap-2">
            <Select
              value={curriculumFilter ?? ""}
              onChange={(e) => setCurriculumFilter(e.target.value ? Number(e.target.value) : null)}
              className={inputClass}
            >
              <option value="">{t("assignPage.allCurriculums")}</option>
              {curriculums.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} — {c.name}
                </option>
              ))}
            </Select>
            <Select
              value={teacherTypeFilter ?? ""}
              onChange={(e) => setTeacherTypeFilter(e.target.value ? (e.target.value as ExamTeacherType) : null)}
              className={inputClass}
            >
              <option value="">{t("assignPage.allTeacherTypes")}</option>
              {(["VIETNAMESE", "FOREIGN"] as ExamTeacherType[]).map((tt) => (
                <option key={tt} value={tt}>
                  {t(`assignPage.teacherTypeLabels.${tt}`)}
                </option>
              ))}
            </Select>
            {/* V148 — lọc thêm theo Sách. Luôn hiển thị (không còn ẩn/hiện theo điều kiện — dễ gây cảm
                giác thiếu bộ lọc) — chỉ khóa (disabled) tới khi đã chọn 1 Khung chương trình cụ thể. */}
            <Select
              value={bookFilter ?? ""}
              onChange={(e) => setBookFilter(e.target.value ? Number(e.target.value) : null)}
              className={inputClass}
              disabled={!curriculumFilter}
            >
              <option value="">{curriculumFilter ? t("assignPage.allBooks") : t("assignPage.bookFilterLocked")}</option>
              {bookFilterOptions.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title}
                </option>
              ))}
            </Select>
            {/* V144 — lọc thêm theo Unit, cùng nguyên tắc: luôn hiện, chỉ khóa tới khi đã chọn 1 Sách. */}
            <Select
              value={unitFilter ?? ""}
              onChange={(e) => setUnitFilter(e.target.value ? Number(e.target.value) : null)}
              className={inputClass}
              disabled={!bookFilter}
            >
              <option value="">{bookFilter ? t("assignPage.allUnits") : t("assignPage.unitFilterLocked")}</option>
              {unitFilterOptions.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.title}
                </option>
              ))}
            </Select>
          </div>

          {loadingExams ? (
            <p className="text-sm text-slate-500 p-6 text-center">{t("common.loading")}</p>
          ) : unitFilteredExams.length === 0 ? (
            <div className="flex flex-col items-center justify-center p-12 text-center text-slate-400 space-y-3">
              <Layers className="w-12 h-12 text-slate-300" />
              <p className="text-sm text-slate-400">
                {unitFilter ? t("assignPage.noExamsInUnit") : curriculumFilter ? t("assignPage.noExamsFiltered") : t("assignPage.noExamsAll")}
              </p>
            </div>
          ) : (
            <>
              <div className="divide-y divide-slate-100 overflow-y-auto max-h-[65vh]">
                {pageExams.map((exam) => (
                  <button
                    key={exam.id}
                    onClick={() => setSelectedExamId(exam.id)}
                    className={`w-full text-left px-4 py-3 hover:bg-slate-50/60 ${selectedExamId === exam.id ? "bg-brand-red/5 border-l-2 border-brand-red" : ""}`}
                  >
                    <p className="text-sm font-bold text-slate-800">{exam.title}</p>
                    <p className="text-[12px] text-slate-400 mt-0.5 font-mono">{exam.code} · {exam.curriculumCode}</p>
                    {/* Bổ sung 2026-09-04 (đã xác nhận với người dùng) — fix bug thật: Lesson đánh số lặp lại
                        (Lesson 1, 2, 3...) giữa nhiều Unit/SubTopic khác nhau, trước đây chỉ hiện subTopicTitle
                        (không hiện unitTitle) nên vẫn dễ nhầm khi 2 Unit khác nhau có SubTopic cùng số/tên. */}
                    {(exam.unitTitle || exam.subTopicTitle) && (
                      <p className="text-[12px] text-brand-red font-semibold mt-0.5">
                        {[exam.unitTitle, exam.subTopicTitle].filter(Boolean).join(" · ")}
                      </p>
                    )}
                    <p className="text-[12px] text-slate-400 mt-0.5">
                      {t(`assignPage.teacherTypeLabels.${exam.teacherType}`)} · {t(`assignPage.examTypeLabels.${exam.examType}`)}
                    </p>
                  </button>
                ))}
              </div>
              <Pagination
                page={page}
                pageSize={pageSize}
                totalElements={unitFilteredExams.length}
                itemLabel={t("assignPage.title")}
                onPageChange={setPage}
                onPageSizeChange={(size) => {
                  setPageSize(size);
                  setPage(0);
                }}
              />
            </>
          )}
        </div>

        <div className="lg:col-span-7">
          {!selectedExam ? (
            <div className="bg-white rounded-xl border border-slate-200 shadow-soft flex flex-col items-center justify-center p-12 text-center text-slate-400 space-y-3">
              <ClipboardList className="w-12 h-12 text-slate-300" />
              <p className="text-sm text-slate-400">{t("assignPage.selectExamPrompt")}</p>
            </div>
          ) : (
            <ExamDetailPanel
              exam={selectedExam}
              canManage={canManage}
              showToast={showToast}
              onUpdated={(updated) => setExams((prev) => prev.map((e) => (e.id === updated.id ? updated : e)))}
              onDeleted={loadExams}
            />
          )}
        </div>
      </div>

      {createExamOpen && (
        <CreateExamModal
          curriculums={curriculums}
          onClose={() => setCreateExamOpen(false)}
          onCreated={(exam) => {
            loadExams();
            setSelectedExamId(exam.id);
            showToast(t("assignPage.examCreatedToast"));
          }}
        />
      )}

      <Toast message={toastMessage} />
    </div>
  );
}

function CreateExamModal({
  curriculums,
  onClose,
  onCreated
}: {
  curriculums: CurriculumResponse[];
  onClose: () => void;
  onCreated: (exam: ExamResponse) => void;
}) {
  const { t } = useTranslation("lms-question-authoring");
  const [code, setCode] = useState("");
  const [title, setTitle] = useState("");
  const [curriculumId, setCurriculumId] = useState<number | null>(curriculums[0]?.id ?? null);
  const [teacherType, setTeacherType] = useState<ExamTeacherType | "">("");
  const [examType, setExamType] = useState<ExamType | "">("");
  const [subTopicId, setSubTopicId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!code.trim() || !title.trim() || !curriculumId || !teacherType || !examType) {
      setError(t("assignPage.createExamModal.requiredFields"));
      return;
    }
    setSubmitting(true);
    try {
      const created = await createExam({
        code: code.trim(),
        title: title.trim(),
        curriculumId,
        teacherType,
        examType,
        subTopicId: subTopicId ?? undefined
      });
      onCreated(created);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("assignPage.createExamModal.createFailed"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={t("assignPage.createExamModal.title")} size="md">
      <FloatingError message={error} onClose={() => setError(null)} />
      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <label className={labelClass}>{t("assignPage.createExamModal.examCodeLabel")}</label>
          <input value={code} onChange={(e) => setCode(e.target.value)} className={`${inputClass} font-mono`} placeholder={t("assignPage.createExamModal.examCodePlaceholder")} />
        </div>
        <div>
          <label className={labelClass}>{t("assignPage.createExamModal.examTitleLabel")}</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} placeholder={t("assignPage.createExamModal.examTitlePlaceholder")} />
        </div>
        <div>
          <label className={labelClass}>{t("assignPage.createExamModal.curriculumLabel")}</label>
          <Select
            value={curriculumId ?? ""}
            onChange={(e) => {
              setCurriculumId(e.target.value ? Number(e.target.value) : null);
              setSubTopicId(null);
            }}
            className={inputClass}
          >
            <option value="">{t("assignPage.createExamModal.curriculumPlaceholder")}</option>
            {curriculums.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} — {c.name}
              </option>
            ))}
          </Select>
        </div>
        <UnitSubTopicPicker curriculumId={curriculumId} value={subTopicId} onChange={setSubTopicId} />
        <div>
          <label className={labelClass}>{t("assignPage.createExamModal.teacherTypeLabel")}</label>
          <Select value={teacherType} onChange={(e) => setTeacherType(e.target.value as ExamTeacherType | "")} className={inputClass}>
            <option value="">{t("assignPage.createExamModal.teacherTypePlaceholder")}</option>
            {(["VIETNAMESE", "FOREIGN"] as ExamTeacherType[]).map((tt) => (
              <option key={tt} value={tt}>
                {t(`assignPage.teacherTypeLabels.${tt}`)}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <label className={labelClass}>{t("assignPage.createExamModal.examTypeLabel")}</label>
          <Select value={examType} onChange={(e) => setExamType(e.target.value as ExamType | "")} className={inputClass}>
            <option value="">{t("assignPage.createExamModal.examTypePlaceholder")}</option>
            {(["REVIEW", "HOMEWORK"] as ExamType[]).map((et) => (
              <option key={et} value={et}>
                {t(`assignPage.examTypeLabels.${et}`)}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="submit" variant="primary" size="sm" disabled={submitting}>
            {submitting ? t("common.creating") : t("assignPage.createExamModal.submit")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function EditExamModal({
  exam,
  onClose,
  onUpdated
}: {
  exam: ExamResponse;
  onClose: () => void;
  onUpdated: (exam: ExamResponse) => void;
}) {
  const { t } = useTranslation("lms-question-authoring");
  const [title, setTitle] = useState(exam.title);
  const [teacherType, setTeacherType] = useState<ExamTeacherType>(exam.teacherType);
  const [examType, setExamType] = useState<ExamType>(exam.examType);
  const [subTopicId, setSubTopicId] = useState<number | null>(exam.subTopicId);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError(t("assignPage.editExamModal.titleRequired"));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const request: UpdateExamRequest = { title: title.trim(), teacherType, examType, subTopicId: subTopicId ?? undefined };
      const updated = await updateExam(exam.id, request);
      onUpdated(updated);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("assignPage.editExamModal.updateFailed"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={t("assignPage.editExamModal.modalTitle", { code: exam.code })} size="md">
      <FloatingError message={error} onClose={() => setError(null)} />
      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <label className={labelClass}>{t("assignPage.editExamModal.examTitleLabel")}</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} placeholder={t("assignPage.editExamModal.examTitlePlaceholder")} />
        </div>
        <div>
          <label className={labelClass}>{t("assignPage.editExamModal.teacherTypeLabel")}</label>
          <Select value={teacherType} onChange={(e) => setTeacherType(e.target.value as ExamTeacherType)} className={inputClass}>
            {(["VIETNAMESE", "FOREIGN"] as ExamTeacherType[]).map((tt) => (
              <option key={tt} value={tt}>
                {t(`assignPage.teacherTypeLabels.${tt}`)}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <label className={labelClass}>{t("assignPage.editExamModal.examTypeLabel")}</label>
          <Select value={examType} onChange={(e) => setExamType(e.target.value as ExamType)} className={inputClass}>
            {(["REVIEW", "HOMEWORK"] as ExamType[]).map((et) => (
              <option key={et} value={et}>
                {t(`assignPage.examTypeLabels.${et}`)}
              </option>
            ))}
          </Select>
        </div>
        <UnitSubTopicPicker curriculumId={exam.curriculumId} value={subTopicId} currentLabel={exam.subTopicTitle} onChange={setSubTopicId} />
        <p className="text-[12px] text-slate-400 italic">
          {t("assignPage.editExamModal.immutableHint", { code: exam.code, curriculumCode: exam.curriculumCode })}
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            {t("common.cancelShort")}
          </Button>
          <Button type="submit" variant="primary" size="sm" disabled={submitting}>
            {submitting ? t("common.saving") : t("questionEditorForm.submitUpdate")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-04 — sửa lại thông tin 1 Bài đã soạn (trước đây chỉ tạo được, không sửa được). */
function EditExerciseModal({
  exercise,
  onClose,
  onUpdated
}: {
  exercise: ExerciseResponse;
  onClose: () => void;
  onUpdated: (exercise: ExerciseResponse) => void;
}) {
  const { t } = useTranslation("lms-question-authoring");
  const [title, setTitle] = useState(exercise.title);
  const [totalPoints, setTotalPoints] = useState(String(exercise.totalPoints));
  const [allowRetake, setAllowRetake] = useState(exercise.allowRetake);
  const [maxAttempts, setMaxAttempts] = useState(exercise.maxAttempts != null ? String(exercise.maxAttempts) : "");
  const [showCorrectAnswers, setShowCorrectAnswers] = useState(exercise.showCorrectAnswers);
  const [passThresholdPercent, setPassThresholdPercent] = useState(String(exercise.passThresholdPercent));
  /**
   * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-10 — cho sửa Nhóm kỹ năng nhưng CHỈ khi
   * Bài chưa có câu hỏi (skillCategory khóa loại câu hỏi được soạn — xem
   * CreateAndAssignExerciseModal.tsx). Tự tải danh sách câu hỏi khi mở modal (không phụ thuộc state
   * `questions` của ExerciseRow cha, có thể đang null nếu GV chưa mở rộng dòng) để biết khóa Select hay
   * không — hasQuestions=null nghĩa là đang tải, coi như khóa cho tới khi biết chắc.
   */
  const [skillCategory, setSkillCategory] = useState<ExerciseSkillCategory>(
    exercise.skillCategory ?? (exercise.examTeacherType === "FOREIGN" ? "LISTENING" : "READING")
  );
  const [hasQuestions, setHasQuestions] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    listExerciseQuestions(exercise.id)
      .then((qs) => setHasQuestions(qs.length > 0))
      .catch(() => setHasQuestions(true));
  }, [exercise.id]);

  const skillCategoryLocked = hasQuestions !== false;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !totalPoints) {
      setError(t("assignPage.editExerciseModal.requiredFields"));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const request: UpdateExerciseRequest = {
        title: title.trim(),
        subjectId: exercise.subjectId ?? undefined,
        totalPoints: Number(totalPoints),
        allowRetake,
        maxAttempts: allowRetake && maxAttempts ? Number(maxAttempts) : undefined,
        showCorrectAnswers,
        passThresholdPercent: passThresholdPercent ? Number(passThresholdPercent) : undefined,
        skillCategory: skillCategoryLocked ? undefined : skillCategory
      };
      const updated = await updateExercise(exercise.id, request);
      onUpdated(updated);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("assignPage.editExerciseModal.updateFailed"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={t("assignPage.editExerciseModal.modalTitle", { code: exercise.code })} size="md">
      <FloatingError message={error} onClose={() => setError(null)} />
      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <label className={labelClass}>{t("assignPage.editExerciseModal.exerciseTitleLabel")}</label>
          <textarea
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className={`${inputClass} resize-y`}
            rows={3}
          />
        </div>
        <div>
          <label className={labelClass}>{t("assignModal.infoStep.skillCategoryLabel")}</label>
          {skillCategoryLocked ? (
            <div className={`${inputClass} bg-slate-100 text-slate-500`}>
              {exercise.skillCategory
                ? t(`assignModal.infoStep.skillCategory${skillCategoryLabelSuffix[exercise.skillCategory]}`)
                : t("assignPage.examDetail.noSkillCategory")}
            </div>
          ) : (
            <Select value={skillCategory} onChange={(e) => setSkillCategory(e.target.value as ExerciseSkillCategory)} className={inputClass}>
              {exercise.examTeacherType === "FOREIGN" ? (
                <option value="LISTENING">{t("assignModal.infoStep.skillCategoryListening")}</option>
              ) : (
                <>
                  <option value="READING">{t("assignModal.infoStep.skillCategoryReading")}</option>
                  <option value="WRITING">{t("assignModal.infoStep.skillCategoryWriting")}</option>
                  <option value="VOCAB_GRAMMAR">{t("assignModal.infoStep.skillCategoryVocabGrammar")}</option>
                </>
              )}
            </Select>
          )}
          <p className="text-[12px] text-slate-400 italic mt-1">
            {hasQuestions === null
              ? t("common.loading")
              : skillCategoryLocked
                ? t("assignPage.editExerciseModal.skillCategoryLockedHint")
                : t("assignPage.editExerciseModal.skillCategoryEditableHint")}
          </p>
        </div>
        <div>
          <label className={labelClass}>{t("assignPage.editExerciseModal.totalPointsLabel")}</label>
          <input type="number" min={0} value={totalPoints} onChange={(e) => setTotalPoints(e.target.value)} className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>{t("assignPage.editExerciseModal.passThresholdLabel")}</label>
          <input
            type="number"
            min={0}
            max={100}
            value={passThresholdPercent}
            onChange={(e) => setPassThresholdPercent(e.target.value)}
            className={inputClass}
          />
        </div>
        <div>
          <label className="flex items-center gap-1.5 text-[13px] font-bold text-slate-600">
            <input type="checkbox" checked={showCorrectAnswers} onChange={(e) => setShowCorrectAnswers(e.target.checked)} />
            {t("assignPage.editExerciseModal.showCorrectAnswersCheckbox")}
          </label>
        </div>
        <div>
          <label className="flex items-center gap-1.5 text-[13px] font-bold text-slate-600">
            <input type="checkbox" checked={allowRetake} onChange={(e) => setAllowRetake(e.target.checked)} />
            {t("assignPage.editExerciseModal.allowRetakeCheckbox")}
          </label>
        </div>
        {allowRetake && (
          <div>
            <label className={labelClass}>{t("assignPage.editExerciseModal.maxAttemptsLabel")}</label>
            <input type="number" min={1} value={maxAttempts} onChange={(e) => setMaxAttempts(e.target.value)} className={inputClass} />
          </div>
        )}
        <p className="text-[12px] text-slate-400 italic">{t("assignPage.editExerciseModal.immutableHint", { code: exercise.code })}</p>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            {t("common.cancelShort")}
          </Button>
          <Button type="submit" variant="primary" size="sm" disabled={submitting}>
            {submitting ? t("common.saving") : t("questionEditorForm.submitUpdate")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-04 — vá gap: trước đây soạn xong 1 Bài
 * (hoặc đóng modal giữa chừng, tạo Bài "trống" như ảnh chụp người dùng gửi) thì không còn cách nào
 * gắn thêm câu hỏi. Tái dùng nguyên ExerciseQuestionsStep đã có (soạn câu hỏi mới/nhập Excel-Word/
 * lưới đọc hiểu) — V83: không còn cần suy luận/hỏi lại loại câu hỏi FOREIGN ở đây nữa, kind-picker
 * của QuestionEditorForm bên trong ExerciseQuestionsStep đã tự giới hạn đúng 2 kind cho FOREIGN.
 */
function AddQuestionsModal({
  exercise,
  teacherType,
  onClose,
  onDone
}: {
  exercise: ExerciseResponse;
  teacherType: ExamTeacherType;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation("lms-question-authoring");
  const [error, setError] = useState<string | null>(null);

  return (
    // Bổ sung ngoài SDD gốc, đã xác nhận với người dùng — "xl" (mirror CreateAndAssignExerciseModal.tsx)
    // từ khi ExerciseQuestionsStep có thêm tab "Soạn tự do (CKEditor5)" cần nhiều chiều ngang hơn.
    <Modal open onClose={onClose} title={t("assignPage.addQuestionsModal.modalTitle", { code: exercise.code })} size="xl">
      <FloatingError message={error} onClose={() => setError(null)} />
      <ExerciseQuestionsStep exercise={exercise} teacherType={teacherType} onDone={onDone} onError={setError} onClose={onClose} />
    </Modal>
  );
}

function ExamDetailPanel({
  exam,
  canManage,
  showToast,
  onUpdated,
  onDeleted
}: {
  exam: ExamResponse;
  canManage: boolean;
  showToast: (msg: string) => void;
  onUpdated: (exam: ExamResponse) => void;
  onDeleted: () => void;
}) {
  const { t } = useTranslation("lms-question-authoring");
  const [exercises, setExercises] = useState<ExerciseResponse[]>([]);
  const [loadingExercises, setLoadingExercises] = useState(false);
  // Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-10 — lọc phía FE (Bài đã tải đủ cho 1
  // Đề, không cần gọi lại API) theo Nhóm kỹ năng, để GV rà soát nhanh Bài nào trong Đề đang bị gán
  // sai/thiếu kỹ năng.
  const [skillFilter, setSkillFilter] = useState<ExerciseSkillCategory | "">("");
  const filteredExercises = skillFilter ? exercises.filter((e) => e.skillCategory === skillFilter) : exercises;
  const [createExerciseOpen, setCreateExerciseOpen] = useState(false);
  const [assignClassOpen, setAssignClassOpen] = useState(false);
  const [editExamOpen, setEditExamOpen] = useState(false);
  const [assignedClassCount, setAssignedClassCount] = useState<number | null>(null);
  const [deletingExam, setDeletingExam] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { confirmDialog } = useDialog();

  // exam.id đổi liên tục khi người dùng đổi filter nhanh (Curriculum/Sách/Unit) trước khi request
  // trước hoàn tất -> response cũ về sau có thể ghi đè danh sách Bài của Đề đang chọn hiện tại. Chỉ
  // áp dụng response của lần gọi mới nhất cho mỗi hàm (bao gồm cả khi gọi thủ công để refresh sau khi
  // tạo/gán, không chỉ từ effect [exam.id] bên dưới).
  const exercisesRequestIdRef = useRef(0);
  const assignedClassCountRequestIdRef = useRef(0);

  const loadExercises = () => {
    const requestId = ++exercisesRequestIdRef.current;
    setLoadingExercises(true);
    listExercisesByExam(exam.id)
      .then((res) => {
        if (requestId !== exercisesRequestIdRef.current) return;
        setExercises(res);
      })
      .catch((err) => {
        if (requestId !== exercisesRequestIdRef.current) return;
        setError(err instanceof ApiError ? err.message : t("assignPage.examDetail.loadExercisesFailed"));
      })
      .finally(() => {
        if (requestId === exercisesRequestIdRef.current) setLoadingExercises(false);
      });
  };

  const loadAssignedClassCount = () => {
    const requestId = ++assignedClassCountRequestIdRef.current;
    listExamAssignedClasses(exam.id)
      .then((cls) => {
        if (requestId === assignedClassCountRequestIdRef.current) setAssignedClassCount(cls.length);
      })
      .catch(() => undefined);
  };

  useEffect(() => {
    loadExercises();
    loadAssignedClassCount();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exam.id]);

  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-04 — "Xóa Đề" (soft-delete), backend tự chặn nếu còn Bài chưa lưu trữ. */
  const handleDeleteExam = async () => {
    if (!(await confirmDialog(t("assignPage.examDetail.deleteExamConfirm", { title: exam.title, code: exam.code }), { danger: true }))) {
      return;
    }
    setDeletingExam(true);
    setError(null);
    try {
      await deleteExam(exam.id);
      showToast(t("assignPage.examDetail.examDeletedToast"));
      onDeleted();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("assignPage.examDetail.deleteExamFailed"));
    } finally {
      setDeletingExam(false);
    }
  };

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-soft overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100 bg-slate-50 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-sm font-bold text-slate-800">{exam.title}</p>
            <p className="text-[12px] text-slate-400 font-mono mt-0.5">{exam.code} · {exam.curriculumCode}</p>
            {/* Bổ sung 2026-09-04 — xem ghi chú ở danh sách Lesson bên trái: thêm unitTitle để phân biệt Lesson trùng tên giữa các Unit khác nhau. */}
            {(exam.unitTitle || exam.subTopicTitle) && (
              <p className="text-[12px] text-brand-red font-semibold mt-0.5">{[exam.unitTitle, exam.subTopicTitle].filter(Boolean).join(" · ")}</p>
            )}
          </div>
          {canManage && (
            <div className="flex items-center gap-2 shrink-0">
              <button onClick={() => setEditExamOpen(true)} title={t("assignPage.examDetail.editExamTooltip")} className="text-slate-400 hover:text-brand-red">
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button onClick={handleDeleteExam} disabled={deletingExam} title={t("assignPage.examDetail.deleteExamTooltip")} className="text-slate-400 hover:text-rose-600 disabled:opacity-50">
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
        <div className="flex items-center justify-between flex-wrap gap-2">
          <button
            onClick={() => setAssignClassOpen(true)}
            className="flex items-center gap-1.5 text-[13px] font-bold text-brand-red hover:underline"
          >
            <Users className="w-3.5 h-3.5" />
            {assignedClassCount == null
              ? t("assignPage.examDetail.assignedClassLoading")
              : t("assignPage.examDetail.assignedClassCount", { count: assignedClassCount })}{" "}
            {t("assignPage.examDetail.manageSuffix")}
          </button>
          <div className="flex items-center gap-2 ml-auto">
            <Select
              value={skillFilter}
              onChange={(e) => setSkillFilter(e.target.value as ExerciseSkillCategory | "")}
              className="bg-slate-50 border border-slate-200 text-sm p-2.5 rounded-lg focus:outline-none"
            >
              <option value="">{t("assignPage.examDetail.allSkillCategories")}</option>
              <option value="LISTENING">{t("assignModal.infoStep.skillCategoryListening")}</option>
              <option value="READING">{t("assignModal.infoStep.skillCategoryReading")}</option>
              <option value="WRITING">{t("assignModal.infoStep.skillCategoryWriting")}</option>
              <option value="VOCAB_GRAMMAR">{t("assignModal.infoStep.skillCategoryVocabGrammar")}</option>
            </Select>
            {canManage && (
              <Button variant="primary" size="sm" onClick={() => setCreateExerciseOpen(true)}>
                <Plus className="w-3.5 h-3.5" />
                {t("assignPage.examDetail.createExercise")}
              </Button>
            )}
          </div>
        </div>
      </div>

      {editExamOpen && (
        <EditExamModal
          exam={exam}
          onClose={() => setEditExamOpen(false)}
          onUpdated={(updated) => {
            onUpdated(updated);
            setEditExamOpen(false);
            showToast(t("assignPage.examDetail.examUpdatedToast"));
          }}
        />
      )}

      <FloatingError message={error} onClose={() => setError(null)} />

      {loadingExercises ? (
        <p className="text-sm text-slate-500 p-6 text-center">{t("common.loading")}</p>
      ) : exercises.length === 0 ? (
        <p className="text-sm text-slate-400 italic p-6 text-center">{t("assignPage.examDetail.noExercises")}</p>
      ) : filteredExercises.length === 0 ? (
        <p className="text-sm text-slate-400 italic p-6 text-center">{t("assignPage.examDetail.noExercisesForSkill")}</p>
      ) : (
        <div className="divide-y divide-slate-100">
          {filteredExercises.map((exercise) => (
            <ExerciseRow
              key={exercise.id}
              exercise={exercise}
              teacherType={exam.teacherType}
              canManage={canManage}
              onChanged={loadExercises}
              showToast={showToast}
            />
          ))}
        </div>
      )}

      {createExerciseOpen && (
        <CreateAndAssignExerciseModal
          examId={exam.id}
          teacherType={exam.teacherType}
          onClose={() => setCreateExerciseOpen(false)}
          onDone={() => {
            loadExercises();
            showToast(t("assignPage.examDetail.exerciseSavedToast"));
          }}
        />
      )}

      {assignClassOpen && (
        <AssignClassModal
          examId={exam.id}
          onClose={() => {
            setAssignClassOpen(false);
            loadAssignedClassCount();
          }}
        />
      )}
    </div>
  );
}

/** Click dòng để mở rộng xem nhanh danh sách câu hỏi; nút riêng để xem trước Bài đầy đủ kèm đáp án. */
function ExerciseRow({
  exercise,
  teacherType,
  canManage,
  onChanged,
  showToast
}: {
  exercise: ExerciseResponse;
  teacherType: ExamTeacherType;
  canManage: boolean;
  onChanged: () => void;
  showToast: (msg: string) => void;
}) {
  const { t } = useTranslation("lms-question-authoring");
  const [expanded, setExpanded] = useState(false);
  const [questions, setQuestions] = useState<ExerciseQuestionResponse[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [studentPreviewOpen, setStudentPreviewOpen] = useState(false);
  const [editExerciseOpen, setEditExerciseOpen] = useState(false);
  const [addQuestionsOpen, setAddQuestionsOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [deletingExercise, setDeletingExercise] = useState(false);
  const [exporting, setExporting] = useState(false);
  const { hasPermission } = useApp();
  const canExport = hasPermission("lms.exercise.update");
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { confirmDialog, promptDialog } = useDialog();
  /**
   * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-10-19 — chọn nhiều câu hỏi để gỡ cùng lúc
   * (trước đây chỉ gỡ được từng câu 1, chậm khi cần dọn nhiều câu trong 1 Bài dài).
   */
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [assigningPart, setAssigningPart] = useState(false);
  const [removingSelected, setRemovingSelected] = useState(false);
  const toggleSelected = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  // Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-03 — cho sửa câu hỏi ngay tại đây (trước
  // đây phải rời màn Soạn & giao đề, qua trang Ngân hàng câu hỏi mới sửa được). Không giới hạn theo
  // exercise.status=DRAFT như nút "Gỡ" — updateQuestion ở BE đã tự chặn khi câu hỏi có student_answers
  // (QuestionLockedException), không cần lặp lại điều kiện ở FE.
  const [editingQuestion, setEditingQuestion] = useState<QuestionResponse | null>(null);
  const [loadingEditQuestionId, setLoadingEditQuestionId] = useState<number | null>(null);
  // "Sửa cả khung" (bài nhiều phần, 2026-11-17, đã xác nhận với người dùng) — mở lại ĐỦ N câu của 1
  // nhóm groupKey "multipart-..." trong 1 cửa sổ CKE. editingGroupKey giữ groupKey đang sửa để biết
  // gọi update đúng nhóm + gọi atomic reattach đúng nhóm sau khi Lưu (xem handleGroupUpdated — fix bug
  // thật 2026-11-18, KHÔNG còn tự nhớ exerciseQuestionId cũ ở FE nữa, backend tự tra theo groupKey).
  const [editingGroup, setEditingGroup] = useState<QuestionResponse[] | null>(null);
  const [editingGroupKey, setEditingGroupKey] = useState<string | null>(null);
  const [loadingEditGroupKey, setLoadingEditGroupKey] = useState<string | null>(null);
  const [mergingSelected, setMergingSelected] = useState(false);

  const handleQuestionEdited = (updated: QuestionResponse) => {
    setQuestions((prev) =>
      prev
        ? prev.map((x) => (x.questionId === updated.id ? { ...x, questionContent: updated.content, questionType: updated.questionType } : x))
        : prev
    );
    setEditingQuestion(null);
  };

  const handleEditQuestion = async (q: ExerciseQuestionResponse) => {
    setLoadingEditQuestionId(q.id);
    setError(null);
    try {
      const full = await getExamQuestion(exercise.examId, q.questionId);
      setEditingQuestion(full);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("assignPage.exerciseRow.loadQuestionForEditFailed"));
    } finally {
      setLoadingEditQuestionId(null);
    }
  };

  /**
   * "Sửa cả khung" — chặn NGAY TỪ BƯỚC MỞ nếu bất kỳ câu nào trong nhóm đã có học sinh làm (backend
   * tự chặn, trả lỗi rõ) — KHÔNG mở cửa sổ CKE lên để chờ tới lúc Lưu mới báo, đúng yêu cầu đã chốt.
   */
  const handleEditGroup = async (groupKey: string) => {
    setLoadingEditGroupKey(groupKey);
    setError(null);
    try {
      const full = await loadExamCkeditorMultipartGroup(exercise.examId, groupKey);
      setEditingGroup(full);
      setEditingGroupKey(groupKey);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không mở được nhóm câu hỏi này để sửa.");
    } finally {
      setLoadingEditGroupKey(null);
    }
  };

  /**
   * Lưu "Sửa cả khung": fix bug thật 2026-11-18, đã xác nhận với người dùng — TRƯỚC ĐÂY tự gỡ N
   * exerciseQuestion cũ + gắn lại M câu mới bằng N+M lệnh gọi rời rạc ở chính FE, không atomic (1 lệnh
   * giữa chừng lỗi — thường do vượt tổng điểm Bài khi GV gõ nhầm "Điểm mỗi câu" — để lại Bài dở dang,
   * và lần sửa SAU lại gỡ nhầm id đã mất nên kẹt vĩnh viễn). Giờ chỉ gọi 1 lệnh atomic duy nhất
   * (`reattachExerciseQuestionGroup`, xem Javadoc ExerciseService#reattachMultipartGroupQuestions) —
   * backend tự tra N câu ACTIVE hiện có của đúng groupKey, không cần FE truyền id câu cũ nào nữa.
   *
   * Fix bug thật 2026-11-27 (đã xác nhận với người dùng qua ảnh chụp — Lưu "Sửa cả khung" xong, gắn
   * lại báo "Không tìm thấy câu hỏi") — khi kết quả chỉ còn ĐÚNG 1 câu, backend tự bỏ groupKey của câu
   * đó (xem Javadoc ExamQuestionService#updateCkeditorMultipartQuestions), nên không tự tra lại theo
   * groupKey cũ được nữa. Nhận thẳng `updated` (CKE vừa trả về sau khi Lưu thành công) và truyền ID
   * CÁC CÂU MỚI xuống thẳng, không để backend tự suy luận lại.
   */
  const handleGroupUpdated = async (updated: QuestionResponse[]) => {
    if (!editingGroupKey) return;
    setError(null);
    try {
      await reattachExerciseQuestionGroup(exercise.id, editingGroupKey, updated.map((q) => q.id));
      const refreshed = await listExerciseQuestions(exercise.id);
      setQuestions(refreshed);
      setEditingGroup(null);
      setEditingGroupKey(null);
      showToast("Đã lưu lại nhóm câu hỏi.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Lưu nhóm câu hỏi thất bại.");
    }
  };

  /**
   * "Gộp & Sửa chung" — Question.id (không phải exerciseQuestionId) mới gộp được, xem Javadoc backend.
   * Bổ sung 2026-11-17, đã xác nhận với người dùng — trước đây gộp xong phải tự tìm nút "Sửa cả
   * khung" riêng ở hàng đầu nhóm mới mở được, giờ gộp xong MỞ LUÔN CKE, bớt 1 bước bấm. Không đổi quy
   * tắc gộp (vẫn chỉ gộp câu chưa có nhóm, chưa ai làm, đúng loại CKE hỗ trợ) — chỉ nối thêm lệnh gọi.
   */
  const handleMergeSelected = async () => {
    if (!questions || selectedIds.size < 2) return;
    setMergingSelected(true);
    setError(null);
    try {
      const questionIds = questions.filter((q) => selectedIds.has(q.id)).map((q) => q.questionId);
      const merged = await mergeQuestionsIntoMultipartGroup(exercise.id, questionIds);
      const groupKey = merged[0]?.groupKey;
      const refreshed = await listExerciseQuestions(exercise.id);
      setQuestions(refreshed);
      setSelectedIds(new Set());
      showToast("Đã gộp thành 1 nhóm.");
      if (groupKey) {
        await handleEditGroup(groupKey);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gộp nhóm thất bại.");
    } finally {
      setMergingSelected(false);
    }
  };

  /**
   * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — gán N câu đã chọn vào 1 "Phần"
   * (VD "A. Circle the correct grammatical option..."), hiển thị nested thành 1 khung riêng (xem
   * groupByPartLabel ở ExerciseStudentPreviewModal.tsx). KHÔNG giới hạn theo trạng thái Bài (khác
   * handleMergeSelected/handleRemoveSelected — nhãn Phần thuần hiển thị, không ảnh hưởng điểm/đáp án).
   */
  const handleAssignPart = async () => {
    if (!questions || selectedIds.size === 0) return;
    const label = await promptDialog("Nhập tên Phần (VD: A. Circle the correct grammatical option...):", {
      required: true
    });
    if (label == null) return;
    setAssigningPart(true);
    setError(null);
    try {
      const ids = Array.from(selectedIds);
      await assignExerciseQuestionsToPart(exercise.id, ids, label);
      const refreshed = await listExerciseQuestions(exercise.id);
      setQuestions(refreshed);
      setSelectedIds(new Set());
      showToast("Đã gán Phần.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gán Phần thất bại.");
    } finally {
      setAssigningPart(false);
    }
  };

  /** Gỡ các câu đã chọn khỏi Phần hiện tại — quay về hiển thị phẳng. */
  const handleRemoveFromPart = async () => {
    if (!questions || selectedIds.size === 0) return;
    setAssigningPart(true);
    setError(null);
    try {
      const ids = Array.from(selectedIds);
      await assignExerciseQuestionsToPart(exercise.id, ids, null);
      const refreshed = await listExerciseQuestions(exercise.id);
      setQuestions(refreshed);
      setSelectedIds(new Set());
      showToast("Đã gỡ khỏi Phần.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gỡ khỏi Phần thất bại.");
    } finally {
      setAssigningPart(false);
    }
  };

  /**
   * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — đổi tên/xóa nhãn Phần áp dụng cho
   * TOÀN BỘ câu đang thuộc Phần đó (lấy sẵn từ `partMembers` tính trước khi map, không bắt GV tự chọn
   * lại từng câu) — thao tác ngay trên tiêu đề Phần thay vì qua checkbox chọn-nhiều.
   */
  const handleRenamePart = async (partMembers: ExerciseQuestionResponse[], currentLabel: string) => {
    const label = await promptDialog("Đổi tên Phần:", { defaultValue: currentLabel, required: true });
    if (label == null || label === currentLabel) return;
    setAssigningPart(true);
    setError(null);
    try {
      await assignExerciseQuestionsToPart(exercise.id, partMembers.map((q) => q.id), label);
      const refreshed = await listExerciseQuestions(exercise.id);
      setQuestions(refreshed);
      showToast("Đã đổi tên Phần.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Đổi tên Phần thất bại.");
    } finally {
      setAssigningPart(false);
    }
  };

  const handleDeletePart = async (partMembers: ExerciseQuestionResponse[]) => {
    if (!(await confirmDialog(`Xóa nhãn Phần cho cả ${partMembers.length} câu? Các câu vẫn giữ nguyên, chỉ gỡ khỏi Phần.`, { danger: true }))) return;
    setAssigningPart(true);
    setError(null);
    try {
      await assignExerciseQuestionsToPart(exercise.id, partMembers.map((q) => q.id), null);
      const refreshed = await listExerciseQuestions(exercise.id);
      setQuestions(refreshed);
      showToast("Đã xóa nhãn Phần.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Xóa nhãn Phần thất bại.");
    } finally {
      setAssigningPart(false);
    }
  };

  /**
   * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — tách 1 câu WORD_BANK đã gộp nhiều ô
   * thành lại N câu riêng, xem Javadoc ExerciseService#splitMergedWordBankQuestion. Backend tự báo lỗi
   * nếu câu chỉ có 1 ô hoặc đã có học sinh làm — hiện lỗi đó vào banner error như mọi nút khác.
   */
  const [splittingQuestionId, setSplittingQuestionId] = useState<number | null>(null);
  const handleSplitWordBank = async (q: ExerciseQuestionResponse) => {
    if (!(await confirmDialog(`Tách câu này thành nhiều câu riêng (mỗi dòng/ô trống thành 1 câu)? Không hoàn tác tự động được.`, { danger: true }))) return;
    setSplittingQuestionId(q.id);
    setError(null);
    try {
      await splitMergedWordBankQuestion(exercise.id, q.id);
      const refreshed = await listExerciseQuestions(exercise.id);
      setQuestions(refreshed);
      showToast("Đã tách thành câu riêng.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Tách câu thất bại.");
    } finally {
      setSplittingQuestionId(null);
    }
  };

  /**
   * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — ngược lại handleSplitWordBank: gộp
   * N câu WORD_BANK 1-ô đã chọn thành 1 câu. Dùng khi cần 1 "Hộp từ vựng" dùng chung hiện đúng 1 lần.
   */
  const [mergingWordBank, setMergingWordBank] = useState(false);
  const handleMergeWordBank = async () => {
    if (!questions || selectedIds.size < 2) return;
    if (!(await confirmDialog(`Gộp ${selectedIds.size} câu đã chọn thành 1 câu duy nhất? Không hoàn tác tự động được.`, { danger: true }))) return;
    setMergingWordBank(true);
    setError(null);
    try {
      await mergeWordBankQuestionsIntoOne(exercise.id, Array.from(selectedIds));
      const refreshed = await listExerciseQuestions(exercise.id);
      setQuestions(refreshed);
      setSelectedIds(new Set());
      showToast("Đã gộp thành 1 câu.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gộp câu thất bại.");
    } finally {
      setMergingWordBank(false);
    }
  };

  const toggle = () => {
    setExpanded((v) => !v);
    if (!questions && !loading) {
      setLoading(true);
      listExerciseQuestions(exercise.id)
        .then(setQuestions)
        .catch(() => setQuestions([]))
        .finally(() => setLoading(false));
    }
  };

  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-07-31 — chỉ hiện nút này khi Bài còn DRAFT (xem điều kiện render bên dưới). */
  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-18 — sửa điểm 1 câu, chỉ khi Bài còn DRAFT (backend tự chặn nếu tổng điểm vượt exercise.totalPoints). */
  const [savingPointsId, setSavingPointsId] = useState<number | null>(null);
  const handlePointsChange = async (q: ExerciseQuestionResponse, newPoints: number) => {
    if (Number.isNaN(newPoints) || newPoints === q.points) return;
    setSavingPointsId(q.id);
    setError(null);
    try {
      const updated = await updateExerciseQuestionPoints(exercise.id, q.id, newPoints);
      setQuestions((prev) => (prev ? prev.map((x) => (x.id === q.id ? { ...x, points: updated.points } : x)) : prev));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sửa điểm câu hỏi thất bại.");
    } finally {
      setSavingPointsId(null);
    }
  };

  const handleRemoveQuestion = async (q: ExerciseQuestionResponse) => {
    if (!(await confirmDialog(t("assignPage.exerciseRow.removeQuestionConfirm", { content: q.questionContent }), { danger: true }))) return;
    setRemovingId(q.id);
    setError(null);
    try {
      await removeExerciseQuestion(exercise.id, q.id);
      setQuestions((prev) => (prev ? prev.filter((x) => x.id !== q.id) : prev));
      showToast(t("assignPage.exerciseRow.questionRemovedToast"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("assignPage.exerciseRow.removeQuestionFailed"));
    } finally {
      setRemovingId(null);
    }
  };

  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-10-19 — gỡ nhiều câu hỏi đã chọn cùng 1 lần gọi API. */
  const handleRemoveSelected = async () => {
    if (selectedIds.size === 0) return;
    if (!(await confirmDialog(t("assignPage.exerciseRow.removeSelectedConfirm", { count: selectedIds.size }), { danger: true }))) return;
    setRemovingSelected(true);
    setError(null);
    try {
      const ids = Array.from(selectedIds);
      await removeExerciseQuestions(exercise.id, ids);
      setQuestions((prev) => (prev ? prev.filter((x) => !selectedIds.has(x.id)) : prev));
      setSelectedIds(new Set());
      showToast(t("assignPage.exerciseRow.selectedQuestionsRemovedToast", { count: ids.length }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("assignPage.exerciseRow.removeSelectedFailed"));
    } finally {
      setRemovingSelected(false);
    }
  };

  /**
   * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-03 — hỏi xác nhận trước khi Publish
   * (không hoàn tác được: sau khi Publish, không sửa điểm/gỡ câu hỏi được nữa, cũng không có cơ chế
   * chuyển ngược về Nháp — xem lịch sử trao đổi, người dùng chủ động chọn "chấp nhận rủi ro nhập
   * sai" thay vì thêm nút chuyển về Nháp ở BE). Đặt tên riêng `confirmPublish` để không nhầm lẫn với
   * `confirmDialog` (biến state riêng của "Xóa Bài"/"Gỡ câu hỏi" — không dùng chung 1 modal).
   */
  const handlePublish = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!(await confirmDialog(t("assignPage.exerciseRow.publishConfirm", { title: exercise.title, code: exercise.code }), { danger: true }))) return;
    setPublishing(true);
    setError(null);
    try {
      await publishExercise(exercise.id);
      onChanged();
      showToast(t("assignPage.exerciseRow.publishedToast"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("assignPage.exerciseRow.publishFailed"));
    } finally {
      setPublishing(false);
    }
  };

  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-10-03 — xuất Excel câu hỏi của Bài (định dạng khớp file mẫu import). */
  const handleExportExcel = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setExporting(true);
    setError(null);
    try {
      downloadBlob(await exportExerciseQuestions(exercise.id), `bai-${exercise.code}.xlsx`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("assignPage.exerciseRow.exportExcelFailed"));
    } finally {
      setExporting(false);
    }
  };

  /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-04 — "Xóa Bài" (lưu trữ, không xóa cứng — xem Javadoc ExerciseService#deleteExercise). */
  const handleDeleteExercise = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!(await confirmDialog(t("assignPage.exerciseRow.deleteExerciseConfirm", { title: exercise.title, code: exercise.code }), { danger: true }))) return;
    setDeletingExercise(true);
    setError(null);
    try {
      await deleteExercise(exercise.id);
      onChanged();
      showToast(t("assignPage.exerciseRow.exerciseDeletedToast"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("assignPage.exerciseRow.deleteExerciseFailed"));
    } finally {
      setDeletingExercise(false);
    }
  };

  return (
    <div>
      <div className="w-full px-5 py-3.5 items-center justify-between gap-3 flex-wrap hover:bg-slate-50/60">
        <button onClick={toggle} className="flex items-center gap-2 text-left flex-1 min-w-0">
          {expanded ? <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-800">
              {exercise.title} <span className="font-mono text-slate-400 font-normal">({exercise.code})</span>
            </p>
            <p className="text-[12px] text-slate-400 mt-0.5">
              {t("assignPage.exerciseRow.totalPoints", { points: exercise.totalPoints })}
              {questions && (
                <span className={questions.reduce((s, q) => s + q.points, 0) > exercise.totalPoints ? "text-rose-500 font-bold" : undefined}>
                  {t("assignPage.exerciseRow.attachedPoints", { points: questions.reduce((s, q) => s + q.points, 0) })}
                </span>
              )}
            </p>
          </div>
        </button>
        <div className="flex items-center gap-2 shrink-0">
          {canManage && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                setEditExerciseOpen(true);
              }}
              title={t("assignPage.exerciseRow.editExerciseTooltip")}
              className="text-slate-400 hover:text-brand-red shrink-0"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
          )}
          {canExport && (
            <button
              onClick={handleExportExcel}
              disabled={exporting}
              title={t("assignPage.exerciseRow.exportExcelTooltip")}
              className="text-slate-400 hover:text-brand-red shrink-0 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          )}
          {canManage && (
            <button onClick={handleDeleteExercise} disabled={deletingExercise} title={t("assignPage.exerciseRow.deleteExerciseTooltip")} className="text-slate-400 hover:text-rose-600 shrink-0 disabled:opacity-50">
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
          {canManage && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                setAddQuestionsOpen(true);
              }}
              className="text-[12px] font-bold text-brand-red hover:underline whitespace-nowrap"
            >
              {t("assignPage.exerciseRow.addQuestions")}
            </button>
          )}
          <button
            onClick={(e) => {
              e.stopPropagation();
              setPreviewOpen(true);
            }}
            className="text-[12px] font-bold text-brand-red hover:underline whitespace-nowrap"
          >
            {t("assignPage.exerciseRow.previewWithAnswers")}
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              setStudentPreviewOpen(true);
            }}
            className="text-[12px] font-bold text-brand-red hover:underline whitespace-nowrap"
          >
            {t("assignPage.exerciseRow.previewAsStudent")}
          </button>
          {/* Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-10 — hiện sẵn Nhóm kỹ năng của
              Bài (không cần mở form sửa mới biết) để GV rà soát nhanh Bài nào bị gán sai/thiếu kỹ năng
              trong cùng 1 Đề — đi cùng bộ lọc ở ExamDetailPanel. */}
          <Badge variant={exercise.skillCategory ? skillCategoryBadgeVariants[exercise.skillCategory] : "neutral"}>
            {exercise.skillCategory ? t(`assignModal.infoStep.skillCategory${skillCategoryLabelSuffix[exercise.skillCategory]}`) : t("assignPage.examDetail.noSkillCategory")}
          </Badge>
          <Badge variant={statusVariants[exercise.status]}>{t(`assignPage.statusLabels.${exercise.status}`)}</Badge>
          {canManage && exercise.status === "DRAFT" && (
            <button
              onClick={handlePublish}
              disabled={publishing}
              className="text-[12px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 px-2.5 py-1 rounded-lg disabled:opacity-50 whitespace-nowrap"
            >
              {publishing ? t("assignPage.exerciseRow.publishing") : t("assignPage.exerciseRow.publish")}
            </button>
          )}
        </div>
      </div>

      <FloatingError message={error} onClose={() => setError(null)} />

      {previewOpen && <ExercisePreviewModal exercise={exercise} onClose={() => setPreviewOpen(false)} />}

      {studentPreviewOpen && <ExerciseStudentPreviewModal exercise={exercise} onClose={() => setStudentPreviewOpen(false)} />}

      {editExerciseOpen && (
        <EditExerciseModal
          exercise={exercise}
          onClose={() => setEditExerciseOpen(false)}
          onUpdated={() => {
            setEditExerciseOpen(false);
            onChanged();
            showToast(t("assignPage.exerciseRow.exerciseUpdatedToast"));
          }}
        />
      )}

      {addQuestionsOpen && (
        <AddQuestionsModal
          exercise={exercise}
          teacherType={teacherType}
          onClose={() => setAddQuestionsOpen(false)}
          onDone={() => {
            setAddQuestionsOpen(false);
            if (expanded) {
              setLoading(true);
              listExerciseQuestions(exercise.id)
                .then(setQuestions)
                .catch(() => setQuestions([]))
                .finally(() => setLoading(false));
            } else {
              setQuestions(null);
            }
            onChanged();
            showToast(t("assignPage.exerciseRow.questionsAddedToast"));
          }}
        />
      )}

      {editingQuestion && (
        <Modal
          open
          onClose={() => setEditingQuestion(null)}
          title={t("assignPage.exerciseRow.editQuestionModalTitle", { id: editingQuestion.id })}
          size={isCkeditorAuthoredQuestion(editingQuestion) ? "xl" : "lg"}
        >
          {isCkeditorAuthoredQuestion(editingQuestion) ? (
            <Suspense fallback={<div className="py-10 text-center text-sm text-slate-400">Đang tải khung soạn...</div>}>
              <CkeditorWordBankComposer
                examId={exercise.examId}
                skillCategoryLabel={editingQuestion.skill ?? "—"}
                existingQuestion={editingQuestion}
                onCreated={handleQuestionEdited}
                onCancel={() => setEditingQuestion(null)}
              />
            </Suspense>
          ) : (
            <QuestionEditorForm
              examId={exercise.examId}
              existingQuestion={editingQuestion}
              onCreated={handleQuestionEdited}
              onCancel={() => setEditingQuestion(null)}
            />
          )}
        </Modal>
      )}

      {editingGroup && editingGroupKey && (
        <Modal
          open
          onClose={() => {
            setEditingGroup(null);
            setEditingGroupKey(null);
          }}
          title={`Sửa cả khung (${editingGroup.length} câu)`}
          size="xl"
        >
          <Suspense fallback={<div className="py-10 text-center text-sm text-slate-400">Đang tải khung soạn...</div>}>
            <CkeditorWordBankComposer
              examId={exercise.examId}
              skillCategoryLabel={editingGroup[0]?.skill ?? "—"}
              existingGroup={editingGroup}
              onGroupUpdated={handleGroupUpdated}
              onCancel={() => {
                setEditingGroup(null);
                setEditingGroupKey(null);
              }}
            />
          </Suspense>
        </Modal>
      )}

      {expanded && (
        <div className="px-5 pb-3.5 pl-11">
          {loading ? (
            <p className="text-[13px] text-slate-400">{t("assignPage.exerciseRow.loadingQuestions")}</p>
          ) : !questions || questions.length === 0 ? (
            <p className="text-[13px] text-slate-400 italic">{t("assignPage.exerciseRow.noQuestions")}</p>
          ) : (
            <div className="space-y-1.5">
              {canManage && (
                <div className="flex items-center justify-between gap-3 pb-1">
                  <label className="flex items-center gap-1.5 text-[12px] text-slate-400 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={questions.length > 0 && selectedIds.size === questions.length}
                      ref={(el) => {
                        if (el) el.indeterminate = selectedIds.size > 0 && selectedIds.size < questions.length;
                      }}
                      onChange={(e) => setSelectedIds(e.target.checked ? new Set(questions.map((q) => q.id)) : new Set())}
                    />
                    {t("assignPage.exerciseRow.selectAll")}
                  </label>
                  <div className="flex items-center gap-3">
                    {/* Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — gán/gỡ nhãn "Phần
                        A/B..." KHÔNG giới hạn theo trạng thái Bài (khác 2 nút Gộp/Xoá bên dưới). */}
                    {selectedIds.size > 0 && (
                      <button
                        onClick={handleAssignPart}
                        disabled={assigningPart}
                        className="text-[12px] font-bold text-indigo-600 hover:underline disabled:opacity-50 whitespace-nowrap"
                      >
                        {assigningPart ? "Đang gán..." : `Gán vào Phần... (${selectedIds.size})`}
                      </button>
                    )}
                    {selectedIds.size > 0 && (
                      <button
                        onClick={handleRemoveFromPart}
                        disabled={assigningPart}
                        className="text-[12px] font-bold text-slate-500 hover:underline disabled:opacity-50 whitespace-nowrap"
                      >
                        Gỡ khỏi Phần
                      </button>
                    )}
                    {/* "Gộp thành 1 nhóm" (2026-11-17, đã xác nhận với người dùng) — gộp N câu đứng
                        riêng (chưa từng nhóm) thành 1 nhóm "bài nhiều phần" để dùng "Sửa cả khung".
                        Bổ sung 2026-11-28, đã xác nhận với người dùng — ẩn nút này khi CẢ các câu đang
                        chọn đã CÙNG thuộc 1 nhóm multipart rồi (đã có "Sửa cả khung" ở trên, gộp lại
                        không còn ý nghĩa gì). */}
                    {/* Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — gộp N câu WORD_BANK
                        1-ô đứng riêng thành 1 câu (ngược lại nút ✂️ Tách), KHÔNG giới hạn DRAFT (lưới an
                        toàn thật nằm ở archiveQuestionsSafely, mirror assignQuestionsToPart). */}
                    {selectedIds.size >= 2
                      && questions?.filter((q) => selectedIds.has(q.id)).every((q) => q.questionType === "WORD_BANK" && !q.groupKey) && (
                      <button
                        onClick={handleMergeWordBank}
                        disabled={mergingWordBank}
                        className="text-[12px] font-bold text-teal-600 hover:underline disabled:opacity-50 whitespace-nowrap"
                      >
                        {mergingWordBank ? "Đang gộp..." : `Gộp thành 1 câu (${selectedIds.size})`}
                      </button>
                    )}
                    {/* Bỏ giới hạn `exercise.status === "DRAFT"` (2026-11-30, đã xác nhận với người dùng)
                        — lưới an toàn THẬT nằm ở studentAnswerRepository.existsByQuestionId bên trong
                        mergeQuestionsIntoMultipartGroup (chặn ngay khi bấm, trước khi đổi groupKey),
                        mirror đúng lý do đã bỏ DRAFT-only cho 3 thao tác khác ở trên. */}
                    {selectedIds.size >= 2
                      && !questions?.filter((q) => selectedIds.has(q.id)).every((q) => q.groupKey?.startsWith("multipart-")) && (
                      <button
                        onClick={handleMergeSelected}
                        disabled={mergingSelected}
                        className="text-[12px] font-bold text-teal-600 hover:underline disabled:opacity-50 whitespace-nowrap"
                      >
                        {mergingSelected ? "Đang gộp..." : `Gộp & Sửa chung (${selectedIds.size})`}
                      </button>
                    )}
                    {exercise.status === "DRAFT" && selectedIds.size > 0 && (
                      <button
                        onClick={handleRemoveSelected}
                        disabled={removingSelected}
                        className="text-[12px] font-bold text-rose-600 hover:underline disabled:opacity-50 whitespace-nowrap"
                      >
                        {removingSelected
                          ? t("assignPage.exerciseRow.removingSelected")
                          : t("assignPage.exerciseRow.removeSelectedButton", { count: selectedIds.size })}
                      </button>
                    )}
                  </div>
                </div>
              )}
              {(() => {
                const sortedQuestions = [...questions].sort((a, b) => a.displayOrder - b.displayOrder);
                // "Sửa cả khung" chỉ hiện 1 lần ở câu ĐẦU TIÊN của mỗi nhóm "multipart-" liền nhau —
                // gom theo đúng cách Portal học sinh gom hiển thị (mirror groupQuestionsByGroupKey).
                const firstOfMultipartGroup = new Map<number, ExerciseQuestionResponse[]>();
                for (let i = 0; i < sortedQuestions.length; i++) {
                  const q = sortedQuestions[i];
                  if (!q.groupKey?.startsWith("multipart-")) continue;
                  if (i > 0 && sortedQuestions[i - 1].groupKey === q.groupKey) continue;
                  const members = [q];
                  for (let j = i + 1; j < sortedQuestions.length && sortedQuestions[j].groupKey === q.groupKey; j++) {
                    members.push(sortedQuestions[j]);
                  }
                  firstOfMultipartGroup.set(q.id, members);
                }
                // Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — hiện tiêu đề "Phần
                // A/B..." 1 lần ở câu ĐẦU TIÊN của mỗi dãy liền nhau cùng partLabel, thụt lề các câu
                // thuộc Phần để phân biệt trực quan với câu đứng ngoài Phần nào (mirror cách
                // firstOfMultipartGroup ở trên tính trước khi map). Lưu kèm TOÀN BỘ câu trong Phần đó
                // (không chỉ câu đầu) để nút "Đổi tên"/"Xóa nhãn" trên tiêu đề áp dụng cho CẢ Phần,
                // không bắt GV phải tự chọn lại từng câu như lúc gán ban đầu.
                const firstOfPart = new Map<number, ExerciseQuestionResponse[]>();
                for (let i = 0; i < sortedQuestions.length; i++) {
                  const q = sortedQuestions[i];
                  if (!q.partLabel) continue;
                  if (i > 0 && sortedQuestions[i - 1].partLabel === q.partLabel) continue;
                  const members = [q];
                  for (let j = i + 1; j < sortedQuestions.length && sortedQuestions[j].partLabel === q.partLabel; j++) {
                    members.push(sortedQuestions[j]);
                  }
                  firstOfPart.set(q.id, members);
                }
                return sortedQuestions.map((q) => {
                  const groupMembers = firstOfMultipartGroup.get(q.id);
                  const partMembers = firstOfPart.get(q.id);
                  return (
                <React.Fragment key={q.id}>
                {partMembers && (
                  <div className="flex items-center justify-between gap-2 pt-2 first:pt-0">
                    <h4 className="text-[13px] font-black text-ink">{q.partLabel}</h4>
                    {canManage && (
                      <span className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => handleRenamePart(partMembers, q.partLabel!)}
                          className="text-[11px] font-bold text-indigo-600 hover:underline whitespace-nowrap"
                        >
                          Đổi tên
                        </button>
                        <button
                          onClick={() => handleDeletePart(partMembers)}
                          className="text-[11px] font-bold text-rose-600 hover:underline whitespace-nowrap"
                        >
                          Xóa nhãn
                        </button>
                      </span>
                    )}
                  </div>
                )}
                <div className={q.partLabel ? "pl-3 border-l-2 border-slate-200" : undefined}>
                {groupMembers && canManage && exercise.status === "DRAFT" && (
                  <div className="flex items-center justify-end pb-0.5">
                    <button
                      onClick={() => handleEditGroup(q.groupKey!)}
                      disabled={loadingEditGroupKey === q.groupKey}
                      className="text-[12px] font-bold text-brand-red hover:underline disabled:opacity-50 whitespace-nowrap"
                    >
                      {loadingEditGroupKey === q.groupKey ? "Đang mở..." : `Sửa cả khung (${groupMembers.length} câu)`}
                    </button>
                  </div>
                )}
                  <div key={q.id} className="text-[13px] text-slate-600 flex items-center justify-between gap-3 border-b border-slate-50 pb-1">
                    <span className="flex items-center gap-2 min-w-0">
                      {canManage && (
                        <input
                          type="checkbox"
                          checked={selectedIds.has(q.id)}
                          onChange={() => toggleSelected(q.id)}
                          className="shrink-0"
                        />
                      )}
                      <span className="truncate">
                        {q.displayOrder}. {summarizeQuestionContent(q.questionContent)}
                      </span>
                    </span>
                    <span className="flex items-center gap-2 shrink-0">
                      <span className="text-slate-400">{t(`bankPage.typeBadge.${q.questionType}`)} ·</span>
                      {canManage && exercise.status === "DRAFT" ? (
                        <input
                          key={`${q.id}-${q.points}`}
                          type="number"
                          min={0}
                          step="0.5"
                          defaultValue={q.points}
                          disabled={savingPointsId === q.id}
                          onBlur={(e) => handlePointsChange(q, Number(e.target.value))}
                          title={t("assignPage.exerciseRow.pointsInputDraftOnlyTitle")}
                          className="w-14 text-[13px] text-right text-slate-500 border border-slate-200 rounded px-1 py-0.5 disabled:opacity-50 focus:outline-none"
                        />
                      ) : (
                        <span className="text-slate-400">{q.points}</span>
                      )}
                      <span className="text-slate-400">{t("common.pointsSuffix")}</span>
                      {/* Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — câu thuộc nhóm
                          "bài nhiều phần" (multipart-, xem "Sửa cả khung" ở trên) đã có đường sửa RIÊNG
                          cho CẢ NHÓM — ẩn Sửa/Tách/Gỡ từng câu con để đỡ rối, tránh 2 đường sửa chồng
                          nhau (sửa 1 câu con lẻ ra ngoài "Sửa cả khung" không phản ánh đúng ý group). */}
                      {!q.groupKey?.startsWith("multipart-") && (
                        <>
                          {canManage && (
                            <button
                              onClick={() => handleEditQuestion(q)}
                              disabled={loadingEditQuestionId === q.id}
                              className="p-0.5 text-slate-300 hover:text-brand-red disabled:opacity-50"
                              title={t("assignPage.exerciseRow.editQuestionTooltip")}
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                          )}
                          {canManage && q.questionType === "WORD_BANK" && (
                            <button
                              onClick={() => handleSplitWordBank(q)}
                              disabled={splittingQuestionId === q.id}
                              className="p-0.5 text-slate-300 hover:text-indigo-600 disabled:opacity-50"
                              title="Tách thành nhiều câu riêng (mỗi dòng/ô trống → 1 câu)"
                            >
                              <Scissors className="w-3 h-3" />
                            </button>
                          )}
                          {canManage && exercise.status === "DRAFT" && (
                            <button
                              onClick={() => handleRemoveQuestion(q)}
                              disabled={removingId === q.id}
                              className="p-0.5 text-slate-300 hover:text-rose-600 disabled:opacity-50"
                              title={t("assignPage.exerciseRow.removeQuestionTooltip")}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </>
                      )}
                    </span>
                  </div>
                </div>
                </React.Fragment>
                  );
                });
              })()}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** "Một đề sẽ có thể gán được cho nhiều lớp" (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-07-30) — toggle gán/gỡ tức thì từng lớp. */
function AssignClassModal({ examId, onClose }: { examId: number; onClose: () => void }) {
  const { t } = useTranslation("lms-question-authoring");
  const { classes } = useEligibleClasses();
  const [assignedIds, setAssignedIds] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(true);
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listExamAssignedClasses(examId)
      .then((cls) => setAssignedIds(new Set(cls.map((c) => c.id))))
      .catch((err) => setError(err instanceof ApiError ? err.message : t("assignPage.assignClassModal.loadAssignedFailed")))
      .finally(() => setLoading(false));
  }, [examId]);

  const toggle = async (classId: number) => {
    setError(null);
    setPendingId(classId);
    try {
      if (assignedIds.has(classId)) {
        await unassignExamFromClass(examId, classId);
        setAssignedIds((prev) => {
          const next = new Set(prev);
          next.delete(classId);
          return next;
        });
      } else {
        await assignExamToClass(examId, classId);
        setAssignedIds((prev) => new Set(prev).add(classId));
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("assignPage.assignClassModal.updateAssignmentFailed"));
    } finally {
      setPendingId(null);
    }
  };

  return (
    <Modal open onClose={onClose} title={t("assignPage.assignClassModal.title")} size="md">
      <p className="text-[13px] text-slate-500 mb-3">{t("assignPage.assignClassModal.description")}</p>
      <FloatingError message={error} onClose={() => setError(null)} />
      {loading ? (
        <p className="text-sm text-slate-500 p-3 text-center">{t("common.loading")}</p>
      ) : classes.length === 0 ? (
        <p className="text-sm text-slate-400 italic p-3 text-center">{t("assignPage.assignClassModal.noClasses")}</p>
      ) : (
        <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-72 overflow-y-auto">
          {classes.map((c) => (
            <label key={c.id} className="flex items-center gap-2 px-3 py-2 text-sm cursor-pointer hover:bg-slate-50">
              <input
                type="checkbox"
                checked={assignedIds.has(c.id)}
                disabled={pendingId === c.id}
                onChange={() => toggle(c.id)}
              />
              <span className="flex-1">{c.classCode} — {c.name}</span>
              {pendingId === c.id && <span className="text-[12px] text-slate-400">{t("assignPage.assignClassModal.savingLabel")}</span>}
            </label>
          ))}
        </div>
      )}
      <div className="flex justify-end pt-3">
        <Button type="button" variant="secondary" size="sm" onClick={onClose}>
          <X className="w-3.5 h-3.5" />
          {t("common.close")}
        </Button>
      </div>
    </Modal>
  );
}

