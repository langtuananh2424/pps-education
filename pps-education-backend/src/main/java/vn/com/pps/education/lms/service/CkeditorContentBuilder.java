package vn.com.pps.education.lms.service;

import vn.com.pps.education.lms.domain.Question;

import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — dựng HTML CKEditor5 server-side từ
 * dữ liệu câu hỏi CŨ (chữ thường/legacy, tạo bằng Excel import hoặc form tay trước khi có CKE), dùng
 * CHUNG cho 2 nơi gọi: {@code LegacyQuestionCkeConverter} (chuyển đổi hàng loạt câu đã có) và
 * {@code QuestionImportService} (import Excel thẳng ra câu CKE). Mirror 1:1
 * {@code blankParser.ts#buildCkeditorEditHtml} (admin frontend) — PHẢI giữ đúng từng case, không tự
 * "cải tiến" khác đi, vì FE dùng CHÍNH hàm đó để dựng lại HTML y hệt khi GV bấm Sửa (2 nơi phải luôn
 * cho ra cùng 1 kết quả với cùng 1 input).
 *
 * Khác 1 điểm so với bản FE: FE chỉ dùng hàm này để hiển thị TẠM trong khung sửa (không lưu cho tới khi
 * GV bấm Lưu), còn ở đây kết quả được LƯU THẲNG vào {@code questions.content} — nên bên gọi (migrator)
 * phải tự kiểm tra {@link #isConvertible} trước, không gọi {@link #buildFor} cho câu không đủ điều kiện.
 */
final class CkeditorContentBuilder {

    /** Khớp ĐÚNG cách FE nhận diện ô trống cũ (blankParser.ts) — 3 dấu gạch dưới liên tiếp trở lên. */
    private static final Pattern UNDERSCORE_BLANK = Pattern.compile("_{3,}");

    /**
     * Fix bug thật 2026-11-28 (đã xác nhận với người dùng qua ảnh chụp — đáp án trắc nghiệm hiện LẶP 2
     * LẦN sau khi convert) — trước đây danh sách này mirror NGUYÊN 7 type của CKEDITOR_EDITABLE_TYPES
     * (blankParser.ts:223), NHƯNG bỏ sót phân biệt quan trọng: MULTIPLE_CHOICE/MULTIPLE_ANSWER/
     * TRUE_FALSE/SENTENCE_BUILDING/ESSAY nằm trong CKEDITOR_EDITABLE_REGARDLESS_OF_CONTENT
     * (blankParser.ts:228) — nghĩa là FE LUÔN dựng lại được khung CKE cho các type này từ
     * choices[]/structuredContent MỖI LẦN mở sửa, KHÔNG phụ thuộc hình dạng {@code content} đã lưu —
     * nên hoàn toàn KHÔNG CẦN chuyển đổi content của các type này. Tệ hơn, chuyển đổi chúng còn tạo
     * bug: {@link CkeditorChoiceParser}/{@link CkeditorChunkParser} (luồng Lưu CKE thật) đều BÓC widget
     * `.q-choice-group`/`.q-chunk` ra khỏi content trước khi lưu (xem Javadoc 2 class đó — "giữ nguyên
     * HTML widget trong content sẽ khiến lựa chọn hiện LẶP 2 LẦN") vì học sinh luôn hiển thị đáp án
     * RIÊNG từ bảng `choices`/`structuredContent.chunks`, không đọc lại từ content — build/lưu content
     * có nhúng sẵn widget (như bản cũ của file này làm) đi ngược đúng nguyên tắc đó, gây lặp y hệt.
     * CHỈ còn WORD_BANK/FILL_IN_BLANK thật sự cần chuyển đổi (content của 2 type này chính là nơi lưu
     * widget hiển thị, {@code isCkeditorAuthoredQuestion} phụ thuộc thẳng vào hình dạng content).
     */
    private static final List<Question.QuestionType> EDITABLE_TYPES = List.of(
            Question.QuestionType.WORD_BANK, Question.QuestionType.FILL_IN_BLANK);

    private CkeditorContentBuilder() {
    }

    /**
     * Mirror {@code isCkeditorAuthoredQuestion}/{@code canConvertLegacyWordBank} (blankParser.ts:238-262)
     * — câu đủ điều kiện chuyển đổi hàng loạt: không thuộc nhóm (groupKey), đúng 1 trong 7 type CKE hỗ
     * trợ, CHƯA phải HTML CKE sẵn (tránh convert lại câu đã convert), và với WORD_BANK/FILL_IN_BLANK
     * phải khớp thêm điều kiện riêng (số "___" khớp blanks[], hoặc có correctAnswerText).
     */
    static boolean isConvertible(Question q) {
        if (q.getGroupKey() != null || !EDITABLE_TYPES.contains(q.getQuestionType())) {
            return false;
        }
        if (isCkeditorHtml(q.getContent())) {
            return false; // đã là CKE HTML rồi, không cần/không nên convert lại
        }
        return switch (q.getQuestionType()) {
            case FILL_IN_BLANK -> q.getCorrectAnswerText() != null && !q.getCorrectAnswerText().isBlank();
            case WORD_BANK -> canConvertLegacyWordBank(q);
            default -> false; // không còn case nào khác lọt vào đây — EDITABLE_TYPES chỉ còn 2 type ở trên
        };
    }

    /** Mirror canConvertLegacyWordBank (blankParser.ts:238-243). */
    private static boolean canConvertLegacyWordBank(Question q) {
        Object blanksRaw = q.getStructuredContent() == null ? null : q.getStructuredContent().get("blanks");
        if (!(blanksRaw instanceof List<?> blanks)) {
            return false;
        }
        Matcher matcher = UNDERSCORE_BLANK.matcher(q.getContent() == null ? "" : q.getContent());
        int underscoreCount = 0;
        while (matcher.find()) {
            underscoreCount++;
        }
        return underscoreCount == blanks.size() && underscoreCount > 0;
    }

    /** Mirror isCkeditorHtml (blankParser.ts:12-14). */
    static boolean isCkeditorHtml(String text) {
        return text != null && Pattern.compile("<[a-z][\\s\\S]*>", Pattern.CASE_INSENSITIVE).matcher(text).find();
    }

    /** Dựng HTML CKE cho 1 câu hỏi đã qua {@link #isConvertible} — mirror buildCkeditorEditHtml (blankParser.ts:285-367), chỉ còn case WORD_BANK/FILL_IN_BLANK. */
    static String buildFor(Question q) {
        String audio = q.getAudioUrl() == null || q.getAudioUrl().isBlank()
                ? "" : "<audio controls=\"controls\" src=\"" + escapeHtml(q.getAudioUrl()) + "\"></audio>";
        return switch (q.getQuestionType()) {
            case WORD_BANK -> audio + buildWordBankHtml(q);
            case FILL_IN_BLANK -> audio + buildFillInBlankHtml(q);
            default -> throw new IllegalStateException("Không hỗ trợ dựng CKE cho type " + q.getQuestionType() + " — xem Javadoc EDITABLE_TYPES.");
        };
    }

    /** Mirror case WORD_BANK (blankParser.ts:320-346) — chỉ gọi khi {@link #isConvertible} đã xác nhận chữ thường cũ (content chưa phải HTML). */
    private static String buildWordBankHtml(Question q) {
        List<?> blanks = listOf(q, "blanks");
        String content = q.getContent() == null ? "" : q.getContent();
        String[] parts = UNDERSCORE_BLANK.split(content, -1);
        StringBuilder inner = new StringBuilder();
        for (int i = 0; i < parts.length; i++) {
            inner.append(escapeInlineText(parts[i]));
            if (i < parts.length - 1) {
                String answer = i < blanks.size() ? String.valueOf(blanks.get(i)) : "";
                inner.append("<span class=\"q-blank\" data-blank-id=\"legacy").append(i)
                        .append("\" data-answer=\"").append(escapeHtml(answer)).append("\"></span>");
            }
        }
        String body = "<p>" + inner + "</p>";
        List<?> wordBankOptions = listOf(q, "wordBankOptions");
        if (wordBankOptions.isEmpty()) {
            return body;
        }
        StringBuilder box = new StringBuilder("<div class=\"q-word-bank\" style=\"grid-template-columns: repeat(3, 1fr);\">");
        for (Object w : wordBankOptions) {
            box.append("<span class=\"q-word-bank-item\">").append(escapeHtml(String.valueOf(w))).append("</span>");
        }
        box.append("</div>");
        return box + body;
    }

    /** Mirror case FILL_IN_BLANK (blankParser.ts:347-363). */
    private static String buildFillInBlankHtml(Question q) {
        String answer = q.getCorrectAnswerText() == null ? "" : q.getCorrectAnswerText();
        String blankSpan = "<span class=\"q-blank\" data-blank-id=\"legacy0\" data-answer=\"" + escapeHtml(answer) + "\"></span>";
        String content = q.getContent() == null ? "" : q.getContent();
        Matcher matcher = UNDERSCORE_BLANK.matcher(content);
        if (matcher.find()) {
            String before = escapeInlineText(content.substring(0, matcher.start()));
            String after = escapeInlineText(content.substring(matcher.end()));
            return "<p>" + before + blankSpan + after + "</p>";
        }
        return "<p>" + escapeInlineText(content) + " " + blankSpan + "</p>";
    }

    private static String escapeInlineText(String text) {
        return escapeHtml(text).replace("\n", "<br>");
    }

    private static String escapeHtml(String text) {
        return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
    }

    private static List<?> listOf(Question q, String key) {
        Object raw = q.getStructuredContent() == null ? null : q.getStructuredContent().get(key);
        return raw instanceof List<?> list ? list : List.of();
    }
}
