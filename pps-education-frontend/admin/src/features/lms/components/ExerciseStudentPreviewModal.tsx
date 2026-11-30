import React, { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import Modal from "@/components/ui/Modal";
import { renderRichText } from "@/lib/richText";
import { isCkeditorHtml } from "../ckeditor/blankParser";
import CkeditorHtmlPreview from "../ckeditor/CkeditorHtmlPreview";
import { ExerciseQuestionResponse, ExerciseResponse, listExerciseQuestions } from "../api";
import {
  CHOICE_TYPES,
  ChoiceButtons,
  QuestionImages,
  QuestionPreview,
  SentenceBuildingPreview,
  SpeakingInputPreview,
  WordBankPreview,
  useChoiceSelection
} from "./QuestionPreview";

/**
 * Bổ sung 2026-09-24 (đã xác nhận với người dùng, sửa bug thật) — lưới ảnh "Match the words with their
 * correct picture" chỉ hiện ảnh + số thứ tự, BỎ nội dung câu. Trước đây áp cho MỌI nhóm FILL_IN_BLANK có
 * ảnh, kể cả bài có câu thật (VD "Ex. 3: ___ is my pen here.") → học sinh mất nội dung câu. Chỉ coi là
 * lưới ảnh khi nội dung mỗi câu KHÔNG có chữ thật (chỉ số thứ tự + chỗ trống, VD "1. ___").
 */
function isBlankOnlyContent(content: string | null | undefined): boolean {
  return (content ?? "").replace(/[\d.)_\s]/g, "") === "";
}

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-18 — câu trắc nghiệm soạn bằng CKE
 * thường chỉ có 1 đoạn dẫn ĐƠN GIẢN (đúng 1 thẻ <p> duy nhất, không bảng/ảnh/nhiều khối) — GV phản
 * hồi ép xuống dòng riêng với số câu (giống WORD_BANK nhiều khối) làm đề trông rời rạc, muốn "Câu 1:
 * Before a school..." liền 1 dòng như câu chữ thường. Bóc đúng 1 lớp <p>...</p> bọc ngoài để ghép
 * chung 1 dòng với số câu khi nội dung đủ đơn giản (không còn thẻ khối nào khác bên trong) — các dạng
 * phức tạp hơn (WORD_BANK Box A/B, bảng, nhiều đoạn) vẫn giữ nguyên bố cục xuống dòng cũ, không đụng.
 */
function unwrapSimpleInlineHtml(html: string): string | null {
  const trimmed = html.trim();
  const match = trimmed.match(/^<p[^>]*>([\s\S]*)<\/p>$/i);
  if (!match) return null;
  const inner = match[1];
  if (/<(p|div|table|ul|ol|img|audio|hr)[\s/>]/i.test(inner)) return null;
  return inner;
}

/** Bổ sung 2026-08-28 — chia mảng thành các hàng cố định `size` phần tử, dùng để dựng bảng hộp từ vựng (wordBox). */
function chunkArray<T>(items: T[], size: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    rows.push(items.slice(i, i + size));
  }
  return rows;
}

/**
 * V3 (bổ sung 2026-09-04, đã xác nhận với người dùng — mirror TakeExerciseModal.tsx bên app user vì
 * không import chéo được) — chỉ coi dòng trống (2+ \n liên tiếp) là ranh giới đoạn văn thật (VD 3 đoạn
 * Tom/Max/Anna của "Bài đọc hiểu — Lưới", GridQuestionBuilder nối bằng "\n\n" theo dạng "Tên: nội
 * dung") — giữ lại làm dòng trống hiển thị, MỌI \n đơn lẻ còn lại (rác copy-paste Word/PDF) gộp thành
 * khoảng trắng; đồng thời tách riêng tên nhân vật khỏi nội dung để hiện thành dòng tiêu đề in đậm
 * riêng, khớp đúng hình thức đề giấy gốc — đoạn không khớp mẫu "Tên: nội dung" thì hiện nguyên văn.
 *
 * V4 (fix bug thật 2026-09-08, đã xác nhận với người dùng qua ảnh chụp, mirror TakeExerciseModal.tsx
 * bên app user) — transcript bài Nghe dạng hội thoại dán từ trang web/PDF thường CHỈ có 1 \n giữa mỗi
 * lượt nói (không có dòng trống thật) — chèn thêm 1 dòng trống ẢO trước mỗi dòng bắt đầu bằng
 * "Tên:"/"N." TRƯỚC khi split.
 */
/**
 * V4 2026-09-13 (đã xác nhận với người dùng) — đoạn ĐẦU TIÊN đứng riêng (tách bởi dòng trống), không
 * khớp dạng "Nhãn: nội dung", và đủ ngắn/không có dấu chấm câu giữa đoạn (không phải câu văn thường) thì
 * coi là TIÊU ĐỀ bài đọc (VD "THE BENEFITS OF GARDENING") -- in đậm giống hệt "Nhãn:" thay vì hiện như
 * một đoạn văn thường.
 */
