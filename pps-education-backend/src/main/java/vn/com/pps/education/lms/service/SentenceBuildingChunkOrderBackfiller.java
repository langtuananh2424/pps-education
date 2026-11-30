package vn.com.pps.education.lms.service;

import org.jsoup.Jsoup;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import vn.com.pps.education.lms.domain.Question;
import vn.com.pps.education.lms.dto.SentenceBuildingChunkOrderBackfillReport;
import vn.com.pps.education.lms.repository.QuestionRepository;

import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — fix bug thật (người dùng báo qua ảnh
 * chụp: khối từ "Sắp xếp câu" hiện RANDOM mỗi lần mở xem trước/làm bài, không khớp thứ tự xáo trộn GV
 * đã cố ý liệt kê sẵn trong đề). Nguyên nhân: cơ chế giữ nguyên thứ tự xáo trộn cố định
 * ({@code structuredContent.chunkOrder}, tách từ cột "Nội dung" phân cách bằng "/" — xem
 * {@code QuestionImportService} dòng ~1020-1042) chỉ mới bổ sung 2026-10-21 — câu import TRƯỚC ngày đó
 * không có field này, nên {@code SentenceBuildingPreview}/{@code SentenceBuildingBlock}
 * (FE) rơi về nhánh xáo trộn ngẫu nhiên (đúng thiết kế cho câu KHÔNG theo quy ước "/"-list, nhưng SAI
 * với câu NÀY vì content vẫn đúng hình dạng "/"-list, chỉ là chưa từng được tách ra lưu riêng).
 *
 * Backfill lại {@code chunkOrder} cho dữ liệu CŨ bằng ĐÚNG thuật toán đối chiếu đã dùng lúc import
 * (tách content theo "/", so khớp tập hợp — không phân biệt hoa/thường — với {@code structuredContent.chunks});
 * khớp thì lưu lại đúng thứ tự đã tách làm {@code chunkOrder}, không khớp (content không phải dạng
 * "/"-list, VD câu dẫn thường "Put the words in order.") thì bỏ qua, giữ nguyên xáo trộn ngẫu nhiên như
 * cũ (không có dữ liệu để suy ra thứ tự cố định).
 */
@Service
public class SentenceBuildingChunkOrderBackfiller {

    private final QuestionRepository questionRepository;

    public SentenceBuildingChunkOrderBackfiller(QuestionRepository questionRepository) {
        this.questionRepository = questionRepository;
    }

    /** {@code dryRun=true}: chỉ ĐỌC + TÍNH TOÁN, không ghi gì — trả về đúng báo cáo như sẽ xảy ra nếu chạy thật. */
    @Transactional
    public SentenceBuildingChunkOrderBackfillReport backfillChunkOrder(boolean dryRun) {
        List<Question> candidates = questionRepository.findByQuestionTypeAndGroupKeyIsNullAndStatus(
                Question.QuestionType.SENTENCE_BUILDING, Question.Status.ACTIVE);

        int backfilled = 0;
        int skippedAlreadySet = 0;
        int skippedNoMatch = 0;

        for (Question q : candidates) {
            Map<String, Object> sc = q.getStructuredContent();
            Object chunksRaw = sc == null ? null : sc.get("chunks");
            if (!(chunksRaw instanceof List<?> chunks) || chunks.isEmpty()) {
                skippedNoMatch++;
                continue;
            }
            if (sc.get("chunkOrder") != null) {
                skippedAlreadySet++;
                continue;
            }

            String plainText = Jsoup.parseBodyFragment(q.getContent() == null ? "" : q.getContent()).text();
            List<String> tokens = Arrays.stream(plainText.split("/")).map(String::trim).filter(s -> !s.isEmpty()).toList();
            if (tokens.size() < 2 || tokens.size() != chunks.size()) {
                skippedNoMatch++;
                continue;
            }
            List<String> sortedTokens = tokens.stream().map(String::toLowerCase).sorted().toList();
            List<String> sortedChunks = chunks.stream().map(String::valueOf).map(String::toLowerCase).sorted().toList();
            if (!sortedTokens.equals(sortedChunks)) {
                skippedNoMatch++;
                continue;
            }

            if (!dryRun) {
                Map<String, Object> newStructuredContent = new LinkedHashMap<>(sc);
                newStructuredContent.put("chunkOrder", tokens);
                q.setStructuredContent(newStructuredContent);
                questionRepository.save(q);
            }
            backfilled++;
        }

        return new SentenceBuildingChunkOrderBackfillReport(dryRun, candidates.size(), backfilled, skippedAlreadySet, skippedNoMatch);
    }
}
