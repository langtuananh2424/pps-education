package vn.com.pps.education.lms.dto;

import java.util.List;

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — báo cáo sửa lại dữ liệu đã bị
 * {@code LegacyQuestionCkeConverter} (bản cũ, có bug) lưu nhầm widget `.q-choice-group`/`.q-chunk`
 * thẳng vào {@code content}, gây lặp đáp án/khối sắp xếp ở màn xem trước/làm bài — xem
 * {@code CkeConversionRepairer}.
 */
public record CkeConversionRepairReport(
        boolean dryRun,
        int candidatesFound,
        int repaired,
        int skippedOtherError,
        List<String> skippedErrorDetails) {
}
