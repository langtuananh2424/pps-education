package vn.com.pps.education.lms.service;

import org.jsoup.Jsoup;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import vn.com.pps.education.lms.domain.Question;
import vn.com.pps.education.lms.dto.SentenceBuildingChunkOrderBackfillReport;
import vn.com.pps.education.lms.repository.QuestionRepository;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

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
 * Backfill lại {@code chunkOrder} cho dữ liệu CŨ bằng thuật toán đối chiếu MỞ RỘNG so với lúc import
 * (QuestionImportService chỉ so khớp tập hợp y hệt từng ký tự) — xem Javadoc
 * {@link #tryMatchContentToChunks}.
 *
 * Sửa lại 2026-11-30, đã xác nhận với người dùng qua ảnh chụp (Ex.4 "Rearrange the words...", câu "a /
 * lives / family / My / apartment / nice / in / .") — thuật toán CŨ chỉ so khớp CHÍNH XÁC từng token,
 * bỏ qua trường hợp RẤT PHỔ BIẾN: GV gõ dấu chấm câu cuối câu TÁCH RIÊNG 1 ô trong "Nội dung" (VD "... /
 * in / ."), trong khi đáp án đúng (structuredContent.chunks) lại gắn LIỀN dấu chấm vào từ cuối câu thật
 * (VD "apartment.") — 2 vị trí khác nhau (từ "trong đề" xáo trộn ngẫu nhiên có thể không phải từ cuối
 * câu thật). Thuật toán cũ coi đây là "không khớp" (364/369 trước đó phần lớn rơi vào ca này) — giờ bóc
 * riêng các token CHỈ TOÀN dấu câu (".", "!", "?"...) ra khỏi "Nội dung" trước khi so khớp, và so khớp
 * phần CHỮ THÔI (bỏ dấu câu cuối) giữa 2 bên — khớp thì dựng lại {@code chunkOrder} bằng ĐÚNG chuỗi gốc
 * trong {@code chunks[]} (giữ nguyên dấu câu thật), xếp theo thứ tự xáo trộn trong "Nội dung".
 */
@Service
public class SentenceBuildingChunkOrderBackfiller {

    private static final Pattern PUNCTUATION_ONLY = Pattern.compile("^\\p{Punct}+$");
    private static final Pattern TRAILING_PUNCTUATION = Pattern.compile("\\p{Punct}+$");

    private final QuestionRepository questionRepository;

    public SentenceBuildingChunkOrderBackfiller(QuestionRepository questionRepository) {
        this.questionRepository = questionRepository;
    }

    /** {@code dryRun=true}: chỉ ĐỌC + TÍNH TOÁN, không ghi gì — trả về đúng báo cáo như sẽ xảy ra nếu chạy thật. */
    @Transactional
    public SentenceBuildingChunkOrderBackfillReport backfillChunkOrder(boolean dryRun) {
        // Fix bug thật 2026-11-30, đã xác nhận với người dùng qua ảnh chụp — trước đây lọc
        // groupKey IS NULL, bỏ sót câu đã gộp "multipart-..." (groupKey không liên quan gì tới thứ tự
        // xáo trộn hiển thị của riêng từng câu).
        List<Question> candidates = questionRepository.findByQuestionTypeAndStatus(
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
            List<String> rawTokens = Arrays.stream(plainText.split("/")).map(String::trim).filter(s -> !s.isEmpty()).toList();
            List<String> chunkOrder = tryMatchContentToChunks(rawTokens, chunks);
            if (chunkOrder == null) {
                skippedNoMatch++;
                continue;
            }

            if (!dryRun) {
                Map<String, Object> newStructuredContent = new LinkedHashMap<>(sc);
                newStructuredContent.put("chunkOrder", chunkOrder);
                q.setStructuredContent(newStructuredContent);
                questionRepository.save(q);
            }
            backfilled++;
        }

        return new SentenceBuildingChunkOrderBackfillReport(dryRun, candidates.size(), backfilled, skippedAlreadySet, skippedNoMatch);
    }

    /**
     * Thử khớp danh sách token tách từ "Nội dung" (thứ tự xáo trộn gốc) với {@code chunks[]} (đáp án
     * đúng). Bỏ các token CHỈ TOÀN dấu câu (VD "." đứng riêng) khỏi phía "Nội dung", so khớp phần CHỮ
     * (bỏ dấu câu cuối mỗi bên, không phân biệt hoa/thường) dạng tập hợp — khớp đủ số lượng VÀ khớp
     * từng chữ thì dựng lại {@code chunkOrder} bằng ĐÚNG chuỗi gốc của {@code chunks[]} (giữ dấu câu
     * thật), xếp theo thứ tự "Nội dung". Trả {@code null} nếu không khớp (giữ xáo trộn ngẫu nhiên).
     */
    private static List<String> tryMatchContentToChunks(List<String> rawTokens, List<?> chunks) {
        List<String> contentWords = rawTokens.stream().filter(t -> !PUNCTUATION_ONLY.matcher(t).matches()).toList();
        if (contentWords.size() < 2 || contentWords.size() != chunks.size()) {
            return null;
        }

        List<String> chunkTexts = chunks.stream().map(String::valueOf).toList();
        List<String> sortedContentCore = contentWords.stream().map(String::toLowerCase).sorted().toList();
        List<String> sortedChunkCore = chunkTexts.stream()
                .map(c -> TRAILING_PUNCTUATION.matcher(c).replaceAll(""))
                .map(String::toLowerCase).sorted().toList();
        if (!sortedContentCore.equals(sortedChunkCore)) {
            return null;
        }

        List<String> remainingChunks = new ArrayList<>(chunkTexts);
        List<String> chunkOrder = new ArrayList<>();
        for (String word : contentWords) {
            String wordLower = word.toLowerCase();
            int foundIndex = -1;
            for (int i = 0; i < remainingChunks.size(); i++) {
                String core = TRAILING_PUNCTUATION.matcher(remainingChunks.get(i)).replaceAll("").toLowerCase();
                if (core.equals(wordLower)) {
                    foundIndex = i;
                    break;
                }
            }
            if (foundIndex == -1) {
                return null; // không nên xảy ra (đã so khớp tập hợp ở trên), phòng hờ dữ liệu bất thường
            }
            chunkOrder.add(remainingChunks.remove(foundIndex));
        }
        return chunkOrder;
    }
}
