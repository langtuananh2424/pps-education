package vn.com.pps.education.lms.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import vn.com.pps.education.lms.domain.ExerciseAttempt;

import java.util.Collection;
import java.util.List;

public interface ExerciseAttemptRepository extends JpaRepository<ExerciseAttempt, Long> {
    long countByExerciseIdAndStudentId(Long exerciseId, Long studentId);

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-14 — tất cả lượt làm BTVN đã GIAO
     * (exercise_assignment_id khác NULL, loại trừ SELF_PRACTICE) của 1 học sinh, mọi lớp/exercise,
     * dùng cho tab "Bài tập về nhà" của StudentProfileService (mirror pattern findByStudentIdWithContext
     * của các repo nguồn khác trong hồ sơ học tập).
     */
    @Query("select a from ExerciseAttempt a " +
            "join fetch a.exercise ex " +
            "join fetch a.exerciseAssignment ea " +
            "join fetch ea.schoolClass " +
            "where a.student.id = :studentId and a.exerciseAssignment is not null " +
            "order by a.submittedAt desc nulls last, a.startedAt desc")
    List<ExerciseAttempt> findByStudentIdWithContext(@Param("studentId") Long studentId);

    /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-06 — đếm lượt làm CHỈ trong phạm vi 1 bản giao cụ thể (mirror ReviewVideoQuestionSubmissionRepository#countBy...AndReviewVideoAssignmentId), dùng cho retake/maxAttempts khi giao lại = 1 lượt mới. */
    long countByExerciseAssignmentIdAndStudentId(Long exerciseAssignmentId, Long studentId);

    List<ExerciseAttempt> findByExerciseIdAndStudentIdOrderByAttemptNumberDesc(Long exerciseId, Long studentId);

    /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-06 — lượt làm CHỈ trong phạm vi 1 bản giao cụ thể (dùng cho listMyAssignedExercises#toAssignedResponse, tránh lộ điểm/trạng thái của lượt giao khác). */
    List<ExerciseAttempt> findByExerciseAssignmentIdAndStudentIdOrderByAttemptNumberDesc(Long exerciseAssignmentId, Long studentId);

    List<ExerciseAttempt> findByExerciseAssignmentIdOrderByAttemptNumberDesc(Long exerciseAssignmentId);

    /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-06 — dùng cho ExerciseReportService#getQuestionStats (phân tích câu hỏi theo LƯỢT ĐẦU TIÊN, không phải lượt mới nhất). */
    List<ExerciseAttempt> findByExerciseAssignmentIdOrderByAttemptNumberAsc(Long exerciseAssignmentId);

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-22 — ứng
     * viên cho ExerciseAttemptTimeoutSchedulerService (enforcement
     * Exercise.timeLimitMinutes): mọi lượt đang làm dở của 1 Bài CÓ giới
     * hạn thời gian. Lọc chính xác "đã quá giờ" thực hiện trong Java
     * (so startedAt.plusMinutes(timeLimitMinutes) với now) để không phụ
     * thuộc cú pháp cộng khoảng thời gian riêng của từng DB.
     */
    List<ExerciseAttempt> findByStatusAndExercise_TimeLimitMinutesIsNotNull(ExerciseAttempt.Status status);

    /**
     * UC-74 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-30) — mọi lượt làm của nhiều Bài × nhiều học
     * sinh trong 1 truy vấn, cho thống kê BTVN nhiều buổi của trợ lý nhận xét (tránh N+1 theo từng học sinh/Bài).
     * Theo Bài (không theo bản giao) để khớp cách tính % "BTVN buổi trước" trên bảng
     * ({@code HomeworkProgressService#grammarProgressLabel}).
     */
    List<ExerciseAttempt> findByExerciseIdInAndStudentIdIn(Collection<Long> exerciseIds, Collection<Long> studentIds);

    /**
     * Bổ sung 2026-11-18, đã xác nhận với người dùng — migration "gộp FILL_IN_BLANK nhóm cũ sang
     * WORD_BANK" (xem QuestionBankMigrationService) chỉ được tự động đổi cấu trúc exercise_questions của
     * 1 Exercise khi Exercise đó CHƯA từng có lượt làm nào (kể cả IN_PROGRESS) — tránh phá lịch sử/điểm
     * học sinh đã/đang làm dở, dù câu hỏi mới giữ nguyên nội dung/đáp án.
     */
    boolean existsByExerciseId(Long exerciseId);
}