function parsePassageParagraphs(text: string): { name: string | null; content: string; isTitle: boolean; isSectionBreak: boolean }[] {
  const withTurnBreaks = text.replace(/\n(?=\s*(?:[^\n:]{1,40}:\s|\d+\.\s))/g, "\n\n");
  const rawParagraphs = withTurnBreaks
    .split(/\n\s*\n/)
    .map((para) => para.replace(/\s*\n\s*/g, " ").trim())
    .filter(Boolean);
  // Xet TIEU DE truoc khi thu tach "Ten: noi dung" -- tieu de tu than co the chua dau ":" (VD
  // "COLLECTING: A VALUABLE ACTIVITY OR JUST A HOBBY?"), tach theo ":" truoc se lam mat 1 nua tieu de.
  return rawParagraphs.map((para, i) => {
    const isTitle = i === 0 && rawParagraphs.length > 1 && para.length <= 100 && !/[.!?]\s+[A-Z]/.test(para);
    if (isTitle) return { name: null, content: para, isTitle: true, isSectionBreak: false };
    // Bổ sung 2026-10-17 (đã xác nhận với người dùng, mirror TakeExerciseModal.tsx bên app user — ảnh
    // chụp đoạn "SCHOOL FACILITIES" đứng GIỮA referencePassage không in đậm vì isTitle CHỈ áp dụng đoạn
    // ĐẦU TIÊN) — đoạn VIẾT HOA TOÀN BỘ, ngắn, không chứa ":" ở BẤT KỲ vị trí nào đều coi là tiêu đề PHỤ
    // — in đậm + có đường kẻ ngăn cách phía trên để tách rõ với nhóm nội dung ngay trước đó.
    const isAllCapsHeading = i > 0 && para.length <= 100 && /[A-Za-z]/.test(para) && para === para.toUpperCase() && !para.includes(":");
    if (isAllCapsHeading) return { name: null, content: para, isTitle: false, isSectionBreak: true };
    const match = para.match(/^([^:\n]{1,40}):\s*([\s\S]+)$/);
    return match
      ? { name: match[1].trim(), content: match[2].trim(), isTitle: false, isSectionBreak: false }
      : { name: null, content: para, isTitle: false, isSectionBreak: false };
  });
}

type RenderBlock =
  | { type: "single"; question: ExerciseQuestionResponse }
  | {
      type: "grid";
      groupKey: string;
      referencePassage: string | null;
      audioUrl: string | null;
      // Bổ sung 2026-10-19 (đã xác nhận với người dùng — ANH_DIEN_TU) — ảnh DÙNG CHUNG cho cả nhóm
      // (mirror referencePassage/audioUrl ở trên), khác imageUrl RIÊNG từng câu ở DIEN_TU_NHOM (xem
      // isSharedImageGroup bên dưới).
      imageUrl: string | null;
      wordBox: string[] | null;
      instruction: string | null;
      questions: ExerciseQuestionResponse[];
    };

/** Mirror portal/src/features/portal/components/TakeExerciseModal.tsx#groupQuestionsByGroupKey — cùng quy tắc gộp câu hỏi "Đọc hiểu — lưới"/"1 audio nhiều câu" mà học sinh thấy. */
function groupQuestionsByGroupKey(questions: ExerciseQuestionResponse[]): RenderBlock[] {
  const blocks: RenderBlock[] = [];
  for (const q of questions) {
    const last = blocks[blocks.length - 1];
    if (q.groupKey && last && last.type === "grid" && last.groupKey === q.groupKey) {
      last.questions.push(q);
      continue;
    }
    if (q.groupKey) {
      blocks.push({
        type: "grid",
        groupKey: q.groupKey,
        referencePassage: q.referencePassage,
        audioUrl: q.audioUrl,
        imageUrl: q.imageUrl,
        wordBox: q.structuredContent?.wordBox ?? null,
        instruction: q.structuredContent?.instruction ?? null,
        questions: [q]
      });
    } else {
      blocks.push({ type: "single", question: q });
    }
  }
  return mergeSingleQuestionsSharingPassage(blocks);
}

/**
 * Fix bug thật 2026-11-28 (đã xác nhận với người dùng qua ảnh chụp — sau khi bỏ `groupKey` khỏi nhóm
 * "Bảng lưới"/"Lựa chọn trong câu" cũ (xem GridGroupUngrouper, backend) để sửa được bằng CKE, MỖI câu
 * con hiện thành 1 khung "CÂU N" to, rời rạc, không còn giống đề gốc (1 đoạn văn + danh sách câu/lựa
 * chọn gọn) — gom lại 2+ câu ĐƠN liền kề cùng CHUNG `referencePassage` thành 1 khối hiển thị DẠNG
 * GIỐNG grid cũ (tái dùng NGUYÊN {@link GridQuestionGroupPreview}/GridQuestionRowPreview, không cần sửa
 * gì thêm ở đó). CHỈ gom HIỂN THỊ (groupKey giả tiền tố "__shared-passage-", KHÔNG lưu DB) — từng câu
 * vẫn độc lập, sửa riêng từng câu qua CKE bình thường, không ảnh hưởng gì ở tầng dữ liệu.
 *
 * Câu ĐƠN có referencePassage nhưng KHÔNG có câu liền kề nào cùng đoạn văn (run length 1 — hiếm, group
 * "grid-"/"cloze-" gốc luôn có ≥2 câu con) thì GIỮ NGUYÊN "single" — ReferencePassageBlock tự hiện ở
 * chỗ gọi (xem computePassagesToShowForSingleBlocks).
 */
