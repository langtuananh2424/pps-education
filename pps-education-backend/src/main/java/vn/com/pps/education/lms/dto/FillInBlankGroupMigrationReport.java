package vn.com.pps.education.lms.dto;

import java.util.List;

/**
 * Bổ sung 2026-11-18, đã xác nhận với người dùng — kết quả chạy
 * {@code QuestionBankMigrationService#migrateFillInBlankGroupsToWordBank} (migration 1 lần, gộp N câu
 * FILL_IN_BLANK rời cùng groupKey cũ — dạng "DIEN_TU_NHOM" — thành 1 câu WORD_BANK để mở sửa được bằng
 * CKE). {@code dryRun=true} trả về đúng báo cáo NHƯ SẼ XẢY RA mà không ghi gì vào DB.
 */
public record FillInBlankGroupMigrationReport(
        boolean dryRun,
        int groupsMigrated,
        int groupsSkippedAudioConflict,
        int groupsSkippedOtherError,
        int exercisesReattached,
        int exercisesSkippedHasAttempts,
        List<String> skippedAudioConflictGroupKeys,
        List<String> skippedErrorDetails
) {
}
