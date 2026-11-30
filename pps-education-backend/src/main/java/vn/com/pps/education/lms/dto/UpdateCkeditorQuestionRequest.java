package vn.com.pps.education.lms.dto;

import jakarta.validation.constraints.NotBlank;

import java.math.BigDecimal;

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-15 — sửa câu hỏi đã tạo bằng khung
 * CKEditor5: gửi lại TOÀN BỘ HTML đã soạn, backend parse lại bằng đúng builder lúc tạo theo
 * {@code questionType} hiện có (KHÔNG cho đổi loại câu — xem
 * QuestionBankService#buildCkeditorUpdateRequest). Các trường không có ở đây (đoạn văn tham khảo,
 * nhãn, Key Grammar, tapescript...) giữ nguyên giá trị đã lưu.
 *
 * Sửa lại 2026-11-30, đã xác nhận với người dùng qua ảnh chụp — ẢNH minh hoạ câu hỏi KHÔNG còn
 * "giữ nguyên giá trị đã lưu" như trước (bug thật: FE không nhúng ảnh vào tài liệu sửa nên không có
 * đường đổi/xoá, Lưu "Sửa cả khung" còn âm thầm xoá mất ảnh) — giờ ảnh là 1 widget THẬT trong
 * {@code html} ({@code <img class="q-question-image">}, xem Javadoc
 * {@link vn.com.pps.education.lms.service.CkeditorHtmlSanitizer#extractAndRemoveImageSrc}), đổi/xoá
 * được qua CKE y hệt Audio.
 */
public record UpdateCkeditorQuestionRequest(
        @NotBlank String html,
        String explanation,
        BigDecimal defaultPoints
) {
}
