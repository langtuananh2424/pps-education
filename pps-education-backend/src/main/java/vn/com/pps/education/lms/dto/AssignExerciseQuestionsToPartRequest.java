package vn.com.pps.education.lms.dto;

import jakarta.validation.constraints.NotEmpty;

import java.util.List;

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — gán/gỡ nhãn "Phần A/B..." cho N câu
 * hỏi đã chọn trong 1 Bài (xem Javadoc ExerciseService#assignQuestionsToPart). {@code partLabel} null
 * hoặc rỗng nghĩa là GỠ khỏi Phần (quay về hiển thị phẳng); có giá trị nghĩa là gán/đổi tên Phần.
 */
public record AssignExerciseQuestionsToPartRequest(
        @NotEmpty List<Long> exerciseQuestionIds,
        String partLabel
) {}
