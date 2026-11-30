package vn.com.pps.education.lms.service;

import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import vn.com.pps.education.lms.domain.Question;
import vn.com.pps.education.lms.dto.CkeConversionRepairReport;
import vn.com.pps.education.lms.repository.QuestionRepository;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — sửa lại dữ liệu đã bị
 * {@link LegacyQuestionCkeConverter} BẢN CŨ (có bug, đã fix ở {@link CkeditorContentBuilder}) lưu nhầm
 * widget `.q-choice-group` (MULTIPLE_CHOICE/MULTIPLE_ANSWER/TRUE_FALSE)/`.q-chunk` (SENTENCE_BUILDING)
 * thẳng vào {@code content} — gây đáp án/khối sắp xếp hiện LẶP 2 LẦN ở "Xem trước"/Portal học sinh
 * (nội dung đã nhúng sẵn widget, CỘNG THÊM màn hiển thị vẫn render riêng từ bảng `choices`/
 * `structuredContent.chunks` như thiết kế gốc).
 *
 * Bóc widget ra khỏi content y hệt {@link CkeditorChoiceParser#parse}/{@link CkeditorChunkParser#parse}
 * (luồng Lưu CKE thật) — khác ở chỗ KHÔNG throw lỗi khi thiếu widget/stem rỗng (dữ liệu đã lưu rồi, chỉ
 * cần BÓC LẠI, không phải validate input mới): SENTENCE_BUILDING mà bóc xong còn rỗng thì khôi phục lại
 * đúng câu dẫn mặc định (mirror CKEDITOR_DEFAULT_CHUNK_INSTRUCTION, blankParser.ts:221) — bản cũ của
 * {@code CkeditorContentBuilder#buildSentenceBuildingHtml} đã cố tình bỏ trống stem khi content TRÙNG
 * đúng câu dẫn mặc định này.
 */
@Service
public class CkeConversionRepairer {

    private static final String DEFAULT_CHUNK_INSTRUCTION = "Sắp xếp các khối từ dưới đây thành câu hoàn chỉnh:";
    private static final Set<String> BLOCK_TAGS = Set.of("p", "li", "td", "th", "div");
    private static final List<Question.QuestionType> AFFECTED_TYPES = List.of(
            Question.QuestionType.MULTIPLE_CHOICE, Question.QuestionType.MULTIPLE_ANSWER,
            Question.QuestionType.TRUE_FALSE, Question.QuestionType.SENTENCE_BUILDING);

    private final QuestionRepository questionRepository;

    public CkeConversionRepairer(QuestionRepository questionRepository) {
        this.questionRepository = questionRepository;
    }

    /** {@code dryRun=true}: chỉ ĐỌC + TÍNH TOÁN, không ghi gì — trả về đúng báo cáo như sẽ xảy ra nếu chạy thật. */
    @Transactional
    public CkeConversionRepairReport repairBadlyConvertedChoiceAndChunkQuestions(boolean dryRun) {
        List<Question> candidates = questionRepository.findBadlyConvertedChoiceOrChunkQuestions(
                Question.Status.ACTIVE, AFFECTED_TYPES);

        int repaired = 0;
        int skippedOtherError = 0;
        List<String> skippedErrorDetails = new ArrayList<>();

        for (Question q : candidates) {
            try {
                String repairedContent = q.getQuestionType() == Question.QuestionType.SENTENCE_BUILDING
                        ? repairSentenceBuilding(q.getContent())
                        : repairChoiceGroup(q.getContent());
                if (!dryRun) {
                    q.setContent(repairedContent);
                    questionRepository.save(q);
                }
                repaired++;
            } catch (Exception ex) {
                skippedOtherError++;
                skippedErrorDetails.add("Câu #" + q.getId() + ": " + ex.getMessage());
            }
        }

        return new CkeConversionRepairReport(dryRun, candidates.size(), repaired, skippedOtherError, skippedErrorDetails);
    }

    /** Mirror {@link CkeditorChoiceParser#parse} — bóc `.q-choice-group` ra, giữ lại stem còn lại. */
    private static String repairChoiceGroup(String content) {
        Document doc = Jsoup.parseBodyFragment(content == null ? "" : content);
        doc.select(".q-choice-group").remove();
        return doc.body().html().trim();
    }

    /** Mirror {@link CkeditorChunkParser#parse} — bóc nguyên khối cha chứa `.q-chunk`, khôi phục câu dẫn mặc định nếu rỗng. */
    private static String repairSentenceBuilding(String content) {
        Document doc = Jsoup.parseBodyFragment(content == null ? "" : content);
        for (Element chunk : doc.select(".q-chunk")) {
            Element container = closestBlockAncestor(chunk);
            if (container != null) {
                container.remove();
            } else {
                chunk.remove();
            }
        }
        String stem = doc.body().html().trim();
        return stem.isBlank() ? DEFAULT_CHUNK_INSTRUCTION : stem;
    }

    private static Element closestBlockAncestor(Element el) {
        Element current = el.parent();
        while (current != null) {
            if (BLOCK_TAGS.contains(current.tagName())) {
                return current;
            }
            current = current.parent();
        }
        return null;
    }
}
