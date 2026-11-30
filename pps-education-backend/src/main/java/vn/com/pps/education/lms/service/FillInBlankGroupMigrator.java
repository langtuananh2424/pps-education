package vn.com.pps.education.lms.service;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import vn.com.pps.education.lms.domain.Question;
import vn.com.pps.education.lms.domain.QuestionBank;
import vn.com.pps.education.lms.dto.CreateQuestionRequest;
import vn.com.pps.education.lms.dto.QuestionResponse;
import vn.com.pps.education.lms.repository.ExerciseAttemptRepository;
import vn.com.pps.education.lms.repository.ExerciseQuestionRepository;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Bean RIÊNG khỏi {@link QuestionBankMigrationService} — xem Javadoc ở đó về lý do tách (self-invocation
 * khiến {@code @Transactional} vô tác dụng nếu gọi nội bộ trong cùng 1 bean). Ghi dữ liệu thật của ĐÚNG
 * 1 group FILL_IN_BLANK cũ trong 1 giao dịch — thành công trọn vẹn hoặc không đổi gì.
 */
@Service
class FillInBlankGroupMigrator {

    /** Khớp ĐÚNG cách FE nhận diện ô trống cũ ({@code blankParser.ts}) — 3 dấu gạch dưới liên tiếp trở lên. */
    private static final Pattern UNDERSCORE_BLANK = Pattern.compile("_{3,}");

    record GroupMigrationOutcome(int exercisesReattached, int exercisesSkippedHasAttempts) {
    }

    private final ExerciseQuestionRepository exerciseQuestionRepository;
    private final ExerciseAttemptRepository exerciseAttemptRepository;
    private final QuestionBankService questionBankService;
    private final ExerciseService exerciseService;

    FillInBlankGroupMigrator(ExerciseQuestionRepository exerciseQuestionRepository,
                              ExerciseAttemptRepository exerciseAttemptRepository,
                              QuestionBankService questionBankService,
                              ExerciseService exerciseService) {
        this.exerciseQuestionRepository = exerciseQuestionRepository;
        this.exerciseAttemptRepository = exerciseAttemptRepository;
        this.questionBankService = questionBankService;
        this.exerciseService = exerciseService;
    }

    @Transactional
    GroupMigrationOutcome migrateOneGroup(String groupKey, List<Question> groupQuestions, String sharedAudioUrl,
                                           Long actorUserId) {
        Question first = groupQuestions.get(0);
        QuestionBank bank = first.getQuestionBank();

        List<String> blanks = new ArrayList<>();
        StringBuilder contentHtml = new StringBuilder();
        List<String> explanations = new ArrayList<>();
        for (int i = 0; i < groupQuestions.size(); i++) {
            Question q = groupQuestions.get(i);
            blanks.add(q.getCorrectAnswerText() == null ? "" : q.getCorrectAnswerText());
            contentHtml.append(buildBlankParagraph(q, "legacy" + i));
            if (q.getExplanation() != null && !q.getExplanation().isBlank()) {
                explanations.add(q.getExplanation().trim());
            }
        }

        BigDecimal totalPoints = groupQuestions.stream()
                .map(Question::getDefaultPoints)
                .reduce(BigDecimal.ZERO, BigDecimal::add);

        Map<String, Object> structuredContent = new LinkedHashMap<>();
        structuredContent.put("blanks", blanks);

        CreateQuestionRequest request = new CreateQuestionRequest(
                bank.getId(),
                Question.QuestionType.WORD_BANK.name(),
                first.getSkill() == null ? null : first.getSkill().name(),
                first.getDifficulty() == null ? null : first.getDifficulty().name(),
                contentHtml.toString(),
                sharedAudioUrl,
                null,
                null,
                explanations.isEmpty() ? null : String.join("\n\n", explanations),
                null,
                totalPoints,
                null,
                null,
                structuredContent,
                null,
                null);
        QuestionResponse created = questionBankService.createQuestionInBank(bank, request, actorUserId, false);

        // Lưới an toàn THẬT SỰ (không chỉ dựa vào khảo sát trước khi chạy) — tự ném QuestionLockedException
        // nếu bất kỳ câu nào trong group đã có student_answers, xem Javadoc archiveQuestionsSafely.
        questionBankService.archiveQuestionsSafely(groupQuestions, actorUserId);

        List<Long> oldQuestionIds = groupQuestions.stream().map(Question::getId).toList();
        List<Long> exerciseIds = exerciseQuestionRepository.findByQuestionIdIn(oldQuestionIds).stream()
                .map(eq -> eq.getExercise().getId())
                .distinct()
                .toList();
        int reattached = 0;
        int skippedHasAttempts = 0;
        for (Long exerciseId : exerciseIds) {
            if (exerciseAttemptRepository.existsByExerciseId(exerciseId)) {
                skippedHasAttempts++;
                continue;
            }
            exerciseService.reattachFillInBlankGroupInExercise(exerciseId, groupKey, created.id(), actorUserId);
            reattached++;
        }
        return new GroupMigrationOutcome(reattached, skippedHasAttempts);
    }

    /**
     * Mirror ĐÚNG cách FE dựng lại 1 câu FILL_IN_BLANK thành 1 ô trống WORD_BANK (xem
     * {@code blankParser.ts#buildCkeditorEditHtml}, case FILL_IN_BLANK): ô trống đặt vào vị trí dấu
     * {@code ___} ĐẦU TIÊN nếu có, không có thì thêm vào CUỐI câu. Khác 1 điểm: đây là 1 CÂU trong N
     * câu của 1 WORD_BANK gộp, nên bọc trong {@code <p>} RIÊNG (mỗi câu gốc = 1 dòng) thay vì ghép liền
     * 1 đoạn — giữ đúng ý người dùng "tách thành các dòng", điểm vẫn tính theo từng ô (đã có sẵn ở
     * {@code ExerciseAttemptService#structuredPartialScore}).
     */
    private String buildBlankParagraph(Question q, String blankId) {
        String content = q.getContent() == null ? "" : q.getContent();
        String answer = q.getCorrectAnswerText() == null ? "" : q.getCorrectAnswerText();
        String blankSpan = "<span class=\"q-blank\" data-blank-id=\"" + blankId + "\" data-answer=\""
                + escapeHtml(answer) + "\"></span>";
        String img = (q.getImageUrl() == null || q.getImageUrl().isBlank())
                ? "" : "<img src=\"" + escapeHtml(q.getImageUrl()) + "\">";

        Matcher matcher = UNDERSCORE_BLANK.matcher(content);
        if (matcher.find()) {
            String before = escapeInlineText(content.substring(0, matcher.start()));
            String after = escapeInlineText(content.substring(matcher.end()));
            return "<p>" + before + blankSpan + after + img + "</p>";
        }
        return "<p>" + escapeInlineText(content) + " " + blankSpan + img + "</p>";
    }

    private String escapeHtml(String text) {
        return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
    }

    private String escapeInlineText(String text) {
        return escapeHtml(text).replace("\n", "<br>");
    }
}
