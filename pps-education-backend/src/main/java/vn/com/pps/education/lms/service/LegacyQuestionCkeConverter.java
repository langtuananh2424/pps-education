package vn.com.pps.education.lms.service;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import vn.com.pps.education.lms.domain.Question;
import vn.com.pps.education.lms.dto.LegacyQuestionCkeConversionReport;
import vn.com.pps.education.lms.repository.QuestionRepository;
import vn.com.pps.education.lms.repository.StudentAnswerRepository;

import java.util.ArrayList;
import java.util.List;

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — chuyển đổi HÀNG LOẠT câu hỏi CŨ (chữ
 * thường, tạo trước khi có CKE bằng Excel import hoặc form tay) sang HTML CKE, để câu đó tự mở đúng
 * khung CKE khi GV bấm Sửa (xem {@code isCkeditorAuthoredQuestion}, blankParser.ts) MÀ KHÔNG PHẢI đợi
 * GV tự bấm Lưu 1 lần — người dùng xác nhận đây là nhu cầu ƯU TIÊN HƠN việc import nhanh câu mới (xem
 * plan "Tạo câu hỏi/Bài nhanh hơn").
 *
 * Khác hẳn {@link QuestionBankMigrationService}/{@link FillInBlankGroupMigrator} (gộp N câu FILL_IN_BLANK
 * rời cùng groupKey thành 1 câu WORD_BANK — bắt buộc archive+tạo mới+reattach exercise_questions vì đổi
 * CẤU TRÚC): ở đây là chuyển đổi 1-1, KHÔNG đổi cấu trúc/ý nghĩa đáp án — chỉ đổi CÁCH LƯU từ chữ thường
 * sang HTML tương đương — nên chỉ cần sửa {@code content} TẠI CHỖ, không cần archive/tạo câu mới/đụng
 * exercise_questions. Vẫn giữ lưới an toàn {@code student_answers} (mirror
 * {@code QuestionBankService#archiveQuestionsSafely}) dù không archive, vì đổi `content` của câu ĐÃ
 * được học sinh làm (dù ý nghĩa đáp án không đổi) vẫn rủi ro hiển thị sai lệch dữ liệu lịch sử.
 */
@Service
public class LegacyQuestionCkeConverter {

    /**
     * Fix bug thật 2026-11-28 (đã xác nhận với người dùng qua ảnh chụp — đáp án trắc nghiệm/khối sắp
     * xếp hiện LẶP 2 LẦN sau khi convert) — thu hẹp từ 7 type xuống còn ĐÚNG 2 type thật sự cần chuyển
     * đổi, xem Javadoc {@link CkeditorContentBuilder#isConvertible} (EDITABLE_TYPES).
     */
    private static final List<Question.QuestionType> CONVERTIBLE_TYPES = List.of(
            Question.QuestionType.WORD_BANK, Question.QuestionType.FILL_IN_BLANK);

    private final QuestionRepository questionRepository;
    private final StudentAnswerRepository studentAnswerRepository;

    public LegacyQuestionCkeConverter(QuestionRepository questionRepository,
                                       StudentAnswerRepository studentAnswerRepository) {
        this.questionRepository = questionRepository;
        this.studentAnswerRepository = studentAnswerRepository;
    }

    /**
     * {@code dryRun=true}: chỉ ĐỌC + TÍNH TOÁN, không ghi gì — trả về đúng báo cáo như sẽ xảy ra nếu
     * chạy thật. {@code curriculumId}: tuỳ chọn, lọc theo 1 khối/chương trình (mirror
     * {@code QuestionBankMigrationService#migrateFillInBlankGroupsToWordBank}) — {@code null} = toàn hệ
     * thống (dùng cho local/test).
     */
    @Transactional
    public LegacyQuestionCkeConversionReport convertLegacyQuestionsToCke(boolean dryRun, Long curriculumId, Long actorUserId) {
        List<Question> candidates = questionRepository.findLegacyCkeConversionCandidates(
                Question.Status.ACTIVE, CONVERTIBLE_TYPES, curriculumId);

        int converted = 0;
        int skippedHasStudentAnswers = 0;
        int skippedOtherError = 0;
        List<String> skippedErrorDetails = new ArrayList<>();

        for (Question q : candidates) {
            if (!CkeditorContentBuilder.isConvertible(q)) {
                continue; // không đủ điều kiện (đã là CKE HTML, hoặc WORD_BANK/FILL_IN_BLANK không khớp dữ liệu) — không tính là lỗi, bỏ qua lặng lẽ
            }
            if (studentAnswerRepository.existsByQuestionId(q.getId())) {
                skippedHasStudentAnswers++;
                continue;
            }
            try {
                String ckeHtml = CkeditorContentBuilder.buildFor(q);
                if (!dryRun) {
                    q.setContent(ckeHtml);
                    questionRepository.save(q);
                }
                converted++;
            } catch (Exception ex) {
                skippedOtherError++;
                skippedErrorDetails.add("Câu #" + q.getId() + ": " + ex.getMessage());
            }
        }

        return new LegacyQuestionCkeConversionReport(dryRun, candidates.size(), converted,
                skippedHasStudentAnswers, skippedOtherError, skippedErrorDetails);
    }
}
