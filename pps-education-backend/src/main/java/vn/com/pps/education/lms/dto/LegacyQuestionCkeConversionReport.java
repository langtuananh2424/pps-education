package vn.com.pps.education.lms.dto;

import java.util.List;

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — báo cáo chuyển đổi hàng loạt câu hỏi
 * CŨ (chữ thường) sang CKE, mirror cấu trúc {@code FillInBlankGroupMigrationReport}. Xem
 * {@code LegacyQuestionCkeConverter}.
 */
public record LegacyQuestionCkeConversionReport(
        boolean dryRun,
        int totalCandidates,
        int converted,
        int skippedHasStudentAnswers,
        int skippedOtherError,
        List<String> skippedErrorDetails
) {}
