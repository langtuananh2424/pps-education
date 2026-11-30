package vn.com.pps.education.lms.dto;

import jakarta.validation.constraints.NotEmpty;

import java.util.List;

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — gộp N câu WORD_BANK 1-ô đứng riêng
 * trong 1 Bài thành lại 1 câu WORD_BANK N-ô duy nhất (ngược lại tính năng Tách câu riêng). Xem
 * ExerciseService#mergeWordBankQuestionsIntoOne.
 */
public record MergeWordBankQuestionsRequest(
        @NotEmpty List<Long> exerciseQuestionIds
) {}
