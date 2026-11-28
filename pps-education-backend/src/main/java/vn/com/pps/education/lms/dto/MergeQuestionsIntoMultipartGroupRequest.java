package vn.com.pps.education.lms.dto;

import jakarta.validation.constraints.NotEmpty;

import java.util.List;

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-17 — gộp N câu
 * (Question.id, KHÔNG phải exerciseQuestionId) đứng riêng trong 1 Bài thành
 * 1 nhóm "bài nhiều phần" để dùng "Sửa cả khung". Xem ExerciseService#mergeQuestionsIntoMultipartGroup.
 */
public record MergeQuestionsIntoMultipartGroupRequest(
        @NotEmpty List<Long> questionIds
) {}