function mergeSingleQuestionsSharingPassage(blocks: RenderBlock[]): RenderBlock[] {
  const result: RenderBlock[] = [];
  let i = 0;
  while (i < blocks.length) {
    const block = blocks[i];
    if (block.type !== "single" || !block.question.referencePassage) {
      result.push(block);
      i++;
      continue;
    }
    let j = i;
    const passage = block.question.referencePassage;
    while (j < blocks.length) {
      const next = blocks[j];
      if (next.type !== "single" || next.question.referencePassage !== passage) break;
      j++;
    }
    const run = blocks.slice(i, j) as Extract<RenderBlock, { type: "single" }>[];
    if (run.length >= 2) {
      const first = run[0].question;
      result.push({
        type: "grid",
        groupKey: `__shared-passage-${first.id}`,
        referencePassage: first.referencePassage,
        audioUrl: first.audioUrl,
        imageUrl: first.imageUrl,
        wordBox: first.structuredContent?.wordBox ?? null,
        instruction: first.structuredContent?.instruction ?? null,
        questions: run.map((b) => b.question)
      });
    } else {
      result.push(run[0]);
    }
    i = j;
  }
  return result;
}

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-10-20 (V218 — "Số thứ tự hiển thị ghi đè") —
 * TRƯỚC ĐÂY hàm này tự đếm tuần tự thuần túy từ 1 theo VỊ TRÍ mảng, bỏ qua hẳn
 * `exercise_questions.display_order` THẬT đã lưu trong DB (dù `questions` lấy từ listExerciseQuestions,
 * API thật) — bug có sẵn TRƯỚC KHI có tính năng ghi đè: panel xem trước luôn hiện số 1,2,3... dù học
 * sinh làm bài thật (TakeExerciseModal.tsx) lại hiện ĐÚNG displayOrder đã lưu, 2 nơi lệch nhau bất kỳ
 * khi nào displayOrder không trùng khít vị trí mảng (VD GV ghi đè số hiển thị, hoặc sắp xếp lại câu hỏi
 * theo cách khác không liền mạch từ 1). Sửa: đọc THẲNG displayOrder của câu ĐẦU TIÊN mỗi khối — khớp
 * đúng 1 nguồn dữ liệu DUY NHẤT với màn học sinh làm bài thật, không tính toán lại gì thêm.
 */
function computeStartNumbers(blocks: RenderBlock[]): number[] {
  return blocks.map((b) => (b.type === "grid" ? b.questions[0].displayOrder : b.question.displayOrder));
}

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — câu ĐƠN LẺ (không groupKey, vừa tách
 * khỏi nhóm "Bảng lưới" cũ) vẫn có thể mang `referencePassage` dùng chung với các câu liền kề (đoạn văn
 * Tom/Max/Anna...) — mirror ĐÚNG cách `GridQuestionGroupPreview` đang hiện đoạn văn 1 LẦN DUY NHẤT khi
 * nhiều câu liên tiếp dùng CHUNG referencePassage, áp dụng cho CẢ chuỗi câu phẳng (không chỉ trong 1
 * khối grid) — trả về Map câu hỏi nào cần hiện đoạn văn ngay TRƯỚC nó.
 */
function computePassagesToShowForSingleBlocks(questions: ExerciseQuestionResponse[]): Map<number, string> {
  const result = new Map<number, string>();
  let last: string | null = null;
  for (const q of questions) {
    if (q.referencePassage && q.referencePassage !== last) {
      result.set(q.id, q.referencePassage);
    }
    if (q.referencePassage) {
      last = q.referencePassage;
    }
  }
  return result;
}

/** Mirror JSX đoạn văn tham chiếu của GridQuestionGroupPreview — dùng chung cho cả câu đơn lẻ. */
function ReferencePassageBlock({ passage }: { passage: string }) {
  return isCkeditorHtml(passage) ? (
    <div className="bg-slate-50 rounded-xl p-3 ck-content" dangerouslySetInnerHTML={{ __html: passage }} />
  ) : (
    <div className="bg-slate-50 rounded-xl p-3 space-y-2">
      {parsePassageParagraphs(passage).map((p, i) => (
        <div key={i} className={p.isSectionBreak ? "pt-2 mt-1 border-t border-slate-200" : undefined}>
          {p.name && <p className="text-sm font-black text-slate-800">{renderRichText(p.name)}</p>}
          {p.isTitle || p.isSectionBreak ? (
            <p className="text-sm font-black text-slate-800 text-center">{renderRichText(p.content)}</p>
          ) : (
            <p className="text-sm text-slate-600 whitespace-pre-line">{renderRichText(p.content)}</p>
          )}
        </div>
      ))}
    </div>
  );
}

