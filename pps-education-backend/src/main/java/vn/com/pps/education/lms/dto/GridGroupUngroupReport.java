package vn.com.pps.education.lms.dto;

import java.util.List;

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — báo cáo kết quả bỏ {@code group_key}
 * của các group "Bảng lưới"/"Lựa chọn trong câu" (tiền tố "grid-"/"cloze-"), xem {@code GridGroupUngrouper}.
 */
public record GridGroupUngroupReport(
        boolean dryRun,
        int groupsFound,
        int groupsUngrouped,
        int questionsUngrouped,
        int groupsSkippedOtherError,
        List<String> skippedErrorDetails) {
}
