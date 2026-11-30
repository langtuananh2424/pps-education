package vn.com.pps.education.lms.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import vn.com.pps.education.lms.domain.ExerciseQuestion;

import java.util.List;

public interface ExerciseQuestionRepository extends JpaRepository<ExerciseQuestion, Long> {
    List<ExerciseQuestion> findByExerciseIdOrderByDisplayOrder(Long exerciseId);
    boolean existsByExerciseIdAndQuestionId(Long exerciseId, Long questionId);
    long countByExerciseId(Long exerciseId);
    long countBySectionId(Long sectionId);

    /**
     * Bổ sung 2026-11-18, đã xác nhận với người dùng — migration "gộp FILL_IN_BLANK nhóm cũ sang
     * WORD_BANK" (xem QuestionBankMigrationService): tìm MỌI Exercise đang gắn ít nhất 1 câu trong
     * nhóm sắp gộp, để biết Exercise nào cần đổi sang trỏ câu mới.
     */
    List<ExerciseQuestion> findByQuestionIdIn(List<Long> questionIds);
}