type PartEntry = { type: "part"; label: string; children: RenderBlock[] } | { type: "flat"; block: RenderBlock };

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — gom MỌI câu LIỀN NHAU cùng chung
 * `partLabel` (VD "A. Circle the correct option") thành 1 khối "Phần" chứa thật (không phải chỉ 1 dòng
 * tiêu đề) — mirror ý tưởng groupQuestionsByGroupKey nhưng ở cấp CAO HƠN (1 Phần có thể chứa nhiều
 * groupKey/câu đơn bên trong). Câu không thuộc Phần nào (`partLabel = null`) vẫn hiển thị phẳng như cũ.
 * Số thứ tự câu hỏi giữ nguyên `displayOrder` thật, không tính lại theo Phần.
 */
function groupByPartLabel(questions: ExerciseQuestionResponse[]): PartEntry[] {
  const entries: PartEntry[] = [];
  let i = 0;
  while (i < questions.length) {
    const label = questions[i].partLabel;
    let j = i;
    while (j < questions.length && questions[j].partLabel === label) j++;
    const chunk = questions.slice(i, j);
    if (!label) {
      // Bổ sung 2026-11-28 (fix bug thật, đã xác nhận với người dùng qua ảnh chụp — đoạn văn tham chiếu
      // lặp lại giữa các câu của CÙNG 1 groupKey grid/multipart/audio) — PHẢI gom nguyên cả đoạn liền
      // kề KHÔNG thuộc Phần nào rồi mới chạy groupQuestionsByGroupKey, không được gọi riêng cho TỪNG
      // câu 1 (trước đây gọi groupQuestionsByGroupKey([questions[i]]) — mảng 1 phần tử luôn tạo ra 1
      // block "grid" chỉ có 1 câu, phá vỡ việc gom N câu cùng groupKey thành 1 khối duy nhất).
      groupQuestionsByGroupKey(chunk).forEach((block) => entries.push({ type: "flat", block }));
    } else {
      entries.push({ type: "part", label, children: groupQuestionsByGroupKey(chunk) });
    }
    i = j;
  }
  return entries;
}

/**
 * Bổ sung 2026-10-29 (đã xác nhận với người dùng) — khi nhiều "phần" khác nhau (VD IELTS Listening
 * Section 1: Q1-6 "điền phiếu thông tin" + Q7-8 "chọn 2 đáp án") được gộp CHUNG 1 groupKey vì cùng 1
 * URL Audio (xem backend QuestionImportService#AUDIO_GROUPABLE_KINDS), khối chỉ hiện ĐÚNG 1 "Hướng dẫn"
 * duy nhất ở đầu (của câu đầu tiên) — Hướng dẫn của các phần sau trong CÙNG khối bị "nuốt" mất hoàn
 * toàn, học sinh không biết câu 7-8 đổi sang dạng bài khác. Tính lại ranh giới: câu nào có
 * structuredContent.instruction KHÁC với Hướng dẫn gần nhất đã hiện (kể cả Hướng dẫn ở đầu khối) thì
 * hiện lại 1 dòng Hướng dẫn mới ngay trước câu đó — chỉ audio là DÙNG CHUNG 1 LẦN, còn Hướng dẫn vẫn
 * tách đúng theo cột "Hướng dẫn" của từng dòng Excel gốc.
 */
function attachSectionInstructions(
  questions: ExerciseQuestionResponse[],
  blockInstruction: string | null
): { question: ExerciseQuestionResponse; sectionInstruction: string | null }[] {
  let lastInstruction = blockInstruction;
  return questions.map((question) => {
    const instruction = question.structuredContent?.instruction ?? null;
    const sectionInstruction = instruction != null && instruction !== lastInstruction ? instruction : null;
    if (sectionInstruction != null) lastInstruction = sectionInstruction;
    return { question, sectionInstruction };
  });
}

interface ExerciseStudentPreviewModalProps {
  exercise: ExerciseResponse;
  onClose: () => void;
}

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-03 — GV yêu cầu xem trước đề ĐÚNG NHƯ
 * học sinh sẽ tương tác (bấm chọn đáp án, kéo/chạm sắp xếp câu, điền hộp từ vựng...) TRƯỚC KHI giao
 * bài, không cần đợi giao xong rồi mới biết. Khác hẳn ExercisePreviewModal (tô sáng đáp án đúng, chỉ
 * đọc) — modal này chỉ dùng endpoint listExerciseQuestions (KHÔNG có choices[].isCorrect, xem Javadoc
 * ExerciseQuestionResponse ở BE) nên không thể lộ đáp án dù có bug, và không gọi bất kỳ API tạo lượt
 * làm bài/lưu câu trả lời nào — mọi lựa chọn chỉ tồn tại trong state cục bộ của trình duyệt GV.
 *
 * KHÔNG tái dùng trực tiếp TakeExerciseModal (app `user`, tách repo/build riêng khỏi app `admin` —
 * không có workspace chung để import chéo) — các khối câu hỏi tương tác ở dưới được viết lại tối giản,
 * bám sát đúng loại câu hỏi/kiểu tương tác của bản gốc, chấp nhận có thể lệch nhau về sau nếu
 * TakeExerciseModal đổi UI mà không cập nhật lại bản này.
 */
