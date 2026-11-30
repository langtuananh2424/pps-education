package vn.com.pps.education.lms.service;

import org.springframework.stereotype.Service;
import vn.com.pps.education.lms.domain.Question;
import vn.com.pps.education.lms.dto.FillInBlankGroupMigrationReport;
import vn.com.pps.education.lms.repository.ExerciseAttemptRepository;
import vn.com.pps.education.lms.repository.ExerciseQuestionRepository;
import vn.com.pps.education.lms.repository.QuestionRepository;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Bổ sung 2026-11-18, đã xác nhận với người dùng — migration 1 LẦN (không phải tính năng dùng lâu dài,
 * xem Javadoc {@code QuestionBankMigrationController}): gộp N câu FILL_IN_BLANK rời (cùng
 * {@code group_key} cũ, dạng "Cách B"/DIEN_TU_NHOM — mỗi câu có {@code ___} + đáp án RIÊNG, chỉ dùng
 * chung groupKey để hiển thị nối tiếp) thành 1 câu WORD_BANK N-ô. Lý do gộp sang WORD_BANK thay vì xây
 * widget CKE mới: {@code ExerciseAttemptService#structuredPartialScore} đã chấm điểm TỪNG PHẦN theo
 * từng ô cho WORD_BANK sẵn — không cần sửa logic chấm điểm, không cần parser CKE mới, chỉ cần dựng lại
 * đúng hình dạng dữ liệu. Sau khi gộp, câu mới có {@code questionType=WORD_BANK},
 * {@code groupKey=null}, content là HTML CKE — {@code isCkeditorAuthoredQuestion()}
 * (FE {@code blankParser.ts}) tự nhận ra, GV mở sửa trong Ngân hàng câu hỏi sẽ tự vào khung CKE, không
 * cần sửa gì ở Frontend.
 *
 * Việc GHI dữ liệu thật của TỪNG group nằm ở {@link FillInBlankGroupMigrator} (bean RIÊNG, không phải
 * method của class này) — CỐ Ý tách bean để {@code @Transactional} có hiệu lực thật qua Spring proxy:
 * gọi {@code this.someMethod()} nội bộ trong CÙNG 1 bean sẽ KHÔNG đi qua proxy AOP, khiến
 * {@code @Transactional} vô tác dụng (self-invocation, lỗi kinh điển của Spring AOP) — tách bean là
 * cách chuẩn để tránh bẫy này mà không cần tự inject `ApplicationContext`/self-reference.
 */
@Service
public class QuestionBankMigrationService {

    private final QuestionRepository questionRepository;
    private final ExerciseQuestionRepository exerciseQuestionRepository;
    private final ExerciseAttemptRepository exerciseAttemptRepository;
    private final FillInBlankGroupMigrator groupMigrator;

    public QuestionBankMigrationService(QuestionRepository questionRepository,
                                         ExerciseQuestionRepository exerciseQuestionRepository,
                                         ExerciseAttemptRepository exerciseAttemptRepository,
                                         FillInBlankGroupMigrator groupMigrator) {
        this.questionRepository = questionRepository;
        this.exerciseQuestionRepository = exerciseQuestionRepository;
        this.exerciseAttemptRepository = exerciseAttemptRepository;
        this.groupMigrator = groupMigrator;
    }

    /**
     * {@code dryRun=true}: chỉ ĐỌC + TÍNH TOÁN, không ghi gì vào DB — trả về đúng báo cáo như sẽ xảy ra
     * nếu chạy thật, để người dùng đối chiếu trước khi chạy {@code dryRun=false}. Mỗi group xử lý ĐỘC
     * LẬP trong giao dịch riêng ({@link FillInBlankGroupMigrator#migrateOneGroup}) — 1 group lỗi không
     * phá các group khác đã/sẽ migrate.
     *
     * {@code curriculumId} (bổ sung 2026-11-28, đã xác nhận với người dùng — sửa lại từ
     * {@code questionBankId}: 1 Ngân hàng câu hỏi chỉ ứng với 1 LESSON, không phải cả khối/sách) — lọc
     * migration CHỈ cho đúng 1 khối/chương trình (nhiều Unit/Lesson) thay vì toàn hệ thống cùng lúc,
     * giảm rủi ro khi chạy thật trên production. {@code null} = chạy toàn hệ thống như cũ (local/test).
     */
    public FillInBlankGroupMigrationReport migrateFillInBlankGroupsToWordBank(boolean dryRun, Long curriculumId, Long actorUserId) {
        List<String> groupKeys = questionRepository.findDistinctGroupKeysByQuestionTypeAndStatus(
                Question.QuestionType.FILL_IN_BLANK, Question.Status.ACTIVE, curriculumId);

        int groupsMigrated = 0;
        int groupsSkippedAudioConflict = 0;
        int groupsSkippedOtherError = 0;
        int exercisesReattached = 0;
        int exercisesSkippedHasAttempts = 0;
        List<String> skippedAudioConflictGroupKeys = new ArrayList<>();
        List<String> skippedErrorDetails = new ArrayList<>();

        for (String groupKey : groupKeys) {
            List<Question> groupQuestions = questionRepository.findByQuestionTypeAndGroupKeyAndStatusOrderByIdAsc(
                    Question.QuestionType.FILL_IN_BLANK, groupKey, Question.Status.ACTIVE);
            if (groupQuestions.isEmpty()) {
                continue;
            }

            Set<String> distinctAudio = groupQuestions.stream()
                    .map(Question::getAudioUrl)
                    .filter(a -> a != null && !a.isBlank())
                    .collect(Collectors.toCollection(LinkedHashSet::new));
            if (distinctAudio.size() > 1) {
                groupsSkippedAudioConflict++;
                skippedAudioConflictGroupKeys.add(groupKey);
                continue;
            }
            String sharedAudioUrl = distinctAudio.stream().findFirst().orElse(null);

            try {
                FillInBlankGroupMigrator.GroupMigrationOutcome outcome = dryRun
                        ? planOnly(groupQuestions)
                        : groupMigrator.migrateOneGroup(groupKey, groupQuestions, sharedAudioUrl, actorUserId);
                groupsMigrated++;
                exercisesReattached += outcome.exercisesReattached();
                exercisesSkippedHasAttempts += outcome.exercisesSkippedHasAttempts();
            } catch (Exception ex) {
                groupsSkippedOtherError++;
                skippedErrorDetails.add(groupKey + ": " + ex.getMessage());
            }
        }

        return new FillInBlankGroupMigrationReport(dryRun, groupsMigrated, groupsSkippedAudioConflict,
                groupsSkippedOtherError, exercisesReattached, exercisesSkippedHasAttempts,
                skippedAudioConflictGroupKeys, skippedErrorDetails);
    }

    /** Tính toán đúng kết quả SẼ xảy ra mà không ghi gì — dùng cho dryRun=true (mirror đúng vòng lặp Exercise ở {@link FillInBlankGroupMigrator}). */
    private FillInBlankGroupMigrator.GroupMigrationOutcome planOnly(List<Question> groupQuestions) {
        List<Long> oldQuestionIds = groupQuestions.stream().map(Question::getId).toList();
        List<Long> exerciseIds = exerciseQuestionRepository.findByQuestionIdIn(oldQuestionIds).stream()
                .map(eq -> eq.getExercise().getId())
                .distinct()
                .toList();
        int reattached = 0;
        int skippedHasAttempts = 0;
        for (Long exerciseId : exerciseIds) {
            if (exerciseAttemptRepository.existsByExerciseId(exerciseId)) {
                skippedHasAttempts++;
            } else {
                reattached++;
            }
        }
        return new FillInBlankGroupMigrator.GroupMigrationOutcome(reattached, skippedHasAttempts);
    }
}
