package vn.com.pps.education.lms.service;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import vn.com.pps.education.lms.domain.Question;
import vn.com.pps.education.lms.dto.GridGroupUngroupReport;
import vn.com.pps.education.lms.repository.QuestionRepository;

import java.util.ArrayList;
import java.util.List;

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — bỏ {@code group_key} của các group
 * "Bảng lưới"/"Lựa chọn trong câu" (tiền tố "grid-"/"cloze-", luôn MULTIPLE_CHOICE — xem
 * {@code CkeditorGroupParser}) để từng câu con trở thành câu ĐƠN, tự mở được khung CKE ngay khi GV bấm
 * Sửa (MULTIPLE_CHOICE đã nằm trong {@code CKEDITOR_EDITABLE_REGARDLESS_OF_CONTENT}, blankParser.ts —
 * chỉ cần hết groupKey là đủ).
 *
 * KHÔNG đụng vào {@code content}/{@code choices}/{@code referencePassage} của từng câu — mỗi câu con đã
 * có đủ dữ liệu độc lập, đúng, từ lúc import (xem khảo sát SQL exercise G6-STD-C1-U1-SUB1-L1-EX5:
 * {@code reference_passage} đã lưu riêng từng dòng, không tập trung — với "cloze-", {@code content} chỉ
 * là nhãn chung chung "Chỗ trống N", KHÔNG phải câu hỏi thật, nhưng ĐÚNG hệt những gì màn hiển thị hiện
 * tại (GridQuestionGroupPreview/GridQuestionGroup) đang hiện cho mỗi dòng — bỏ groupKey không đổi gì về
 * HÌNH THỨC hiển thị, chỉ đổi đường render từ "grid" sang "single"). Đoạn văn chung (passage có
 * "(1)___", "(2)___"...) KHÔNG mất khỏi màn hình học sinh sau khi bỏ nhóm — FE (admin
 * {@code ExerciseStudentPreviewModal.tsx}, user {@code TakeExerciseModal.tsx}) đã được bổ sung
 * {@code computePassagesToShowForSingleBlocks}/{@code ReferencePassageBlock} để hiện lại
 * {@code referencePassage} cho câu ĐƠN (trước đó chỉ khối "grid" mới hiện), có khử trùng lặp theo đúng
 * cơ chế {@code lastPassage} đã dùng cho khối "grid".
 *
 * KHÔNG cần lưới an toàn {@code student_answers} như {@link LegacyQuestionCkeConverter} — groupKey
 * CHỈ dùng để gom hiển thị (xem `.claude/rules/architecture.md`, không có logic chấm điểm nào đọc
 * {@code Question.groupKey}, xác nhận qua grep {@code ExerciseAttemptService}), nên bỏ groupKey không
 * làm sai lệch điểm/đáp án đã chấm của bất kỳ lượt làm bài nào, kể cả lượt cũ.
 *
 * Bổ sung "cloze-" 2026-11-28 (đã xác nhận với người dùng qua ảnh chụp — Ex.6 "Read the text below and
 * choose the best answer... for each blank", lỗi "Câu #7312 thuộc Bảng lưới/Lựa chọn trong câu — nội
 * dung câu con đã bị rút gọn, không gộp lại được" khi bấm "Gộp & Sửa chung") — ban đầu chỉ xử lý
 * "grid-", nay mở rộng xử lý CHUNG cả 2 tiền tố (cùng cơ chế, cùng type MULTIPLE_CHOICE, cùng cách hiển
 * thị hiện tại qua GridQuestionGroupPreview/GridQuestionGroup).
 */
@Service
public class GridGroupUngrouper {

    private static final List<String> GROUP_KEY_PREFIXES = List.of("grid-", "cloze-");

    private final QuestionRepository questionRepository;

    public GridGroupUngrouper(QuestionRepository questionRepository) {
        this.questionRepository = questionRepository;
    }

    /**
     * {@code dryRun=true}: chỉ ĐỌC + TÍNH TOÁN, không ghi gì — trả về đúng báo cáo như sẽ xảy ra nếu
     * chạy thật. {@code curriculumId}: tuỳ chọn, lọc theo 1 khối/chương trình — {@code null} = toàn hệ
     * thống (mirror {@code LegacyQuestionCkeConverter#convertLegacyQuestionsToCke}).
     */
    @Transactional
    public GridGroupUngroupReport ungroupGridQuestions(boolean dryRun, Long curriculumId) {
        int groupsFound = 0;
        int groupsUngrouped = 0;
        int questionsUngrouped = 0;
        int groupsSkippedOtherError = 0;
        List<String> skippedErrorDetails = new ArrayList<>();

        for (String prefix : GROUP_KEY_PREFIXES) {
            List<String> groupKeys = questionRepository.findDistinctGroupKeysByPrefixAndTypeAndStatus(
                    Question.QuestionType.MULTIPLE_CHOICE, prefix, Question.Status.ACTIVE, curriculumId);
            groupsFound += groupKeys.size();

            for (String groupKey : groupKeys) {
                try {
                    List<Question> members = questionRepository.findByQuestionTypeAndGroupKeyAndStatusOrderByIdAsc(
                            Question.QuestionType.MULTIPLE_CHOICE, groupKey, Question.Status.ACTIVE);
                    if (members.isEmpty()) {
                        continue;
                    }
                    if (!dryRun) {
                        for (Question q : members) {
                            q.setGroupKey(null);
                        }
                        questionRepository.saveAll(members);
                    }
                    groupsUngrouped++;
                    questionsUngrouped += members.size();
                } catch (Exception ex) {
                    groupsSkippedOtherError++;
                    skippedErrorDetails.add(groupKey + ": " + ex.getMessage());
                }
            }
        }

        return new GridGroupUngroupReport(dryRun, groupsFound, groupsUngrouped, questionsUngrouped,
                groupsSkippedOtherError, skippedErrorDetails);
    }
}