export default function ExerciseStudentPreviewModal({ exercise, onClose }: ExerciseStudentPreviewModalProps) {
  const { t } = useTranslation("lms-question-authoring");
  const [questions, setQuestions] = useState<ExerciseQuestionResponse[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    listExerciseQuestions(exercise.id)
      .then((qs) => setQuestions([...qs].sort((a, b) => a.displayOrder - b.displayOrder)))
      .finally(() => setLoading(false));
  }, [exercise.id]);

  const partEntries = useMemo(() => groupByPartLabel(questions), [questions]);
  const passagesToShow = useMemo(() => computePassagesToShowForSingleBlocks(questions), [questions]);

  return (
    <Modal
      open
      onClose={onClose}
      title={t("studentPreviewModal.modalTitle", { title: exercise.title })}
      description={t("studentPreviewModal.modalDescription")}
      size="xl"
    >
      <div className="mb-4 text-[13px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-3">
        {t("studentPreviewModal.disclaimer")}
      </div>

      {loading ? (
        <p className="text-sm text-slate-500 text-center py-6">{t("exercisePreviewModal.loading")}</p>
      ) : questions.length === 0 ? (
        <p className="text-sm text-slate-400 italic text-center py-6">{t("exercisePreviewModal.empty")}</p>
      ) : (
        <div className="space-y-5 max-h-[70vh] overflow-y-auto pr-1">
          {partEntries.map((entry, entryIndex) => {
            if (entry.type === "flat") {
              const block = entry.block;
              const startNumber = block.type === "grid" ? block.questions[0].displayOrder : block.question.displayOrder;
              return block.type === "grid" ? (
                <GridQuestionGroupPreview key={block.groupKey} block={block} hideHeader={questions.length === 1} />
              ) : (
                <React.Fragment key={block.question.id}>
                  {passagesToShow.has(block.question.id) && <ReferencePassageBlock passage={passagesToShow.get(block.question.id)!} />}
                  <QuestionPreview
                    question={block.question}
                    displayNumber={startNumber}
                    hideHeader={questions.length === 1}
                    revealAnswers={false}
                  />
                </React.Fragment>
              );
            }
            const childStartNumbers = computeStartNumbers(entry.children);
            return (
              <div key={`part-${entryIndex}`} className="space-y-3">
                <h4 className="text-[15px] font-black text-ink">{entry.label}</h4>
                <div className="pl-3 border-l-2 border-slate-200 space-y-3">
                  {entry.children.map((block, i) =>
                    block.type === "grid" ? (
                      <GridQuestionGroupPreview key={block.groupKey} block={block} hideHeader={false} />
                    ) : (
                      <React.Fragment key={block.question.id}>
                        {passagesToShow.has(block.question.id) && <ReferencePassageBlock passage={passagesToShow.get(block.question.id)!} />}
                        <QuestionPreview
                          question={block.question}
                          displayNumber={childStartNumbers[i]}
                          hideHeader={false}
                        />
                      </React.Fragment>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}

/** Mirror TakeExerciseModal#GridQuestionGroup — "Đọc hiểu — lưới" / "1 audio nhiều câu". */
function GridQuestionGroupPreview({
  block,
  hideHeader = false
}: {
  block: Extract<RenderBlock, { type: "grid" }>;
  /** Bổ sung 2026-11-27 — xem Javadoc hideHeader ở QuestionPreview.tsx, áp dụng tương tự cho nhóm (groupKey) chỉ còn ĐÚNG 1 câu (VD vừa gộp "Ex. 2" Phần A+B) — bỏ luôn khung viền ngoài, không chỉ nhãn số. */
  hideHeader?: boolean;
}) {
  const { t } = useTranslation("lms-question-authoring");
  // Bổ sung 2026-10-19 (đã xác nhận với người dùng — ANH_TRAC_NGHIEM/ANH_DIEN_TU): phân biệt với
  // isDistinctPictureMatchGrid bên dưới — ở ĐÂY cả nhóm dùng CHUNG ĐÚNG 1 ảnh (mirror
  // referencePassage/audioUrl, hiện 1 LẦN DUY NHẤT ở đầu khối), bất kể questionType, khác DIEN_TU_NHOM
  // nơi MỖI câu có 1 ảnh KHÁC NHAU (hiện lặp lại trong lưới nhỏ bên dưới).
  const isSharedImageGroup =
    block.imageUrl != null && block.questions.length >= 2 && block.questions.every((q) => q.imageUrl === block.imageUrl);
  const isDistinctPictureMatchGrid =
    !isSharedImageGroup &&
    block.questions.length >= 2 &&
    block.questions.every((q) => q.imageUrl && q.questionType === "FILL_IN_BLANK" && isBlankOnlyContent(q.questionContent));
  let lastPassage: string | null = block.referencePassage ?? null;
  return (
    <div className={hideHeader ? "space-y-3" : "border border-slate-200 rounded-[16px] p-4 sm:p-5 space-y-3"}>
      {/* V3 2026-09-04 — xem Javadoc parsePassageParagraphs: mỗi đoạn hiện tên nhân vật thành dòng tiêu
          đề in đậm riêng (khớp đúng hình thức đề giấy gốc), nội dung đoạn tự ngắt dòng theo khung. */}
      {block.referencePassage && <ReferencePassageBlock passage={block.referencePassage} />}
      {/*
       * Bổ sung 2026-10-19 (đã xác nhận với người dùng — ANH_TRAC_NGHIEM/ANH_DIEN_TU) — ảnh DÙNG CHUNG
       * hiện 1 LẦN DUY NHẤT ở đây (mirror block.referencePassage ở trên), KHÔNG lặp lại trong từng dòng
       * câu hỏi bên dưới (xem prop hideImage ở GridQuestionRowPreview).
       *
       * Fix bug thật 2026-10-30 (đã xác nhận với người dùng qua ảnh chụp, so sánh đề giấy gốc) — trước
       * đây hiện SAU "Hướng dẫn"/hộp từ vựng/audio — sai thứ tự so với đề giấy gốc (ảnh/biểu đồ tham
       * chiếu luôn đứng NGAY SAU tiêu đề Ex., TRƯỚC câu lệnh "A. Complete..."). Chuyển lên đây, ngay sau
       * đoạn văn tham chiếu — mirror đúng vị trí referencePassage.
       */}
      {isSharedImageGroup && block.imageUrl && <QuestionImages imageUrl={block.imageUrl} large />}

      {/*
       * Fix bug thật 2026-10-29 (đã xác nhận với người dùng qua ảnh chụp, so sánh đề giấy gốc) — "Hướng
       * dẫn" trước đây hiện TRƯỚC đoạn văn tham chiếu (referencePassage) — sai thứ tự so với đề giấy gốc
       * (đoạn văn đọc hiểu đứng TRƯỚC, "Hướng dẫn"/câu lệnh câu hỏi đứng NGAY TRÊN câu 1, SAU đoạn văn).
       * Chuyển xuống đây (sau đoạn văn/ảnh tham chiếu, trước hộp từ vựng/câu hỏi) để khớp đúng bố cục sách.
       */}
      {block.instruction && <p className="text-sm sm:text-base italic font-bold text-slate-500 whitespace-pre-line">{renderRichText(block.instruction)}</p>}

      {block.wordBox && block.wordBox.length > 0 && (
        <table className="w-full border-collapse text-sm text-slate-800">
          <tbody>
            {chunkArray(block.wordBox, 4).map((row, ri) => (
              <tr key={ri}>
                {row.map((w, ci) => (
                  <td key={ci} className="border border-slate-200 text-center font-bold px-2 py-2">
                    {w}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {block.audioUrl && (
        // eslint-disable-next-line jsx-a11y/media-has-caption
        <audio controls src={block.audioUrl} className="w-full" />
      )}

      {/*
       * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-18, mirror TakeExerciseModal#GridQuestionGroup
       * — bài "Match the words with their correct picture" (DIEN_TU_NHOM, mỗi câu 1 ảnh KHÁC NHAU) đúng
       * hình thức sách in là LƯỚI ảnh nhỏ gọn, ô điền ngay dưới mỗi ảnh — không liệt kê dọc từng câu 1 dòng.
       */}
      {isDistinctPictureMatchGrid ? (
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-3">
          {block.questions.map((q) => (
            <div key={q.id} className="space-y-1.5">
              <img src={q.imageUrl ?? undefined} alt="" className="w-full aspect-square object-contain rounded-xl border border-slate-200 bg-white" />
              <p className="text-center text-[12px] font-bold text-slate-400">{q.displayOrder}</p>
              <input
                placeholder={t("studentPreviewModal.answerPlaceholder")}
                className="w-full bg-slate-50 border border-slate-200 text-sm p-2 rounded-xl text-center focus:outline-none"
              />
            </div>
          ))}
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {attachSectionInstructions(block.questions, block.instruction).map(({ question: q, sectionInstruction }) => {
            // Mirror TakeExerciseModal — đoạn văn riêng của phần sau (khối chỉ hiện sẵn đoạn văn câu đầu).
            const showOwnPassage = !!q.referencePassage && q.referencePassage !== lastPassage;
            if (q.referencePassage) lastPassage = q.referencePassage;
            // Fix bug thật 2026-10-29 (đã xác nhận với người dùng qua ảnh chụp) — câu WORD_BANK tự hiện
            // "Hướng dẫn" riêng qua prop `instruction` của WordBankPreview bên dưới (xem GridQuestionRowPreview),
            // nếu CŨNG hiện thêm đoạn <p> sectionInstruction ở đây thì "Hướng dẫn" bị lặp 2 LẦN cho câu
            // WORD_BANK (1 lần ở đây, 1 lần trong WordBankPreview) — kể cả khi sectionInstruction đã null
            // (trùng block.instruction) vẫn còn 1 lần lặp từ WordBankPreview vì nó đọc THẲNG
            // question.structuredContent.instruction, không biết gì về việc block đã hiện rồi. Truyền
            // sectionInstruction xuống làm NGUỒN DUY NHẤT cho WordBankPreview#instruction (xem
            // GridQuestionRowPreview) thay vì đọc lại structuredContent.instruction — tự động null khi
            // trùng Hướng dẫn đã hiện (ở block hoặc section trước), không cần đoạn <p> riêng nữa.
            const isWordBankRow = q.questionType === "WORD_BANK" && !!q.structuredContent?.blanks;
            return (
              <React.Fragment key={q.id}>
                {sectionInstruction && !isWordBankRow && (
                  <p className="pt-2 text-sm sm:text-base italic font-bold text-slate-500 whitespace-pre-line">{renderRichText(sectionInstruction)}</p>
                )}
                {showOwnPassage && (
                  <div className="pt-3">
                    {isCkeditorHtml(q.referencePassage) ? (
                      <div className="bg-slate-50 rounded-xl p-3 ck-content" dangerouslySetInnerHTML={{ __html: q.referencePassage! }} />
                    ) : (
                      <p className="bg-slate-50 rounded-xl p-3 text-sm text-slate-600 whitespace-pre-line">{renderRichText(q.referencePassage)}</p>
                    )}
                  </div>
                )}
                <GridQuestionRowPreview
                  question={q}
                  displayNumber={q.displayOrder}
                  hideImage={isSharedImageGroup}
                  sectionInstruction={sectionInstruction}
                  hideHeader={hideHeader}
                />
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
}

function GridQuestionRowPreview({
  question,
  displayNumber,
  hideImage,
  sectionInstruction,
  hideHeader = false
}: {
  question: ExerciseQuestionResponse;
  displayNumber: number;
  /** Bổ sung 2026-10-19 (đã xác nhận với người dùng — ANH_DIEN_TU) — true khi ảnh của câu này đã hiện
   * 1 LẦN DUY NHẤT ở đầu khối nhóm (block.imageUrl, xem GridQuestionGroupPreview), không lặp lại ở đây. */
  hideImage?: boolean;
  /** Bổ sung 2026-10-29 (đã xác nhận với người dùng) — "Hướng dẫn" ĐÃ qua dedup ở GridQuestionGroupPreview
   * (null nếu trùng Hướng dẫn đã hiện ở block hoặc câu liền trước) — dùng làm nguồn DUY NHẤT cho
   * WordBankPreview#instruction bên dưới, xem Javadoc ở chỗ gọi component này. */
  sectionInstruction?: string | null;
  /** Bổ sung 2026-11-27 — xem Javadoc hideHeader ở QuestionPreview.tsx. */
  hideHeader?: boolean;
}) {
  const { t } = useTranslation("lms-question-authoring");
  const isChoiceRow = CHOICE_TYPES.has(question.questionType) && question.choices.length > 0;
  const isFillInBlankRow = question.questionType === "FILL_IN_BLANK";
  const isSpeakingRow = question.questionType === "SPEAKING";
  // Fix bug thật (người dùng báo "thiếu block chọn từ/chỗ lưu đáp án" ở màn Xem trước dạng học sinh)
  // — mirror fix ở TakeExerciseModal.tsx#GridQuestionGroup bên app user: khối lưới (grid, có groupKey)
  // trước đây CHỈ rẽ nhánh isChoiceRow/isFillInBlankRow/isSpeakingRow, bỏ sót hẳn WORD_BANK/
  // SENTENCE_BUILDING (đã có sẵn ở QuestionPreview#câu ĐƠN LẺ) — câu "Sắp xếp từ"/"Điền hộp từ vựng"
  // nằm trong 1 nhóm (VD "Ex. 3" gộp Part A sắp xếp câu + Part B điền từ) không hiện khối chọn từ nào.
  const isWordBankRow = question.questionType === "WORD_BANK" && !!question.structuredContent?.blanks;
  const isSentenceBuildingRow = question.questionType === "SENTENCE_BUILDING" && !!question.structuredContent?.chunks;
  const { selected, toggle } = useChoiceSelection(question.questionType === "MULTIPLE_ANSWER");
  // Bổ sung 2026-10-19 (đã xác nhận với người dùng — ANH_DIEN_TU) — khi ảnh đã hiện dùng chung ở đầu
  // khối (hideImage=true) VÀ nội dung chỉ là "___" (GV không gõ số nữa, số thứ tự đã hiện qua
  // displayNumber) — ẩn luôn phần nội dung lặp, chỉ còn "{displayNumber}." gọn gàng.
  // WordBankPreview bên dưới tự render questionContent làm chính văn bản tương tác (mirror
  // QuestionPreview#WORD_BANK câu đơn lẻ) — hiện lại nguyên văn ở đây sẽ bị lặp cả đoạn 2 lần.
  const hideContentText = isWordBankRow || (hideImage && isBlankOnlyContent(question.questionContent));
  // Sửa lại 2026-11-17, đã xác nhận với người dùng — BỎ quy tắc cũ "bài nhiều phần GV tự gõ số, hệ
  // thống ẩn số tự động" (gây khó: GV phải tự quản lý số qua đường kẻ ngang). Giờ MỌI câu đều hiện số
  // tự động (displayOrder), kể cả content là HTML (CKE/đồng bộ dữ liệu cũ) hay chữ thường.
  const isHtmlRow = isCkeditorHtml(question.questionContent);

  // Fix bug thật 2026-11-18 (đã xác nhận với người dùng qua ảnh chụp — câu WORD_BANK trong 1 khối
  // "grid" (groupKey, VD nhóm "Sửa cả khung"/gộp nhiều câu) mất hẳn nhãn "Câu N"/điểm, dù
  // QuestionPreview.tsx#câu ĐƠN LẺ ĐÃ hiện đúng nhãn này cho CÙNG trường hợp WORD_BANK+HTML — mirror
  // lại y hệt nhãn đó ở đây cho nhất quán giữa 2 nơi.
  if (isHtmlRow && isWordBankRow) {
    // Fix bug thật 2026-11-28 (đã xác nhận với người dùng qua ảnh chụp — mirror ĐÚNG fix ở
    // QuestionPreview.tsx#câu đơn lẻ) — 2 nhánh return SỚM này bỏ sót audioUrl riêng của câu
    // (khác audio DÙNG CHUNG cả khối đã hiện ở GridQuestionGroupPreview#block.audioUrl).
    const audio = question.audioUrl && (
      // eslint-disable-next-line jsx-a11y/media-has-caption
      <audio controls src={question.audioUrl} className="w-full" />
    );
    if (hideHeader) {
      return (
        <div className="space-y-2">
          {audio}
          <CkeditorHtmlPreview authoredHtml={question.questionContent} />
        </div>
      );
    }
    return (
      <div className="py-2.5 space-y-2">
        <div className="flex items-start justify-between gap-3">
          <span className="block text-slate-400 text-xs uppercase tracking-wider">
            {t("studentPreviewModal.questionNumberPrefix", { number: question.displayNumberLabel ?? displayNumber })}
          </span>
          <span className="text-[12px] text-slate-400 font-bold shrink-0">{t("studentPreviewModal.pointsSuffix", { points: question.points })}</span>
        </div>
        {audio}
        <CkeditorHtmlPreview authoredHtml={question.questionContent} />
      </div>
    );
  }

  const inlineHtml = isHtmlRow ? unwrapSimpleInlineHtml(question.questionContent) : null;

  return (
    <div className="py-2.5 space-y-2">
      {isHtmlRow ? (
        !hideContentText &&
        (inlineHtml != null ? (
          <span className="text-sm text-slate-800">
            <span className="font-bold text-slate-400 mr-1">
              {t("studentPreviewModal.questionNumberPrefix", { number: question.displayNumberLabel ?? displayNumber })}
            </span>
            <span className="ck-content" dangerouslySetInnerHTML={{ __html: inlineHtml }} />
          </span>
        ) : (
          <div>
            {/* Nội dung CKE nhiều khối (bảng/ảnh/nhiều đoạn) — không ép chung 1 dòng với số được (vỡ
                bố cục), mirror ĐÚNG cách QuestionPreview.tsx đang làm: số là 1 dòng nhãn nhỏ riêng,
                nội dung xuống dòng ngay dưới. */}
            <span className="block text-slate-400 text-xs uppercase tracking-wider mb-1">
              {t("studentPreviewModal.questionNumberPrefix", { number: question.displayNumberLabel ?? displayNumber })}
            </span>
            <span className="ck-content block text-sm text-slate-800" dangerouslySetInnerHTML={{ __html: question.questionContent }} />
          </div>
        ))
      ) : (
        <span className="text-sm font-bold text-slate-800">
          {question.displayNumberLabel ?? displayNumber}.{!hideContentText && <> {renderRichText(question.questionContent)}</>}
        </span>
      )}

      {!hideImage && question.imageUrl && <QuestionImages imageUrl={question.imageUrl} />}

      {isChoiceRow && <ChoiceButtons choices={question.choices} selected={selected} onToggle={toggle} />}

      {isFillInBlankRow && (
        <input
          placeholder={t("studentPreviewModal.answerPlaceholder")}
          className="w-full bg-slate-50 border border-slate-200 text-sm p-2.5 rounded-xl focus:outline-none"
        />
      )}

      {isSpeakingRow && <SpeakingInputPreview />}

      {isWordBankRow && (
        <WordBankPreview
          content={question.questionContent}
          wordPool={
            question.structuredContent!.inputMode === "text"
              ? (question.structuredContent!.wordBankOptions ?? [])
              : (question.structuredContent!.wordBankOptions ?? question.structuredContent!.blanks!)
          }
          inputMode={question.structuredContent!.inputMode}
          formMode={question.structuredContent!.format === "form"}
          instruction={sectionInstruction ?? (question.structuredContent!.format === "form" ? question.referencePassage : null)}
        />
      )}

      {isSentenceBuildingRow && (
        <SentenceBuildingPreview chunkPool={question.structuredContent!.chunks!} chunkOrder={question.structuredContent!.chunkOrder} />
      )}
    </div>
  );
}
