package vn.com.pps.education.lms.service;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import vn.com.pps.education.common.KeyGrammarDictionary;
import vn.com.pps.education.common.WritingV3Grade;
import vn.com.pps.education.academic.domain.Curriculum;
import vn.com.pps.education.academic.domain.CurriculumSubject;
import vn.com.pps.education.lms.domain.Question;
import vn.com.pps.education.lms.domain.QuestionBank;
import vn.com.pps.education.lms.domain.QuestionChoice;
import vn.com.pps.education.lms.domain.QuestionHistory;
import vn.com.pps.education.auth.domain.User;
import vn.com.pps.education.lms.dto.CreateCkeditorChoiceQuestionRequest;
import vn.com.pps.education.lms.dto.CreateCkeditorChunkQuestionRequest;
import vn.com.pps.education.lms.dto.CreateCkeditorWordBankQuestionRequest;
import vn.com.pps.education.lms.dto.CreateCkeditorEssayQuestionRequest;
import vn.com.pps.education.lms.dto.CreateQuestionBankRequest;
import vn.com.pps.education.lms.dto.CreateQuestionRequest;
import vn.com.pps.education.lms.dto.KeyGrammarStructureResponse;
import vn.com.pps.education.lms.dto.QuestionBankResponse;
import vn.com.pps.education.lms.dto.QuestionChoiceRequest;
import vn.com.pps.education.lms.dto.QuestionChoiceResponse;
import vn.com.pps.education.lms.dto.QuestionResponse;
import vn.com.pps.education.lms.dto.QuestionSearchItemResponse;
import vn.com.pps.education.lms.dto.UpdateCkeditorQuestionRequest;
import vn.com.pps.education.lms.dto.UpdateQuestionBankStatusRequest;
import vn.com.pps.education.lms.dto.UpdateQuestionRequest;
import vn.com.pps.education.exception.DuplicateQuestionContentException;
import vn.com.pps.education.exception.QuestionLockedException;
import vn.com.pps.education.exception.ResourceNotFoundException;
import vn.com.pps.education.academic.repository.CurriculumRepository;
import vn.com.pps.education.academic.repository.CurriculumSubjectRepository;
import vn.com.pps.education.lms.repository.ExamRepository;
import vn.com.pps.education.lms.repository.QuestionBankRepository;
import vn.com.pps.education.lms.repository.QuestionChoiceRepository;
import vn.com.pps.education.lms.repository.QuestionHistoryRepository;
import vn.com.pps.education.lms.repository.QuestionRepository;
import vn.com.pps.education.lms.repository.StudentAnswerRepository;
import vn.com.pps.education.auth.repository.UserRepository;

import java.math.BigDecimal;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.jsoup.nodes.Node;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;

/**
 * UC-40: Soạn & giao đề kiểm tra (FR-LMS-10) — phần Ngân hàng câu hỏi.
 * Xem docs/uc/phan-he-07-lms-portal.md. Tách khỏi ExerciseService (soạn
 * đề/giao đề) theo SRP — ngân hàng câu hỏi là tài nguyên dùng chung, có
 * thể tái sử dụng ngoài phạm vi 1 đề cụ thể (xem .claude/rules/solid.md).
 *
 * SDD "Bảo vệ khi sửa": câu hỏi đã có student_answers thì cấm sửa
 * content/đáp án đúng — chỉ còn sửa được các trường không ảnh hưởng bài
 * đã làm (status...). Muốn đổi nội dung phải tạo câu hỏi mới (createQuestion)
 * rồi tự archive câu cũ.
 *
 * Authorization qua @PreAuthorize("hasPermission(null,'lms.question-bank.
 * create/update/view')") ở QuestionBankController (Hybrid PBAC — V28,
 * tách riêng khỏi lms.exercise.* ở V62 vì là resource khác nhau — ngân
 * hàng câu hỏi dùng chung nhiều đề, không thuộc 1 đề cụ thể nào).
 */
@Service
public class QuestionBankService {

    private final QuestionBankRepository questionBankRepository;
    private final ExamRepository examRepository;
    private final QuestionRepository questionRepository;
    private final QuestionChoiceRepository questionChoiceRepository;
    private final QuestionHistoryRepository questionHistoryRepository;
    private final StudentAnswerRepository studentAnswerRepository;
    private final CurriculumRepository curriculumRepository;
    private final CurriculumSubjectRepository curriculumSubjectRepository;
    private final UserRepository userRepository;
    private final KeyGrammarDictionaryLoader keyGrammarDictionaryLoader;
    private final CkeditorWordBankParser ckeditorWordBankParser;
    private final CkeditorChoiceParser ckeditorChoiceParser;
    private final CkeditorChunkParser ckeditorChunkParser;
    private final CkeditorGroupParser ckeditorGroupParser;
    private final CkeditorEssayParser ckeditorEssayParser;
    private static final int MAX_SEARCH_PAGE_SIZE = 100;

    public QuestionBankService(QuestionBankRepository questionBankRepository,
                                ExamRepository examRepository,
                                QuestionRepository questionRepository,
                                QuestionChoiceRepository questionChoiceRepository,
                                QuestionHistoryRepository questionHistoryRepository,
                                StudentAnswerRepository studentAnswerRepository,
                                CurriculumRepository curriculumRepository,
                                CurriculumSubjectRepository curriculumSubjectRepository,
                                UserRepository userRepository,
                                KeyGrammarDictionaryLoader keyGrammarDictionaryLoader,
                                CkeditorWordBankParser ckeditorWordBankParser,
                                CkeditorChoiceParser ckeditorChoiceParser,
                                CkeditorChunkParser ckeditorChunkParser,
                                CkeditorGroupParser ckeditorGroupParser,
                                CkeditorEssayParser ckeditorEssayParser) {
        this.ckeditorGroupParser = ckeditorGroupParser;
        this.ckeditorEssayParser = ckeditorEssayParser;
        this.questionBankRepository = questionBankRepository;
        this.examRepository = examRepository;
        this.questionRepository = questionRepository;
        this.questionChoiceRepository = questionChoiceRepository;
        this.questionHistoryRepository = questionHistoryRepository;
        this.studentAnswerRepository = studentAnswerRepository;
        this.curriculumRepository = curriculumRepository;
        this.curriculumSubjectRepository = curriculumSubjectRepository;
        this.userRepository = userRepository;
        this.keyGrammarDictionaryLoader = keyGrammarDictionaryLoader;
        this.ckeditorWordBankParser = ckeditorWordBankParser;
        this.ckeditorChoiceParser = ckeditorChoiceParser;
        this.ckeditorChunkParser = ckeditorChunkParser;
    }

    @Transactional
    public QuestionBankResponse createBank(CreateQuestionBankRequest request, Long actorUserId) {
        QuestionBank bank = new QuestionBank();
        bank.setCode(request.code());
        bank.setName(request.name());
        if (request.curriculumId() != null) {
            bank.setCurriculum(curriculumOrThrow(request.curriculumId()));
        }
        if (request.subjectId() != null) {
            bank.setSubject(curriculumSubjectOrThrow(request.subjectId()));
        }
        bank.setLevel(request.level());
        bank = questionBankRepository.save(bank);
        return toResponse(bank);
    }

    @Transactional(readOnly = true)
    public List<QuestionBankResponse> listBanksByCurriculum(Long curriculumId) {
        return questionBankRepository.findLegacyByCurriculumId(curriculumId).stream().map(this::toResponse).toList();
    }

    /**
     * Bổ sung — is_active tồn tại sẵn trong SDD nhưng trước đây không
     * endpoint nào set được. Không có UC nào yêu cầu ẩn bank INACTIVE
     * khỏi listBanksByCurriculum/tạo câu hỏi, nên chỉ bổ sung khả năng
     * bật/tắt — không tự thêm ràng buộc chặn khác ngoài phạm vi đã xác
     * nhận.
     */
    @Transactional
    public QuestionBankResponse updateBankStatus(Long id, UpdateQuestionBankStatusRequest request, Long actorUserId) {
        QuestionBank bank = getLegacyBankOrThrow(id);
        bank.setActive(request.isActive());
        bank = questionBankRepository.save(bank);
        return toResponse(bank);
    }

    /**
     * Main Flow bước 1: soạn câu hỏi mới, lưu vào ngân hàng. Bổ sung ngoài
     * SDD gốc, đã xác nhận với người dùng 2026-08-03 — cấm tạo trùng nội
     * dung câu hỏi trong CÙNG 1 ngân hàng (soạn tay lẫn import hàng loạt
     * đều đi qua đây, xem QuestionImportService — dòng import trùng chỉ
     * lỗi đúng dòng đó, không chặn cả file, nhờ cơ chế bắt lỗi từng dòng
     * sẵn có ở đó). CHỈ so với câu ACTIVE (không tính câu đã ARCHIVED) —
     * không thì sẽ chặn nhầm luồng sửa hợp lệ: câu đã có student_answers
     * bị cấm sửa content/đáp án (xem updateQuestion), buộc phải archive
     * câu cũ rồi tạo câu mới thay thế, có thể trùng NGUYÊN VĂN câu hỏi
     * nếu chỉ sửa đáp án sai chứ không đổi câu hỏi.
     */
    @Transactional
    public QuestionResponse createQuestion(CreateQuestionRequest request, Long actorUserId) {
        QuestionBank bank = getLegacyBankOrThrow(request.questionBankId());
        return createQuestionInBank(bank, request, actorUserId, true);
    }

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-14 — soạn "Ô trống"/"Hộp từ vựng"
     * bằng khung CKEditor5 mới. CHỈ tách HTML → {@code content}/{@code structuredContent.blanks[]}
     * rồi giao lại cho {@link #createQuestion} xử lý — toàn bộ validate trùng/quyền/lưu lịch sử
     * dùng NGUYÊN, không viết lại (xem Javadoc {@link CreateCkeditorWordBankQuestionRequest}).
     */
    @Transactional
    public QuestionResponse createCkeditorWordBankQuestion(CreateCkeditorWordBankQuestionRequest request, Long actorUserId) {
        CreateQuestionRequest built = buildCkeditorWordBankRequest(request.questionBankId(), request.html(), request.skill(),
                request.difficulty(), request.audioUrl(), request.imageUrl(), request.referencePassage(), request.explanation(),
                request.defaultPoints(), request.tags(), request.groupKey(), request.displayNumberOverride(), request.tapescript(),
                request.displayNumberLabel());
        return createQuestion(built, actorUserId);
    }

    /**
     * Dùng chung cho cả 2 đường "Ô trống"/"Hộp từ vựng" bằng CKEditor5 — ngân hàng generic
     * ({@link #createCkeditorWordBankQuestion}, chặn trùng) và theo Đề
     * ({@link ExamQuestionService#createCkeditorWordBankQuestion}, cho phép trùng) — chỉ tách
     * HTML → {@code CreateQuestionRequest}, KHÔNG lưu, caller tự quyết định gọi
     * {@link #createQuestion} hay {@link #createQuestionInBank} trực tiếp.
     */
    CreateQuestionRequest buildCkeditorWordBankRequest(Long bankId, String html, String skill, String difficulty,
                                                        String audioUrl, String imageUrl, String referencePassage,
                                                        String explanation, BigDecimal defaultPoints,
                                                        List<String> tags, String groupKey, Integer displayNumberOverride,
                                                        String tapescript, String displayNumberLabel) {
        CkeditorWordBankParser.ParsedWordBank parsed = ckeditorWordBankParser.parse(html);
        String resolvedAudioUrl = parsed.audioUrl() != null ? parsed.audioUrl() : audioUrl;
        String resolvedSkill = parsed.audioUrl() != null ? "LISTENING" : skill;
        // Fix bug thật 2026-11-30, đã xác nhận với người dùng — mirror audio (xem Javadoc buildCkeditorEssayRequest).
        String resolvedImageUrl = parsed.imageUrl() != null ? parsed.imageUrl() : imageUrl;
        return new CreateQuestionRequest(
                bankId, Question.QuestionType.WORD_BANK.name(), resolvedSkill, difficulty, parsed.sanitizedHtml(),
                resolvedAudioUrl, resolvedImageUrl, referencePassage, explanation, null, defaultPoints, tags, null,
                Map.of("blanks", parsed.blanks()), groupKey, displayNumberOverride, tapescript, displayNumberLabel);
    }

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-15 — soạn câu "Tự luận" (ESSAY, chấm
     * AI) bằng khung CKEditor5 mới. KHÔNG cần widget đáp án — chỉ cần đề bài (xem Javadoc
     * {@link CkeditorEssayParser}, {@link CreateCkeditorEssayQuestionRequest}).
     */
    @Transactional
    public QuestionResponse createCkeditorEssayQuestion(CreateCkeditorEssayQuestionRequest request, Long actorUserId) {
        CreateQuestionRequest built = buildCkeditorEssayRequest(request.questionBankId(), request.html(), request.skill(),
                request.difficulty(), request.audioUrl(), request.imageUrl(), request.referencePassage(), request.explanation(),
                request.defaultPoints(), request.tags(), request.groupKey(), request.displayNumberOverride(), request.tapescript(),
                request.displayNumberLabel());
        return createQuestion(built, actorUserId);
    }

    /** Dùng chung cho cả 2 đường "Tự luận" bằng CKEditor5 — ngân hàng generic và theo Đề — mirror {@link #buildCkeditorWordBankRequest}. */
    CreateQuestionRequest buildCkeditorEssayRequest(Long bankId, String html, String skill, String difficulty,
                                                     String audioUrl, String imageUrl, String referencePassage,
                                                     String explanation, BigDecimal defaultPoints,
                                                     List<String> tags, String groupKey, Integer displayNumberOverride,
                                                     String tapescript, String displayNumberLabel) {
        CkeditorEssayParser.ParsedEssay parsed = ckeditorEssayParser.parse(html);
        String resolvedAudioUrl = parsed.audioUrl() != null ? parsed.audioUrl() : audioUrl;
        String resolvedSkill = parsed.audioUrl() != null ? "LISTENING" : skill;
        // Fix bug thật 2026-11-30, đã xác nhận với người dùng — mirror audio: ảnh minh hoạ bọc
        // `.q-question-image` (nếu GV giữ/xoá lúc sửa CKE) LUÔN thắng param truyền vào (param chỉ còn
        // ý nghĩa khi TẠO MỚI qua API không đi qua CKE, hoặc chưa từng nhúng ảnh vào tài liệu).
        String resolvedImageUrl = parsed.imageUrl() != null ? parsed.imageUrl() : imageUrl;
        return new CreateQuestionRequest(
                bankId, Question.QuestionType.ESSAY.name(), resolvedSkill, difficulty, parsed.sanitizedHtml(),
                resolvedAudioUrl, resolvedImageUrl, referencePassage, explanation, null, defaultPoints, tags, null,
                null, groupKey, displayNumberOverride, tapescript, displayNumberLabel);
    }

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-15 — soạn "Nhóm lựa chọn" bằng khung
     * CKEditor5 mới. CHỈ tách HTML → {@code content}/{@code choices[]} rồi giao lại cho
     * {@link #createQuestion} xử lý (xem Javadoc {@link CreateCkeditorChoiceQuestionRequest}).
     */
    @Transactional
    public QuestionResponse createCkeditorChoiceQuestion(CreateCkeditorChoiceQuestionRequest request, Long actorUserId) {
        CreateQuestionRequest built = buildCkeditorChoiceRequest(request.questionBankId(), request.html(), request.skill(),
                request.difficulty(), request.audioUrl(), request.imageUrl(), request.referencePassage(), request.explanation(),
                request.defaultPoints(), request.tags(), request.groupKey(), request.displayNumberOverride(), request.tapescript(),
                request.displayNumberLabel());
        return createQuestion(built, actorUserId);
    }

    /**
     * Dùng chung cho cả 2 đường "Nhóm lựa chọn" bằng CKEditor5 — ngân hàng generic
     * ({@link #createCkeditorChoiceQuestion}, chặn trùng) và theo Đề
     * ({@link ExamQuestionService#createCkeditorChoiceQuestion}, cho phép trùng) — xem Javadoc
     * {@link #buildCkeditorWordBankRequest} (cùng pattern, chỉ khác parser).
     */
    CreateQuestionRequest buildCkeditorChoiceRequest(Long bankId, String html, String skill, String difficulty,
                                                      String audioUrl, String imageUrl, String referencePassage,
                                                      String explanation, BigDecimal defaultPoints,
                                                      List<String> tags, String groupKey, Integer displayNumberOverride,
                                                      String tapescript, String displayNumberLabel) {
        CkeditorChoiceParser.ParsedChoice parsed = ckeditorChoiceParser.parse(html);
        Question.QuestionType questionType = parsed.trueFalse()
                ? Question.QuestionType.TRUE_FALSE
                : parsed.multipleAnswer() ? Question.QuestionType.MULTIPLE_ANSWER : Question.QuestionType.MULTIPLE_CHOICE;
        List<QuestionChoiceRequest> choices = new ArrayList<>();
        int displayOrder = 1;
        for (CkeditorChoiceParser.ParsedChoiceOption option : parsed.options()) {
            String choiceLabel = String.valueOf((char) ('A' + displayOrder - 1));
            choices.add(new QuestionChoiceRequest(choiceLabel, option.content(), option.imageUrl(), option.isCorrect(), displayOrder));
            displayOrder++;
        }
        String resolvedAudioUrl = parsed.audioUrl() != null ? parsed.audioUrl() : audioUrl;
        String resolvedSkill = parsed.audioUrl() != null ? "LISTENING" : skill;
        // Fix bug thật 2026-11-30, đã xác nhận với người dùng — mirror audio (xem Javadoc buildCkeditorEssayRequest).
        String resolvedImageUrl = parsed.imageUrl() != null ? parsed.imageUrl() : imageUrl;
        return new CreateQuestionRequest(
                bankId, questionType.name(), resolvedSkill, difficulty, parsed.stemHtml(),
                resolvedAudioUrl, resolvedImageUrl, referencePassage, explanation, null, defaultPoints, tags, choices,
                null, groupKey, displayNumberOverride, tapescript, displayNumberLabel);
    }

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-15 — soạn "Khối sắp xếp" bằng khung
     * CKEditor5 mới. CHỈ tách HTML → {@code content}/{@code structuredContent.chunks[]}/
     * {@code chunkOrder[]} rồi giao lại cho {@link #createQuestion} xử lý (xem Javadoc
     * {@link CreateCkeditorChunkQuestionRequest}).
     */
    @Transactional
    public QuestionResponse createCkeditorChunkQuestion(CreateCkeditorChunkQuestionRequest request, Long actorUserId) {
        CreateQuestionRequest built = buildCkeditorChunkRequest(request.questionBankId(), request.html(), request.skill(),
                request.difficulty(), request.audioUrl(), request.imageUrl(), request.referencePassage(), request.explanation(),
                request.defaultPoints(), request.tags(), request.groupKey(), request.displayNumberOverride(), request.tapescript(),
                request.displayNumberLabel());
        return createQuestion(built, actorUserId);
    }

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-14 — "Bảng lưới"/"Lựa chọn trong câu"
     * soạn bằng CKEditor5: tách HTML → N {@code CreateQuestionRequest} MULTIPLE_CHOICE cùng groupKey +
     * referencePassage (đúng hình dạng GridQuestionBuilder/ClozeQuestionBuilder đang tạo). KHÔNG lưu
     * — {@link ExamQuestionService#createCkeditorGroupQuestions} lưu từng câu trong cùng 1 giao dịch.
     */
    List<CreateQuestionRequest> buildCkeditorGroupRequests(Long bankId, String html, String difficulty,
                                                           String explanation, BigDecimal defaultPoints) {
        CkeditorGroupParser.ParsedGroup parsed = ckeditorGroupParser.parse(html);
        String groupKey = parsed.kind() + "-" + System.currentTimeMillis();
        String passage = parsed.passageHtml().isBlank() ? null : parsed.passageHtml();
        String skill = parsed.audioUrl() != null ? "LISTENING" : "READING";
        List<CreateQuestionRequest> requests = new ArrayList<>();
        for (CkeditorGroupParser.ParsedSubQuestion sub : parsed.questions()) {
            List<QuestionChoiceRequest> choices = new ArrayList<>();
            int displayOrder = 1;
            for (CkeditorGroupParser.ParsedOption option : sub.options()) {
                String choiceLabel = String.valueOf((char) ('A' + displayOrder - 1));
                choices.add(new QuestionChoiceRequest(choiceLabel, option.content(), null, option.isCorrect(), displayOrder));
                displayOrder++;
            }
            requests.add(new CreateQuestionRequest(
                    bankId, Question.QuestionType.MULTIPLE_CHOICE.name(), skill, difficulty, sub.content(),
                    parsed.audioUrl(), null, passage, explanation, null, defaultPoints, null, choices,
                    null, groupKey, null, null));
        }
        return requests;
    }

    private static final String DEFAULT_CHUNK_INSTRUCTION ="Sắp xếp các khối từ dưới đây thành câu hoàn chỉnh:";

    /**
     * Dùng chung cho cả 2 đường "Khối sắp xếp" bằng CKEditor5 — ngân hàng generic
     * ({@link #createCkeditorChunkQuestion}, chặn trùng) và theo Đề
     * ({@link ExamQuestionService#createCkeditorChunkQuestion}, cho phép trùng) — xem Javadoc
     * {@link #buildCkeditorWordBankRequest} (cùng pattern, chỉ khác parser). {@code content}
     * (@NotBlank ở CreateQuestionRequest) rơi về hướng dẫn mặc định khi GV không gõ thêm chữ nào
     * ngoài chính nhóm khối (trường hợp phổ biến nhất — câu gồm TOÀN BỘ là các khối, không có chữ
     * dẫn riêng, xem Javadoc CkeditorChunkParser).
     */
    CreateQuestionRequest buildCkeditorChunkRequest(Long bankId, String html, String skill, String difficulty,
                                                     String audioUrl, String imageUrl, String referencePassage,
                                                     String explanation, BigDecimal defaultPoints,
                                                     List<String> tags, String groupKey, Integer displayNumberOverride,
                                                     String tapescript, String displayNumberLabel) {
        CkeditorChunkParser.ParsedChunk parsed = ckeditorChunkParser.parse(html);
        String resolvedAudioUrl = parsed.audioUrl() != null ? parsed.audioUrl() : audioUrl;
        String resolvedSkill = parsed.audioUrl() != null ? "LISTENING" : skill;
        // Fix bug thật 2026-11-30, đã xác nhận với người dùng — mirror audio (xem Javadoc buildCkeditorEssayRequest).
        String resolvedImageUrl = parsed.imageUrl() != null ? parsed.imageUrl() : imageUrl;
        String content = parsed.stemHtml().isBlank() ? DEFAULT_CHUNK_INSTRUCTION : parsed.stemHtml();
        return new CreateQuestionRequest(
                bankId, Question.QuestionType.SENTENCE_BUILDING.name(), resolvedSkill, difficulty, content,
                resolvedAudioUrl, resolvedImageUrl, referencePassage, explanation, null, defaultPoints, tags, null,
                Map.of("chunks", parsed.correctOrder(), "chunkOrder", parsed.displayOrder()), groupKey, displayNumberOverride, tapescript,
                displayNumberLabel);
    }

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-15 — sửa câu hỏi tạo bằng CKEditor5:
     * parse lại HTML bằng ĐÚNG builder lúc tạo (theo questionType đã lưu), rồi chuyển thành
     * {@link UpdateQuestionRequest} để đi qua {@link #updateResolvedQuestion} sẵn có (giữ nguyên quy
     * tắc khoá sửa khi đã có bài làm). KHÔNG cho đổi loại câu khi sửa (UpdateQuestionRequest không có
     * questionType) — VD câu 1 đáp án đúng bị đánh dấu thêm đáp án thứ 2 sẽ thành MULTIPLE_ANSWER →
     * chặn, bắt tạo câu mới. Audio lấy THEO HTML (xoá widget Audio = xoá audio của câu).
     */
    UpdateQuestionRequest buildCkeditorUpdateRequest(Question question, UpdateCkeditorQuestionRequest request) {
        Question.QuestionType type = question.getQuestionType();
        Long bankId = question.getQuestionBank().getId();
        String html = request.html();
        // Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-17 — FILL_IN_BLANK (điền 1 ô, chấm
        // theo correctAnswerText) về bản chất chỉ là WORD_BANK còn đúng 1 ô trống, khác mỗi UI hiển
        // thị. Đây là NGOẠI LỆ DUY NHẤT được phép đổi loại khi sửa qua CKE (xem check "đổi loại" ngay
        // dưới) — học sinh ĐÃ làm thì vẫn bị chặn như mọi lần sửa khác (changesContent trong
        // updateResolvedQuestion), không có rủi ro riêng gì thêm ngoài rủi ro đổi loại đã xác nhận.
        boolean isFillInBlankToWordBank = type == Question.QuestionType.FILL_IN_BLANK;
        CreateQuestionRequest built = switch (type) {
            case WORD_BANK, FILL_IN_BLANK -> buildCkeditorWordBankRequest(bankId, html, null, null, null, null, null, null, null, null, null, null, null, null);
            case ESSAY -> buildCkeditorEssayRequest(bankId, html, null, null, null, null, null, null, null, null, null, null, null, null);
            case MULTIPLE_CHOICE, MULTIPLE_ANSWER, TRUE_FALSE ->
                    buildCkeditorChoiceRequest(bankId, html, null, null, null, null, null, null, null, null, null, null, null, null);
            case SENTENCE_BUILDING -> buildCkeditorChunkRequest(bankId, html, null, null, null, null, null, null, null, null, null, null, null, null);
            default -> throw new IllegalArgumentException("Loại câu hỏi " + type + " không sửa được bằng khung CKEditor5.");
        };
        if (!type.name().equals(built.questionType()) && !isFillInBlankToWordBank) {
            throw new IllegalArgumentException("Nội dung sau khi sửa làm câu hỏi đổi loại (" + type + " → " + built.questionType()
                    + ", VD đổi số đáp án đúng từ 1 sang nhiều) — không đổi loại được khi sửa, hãy tạo câu hỏi mới.");
        }
        Map<String, Object> structuredContent = mergeLegacyStructuredContent(built.structuredContent(), question.getStructuredContent(), type);
        // Chuyển sang WORD_BANK thì correctAnswerText (field của FILL_IN_BLANK) không còn ý nghĩa gì
        // nữa (đáp án giờ nằm trong structuredContent.blanks[]) — xoá để tránh dữ liệu chết gây nhầm.
        String correctAnswerText = isFillInBlankToWordBank ? null : question.getCorrectAnswerText();
        // UpdateQuestionRequest KHÔNG có field questionType (cố ý — mọi chỗ khác đều cấm đổi loại khi
        // sửa) — ngoại lệ DUY NHẤT này phải tự set thẳng lên entity, updateResolvedQuestion#save() gọi
        // ngay sau sẽ lưu luôn cùng giao dịch.
        if (isFillInBlankToWordBank) {
            question.setQuestionType(Question.QuestionType.WORD_BANK);
        }
        // Fix bug thật 2026-11-30 (đã xác nhận với người dùng qua ảnh chụp — "Sửa cả khung"/Sửa CKE mất
        // ảnh minh hoạ câu hỏi) — TRƯỚC ĐÂY luôn giữ `question.getImageUrl()` (ảnh cũ) bất kể GV sửa gì
        // trong CKE, vì content lúc đó chưa từng nhúng lại ảnh nên không có đường đổi/xoá ảnh qua CKE.
        // Giờ `buildCkeditorEditHtml` (FE) đã nhúng ảnh vào tài liệu sửa (`<img class="q-question-image">`,
        // mirror audio) và mọi builder ở trên đã bóc lại đúng field này (`built.imageUrl()`) — dùng
        // THẲNG giá trị đó để GV đổi/xoá ảnh qua CKE có tác dụng thật (xoá thẻ ảnh = ảnh về null, giữ
        // nguyên thẻ = ảnh không đổi, y hệt cách audio đã hoạt động từ trước).
        return new UpdateQuestionRequest(
                built.content(), built.audioUrl(), built.imageUrl(), question.getReferencePassage(),
                request.explanation(), correctAnswerText, structuredContent, request.defaultPoints(),
                question.getTags(), built.choices(), null, question.getKeyGrammar(), null);
    }

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-17 — khi SỬA câu hỏi CŨ (tạo trước khi
     * có CKE) bằng CKE lần đầu, các builder CKE (buildCkeditorChoiceRequest/ChunkRequest/EssayRequest)
     * GHI ĐÈ structuredContent thành null/giá trị mới hoàn toàn — nếu dùng thẳng sẽ XOÁ MẤT 2 field
     * cũ không có đường nhập lại qua CKE: {@code instruction} ("Hướng dẫn" hiện phía trên câu, mọi
     * loại) và {@code format="form"} (riêng WORD_BANK — đổi hẳn CÁCH CHẤM ĐIỂM sang FormAnswerMatcher,
     * xem ExerciseAttemptService#isFormAnswerQuestion — mất field này sẽ ÂM THẦM đổi cách chấm, không
     * chỉ đổi hiển thị). Giữ nguyên 2 field này từ dữ liệu cũ nếu `built` chưa tự có; KHÔNG copy
     * `blanks`/`wordBankOptions`/`chunks`/`inputMode` vì các field đó đã được thay mới hoàn toàn bằng
     * đúng nội dung GV vừa sửa trong CKE.
     */
    private Map<String, Object> mergeLegacyStructuredContent(Map<String, Object> built, Map<String, Object> old, Question.QuestionType type) {
        if (old == null || old.isEmpty()) {
            return built;
        }
        Map<String, Object> merged = built == null ? new LinkedHashMap<>() : new LinkedHashMap<>(built);
        if (!merged.containsKey("instruction") && old.get("instruction") != null) {
            merged.put("instruction", old.get("instruction"));
        }
        if (type == Question.QuestionType.WORD_BANK && "form".equals(old.get("format"))) {
            merged.put("format", "form");
        }
        return merged.isEmpty() ? null : merged;
    }

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-16 — 1 bài nhiều phần (VD "Ex. 3":
     * A khoanh đáp án, B viết từ) soạn trong CÙNG 1 khung CKEditor5, các phần ngăn bằng đường kẻ
     * ngang (thẻ hr cấp ngoài cùng). Mỗi phần đi qua ĐÚNG builder như khi tạo riêng (1 phần = 1 loại),
     * rồi gán CHUNG 1 groupKey — Portal học sinh đã gom các câu cùng groupKey liền nhau vào 1 khung
     * (TakeExerciseModal#groupQuestionsByGroupKey), kể cả trộn nhiều loại câu. KHÔNG lưu.
     */
    List<CreateQuestionRequest> buildCkeditorMultipartRequests(Long bankId, String html, String difficulty,
                                                               String explanation, BigDecimal defaultPoints) {
        return buildCkeditorMultipartRequests(bankId, html, difficulty, explanation, defaultPoints, null);
    }

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-17 — "Sửa cả khung": {@code reuseGroupKey}
     * khác null khi SỬA 1 nhóm multipart đã có (dùng lại ĐÚNG groupKey cũ thay vì sinh groupKey mới —
     * giữ nguyên liên kết với các chỗ khác đã biết tới nhóm này), và cho phép CHỈ 1 phần (M có thể = 1
     * nếu GV xoá bớt gần hết câu trong lúc sửa cả khung) — ràng buộc "tối thiểu 2 phần" chỉ áp dụng khi
     * TẠO MỚI (reuseGroupKey == null), không áp dụng khi sửa.
     */
    List<CreateQuestionRequest> buildCkeditorMultipartRequests(Long bankId, String html, String difficulty,
                                                               String explanation, BigDecimal defaultPoints,
                                                               String reuseGroupKey) {
        List<String> parts = splitCkeditorParts(html);
        if (reuseGroupKey == null && parts.size() < 2) {
            throw new IllegalArgumentException("Cần ít nhất 2 phần ngăn bằng đường kẻ ngang (nút \"—\" trên thanh công cụ).");
        }
        if (parts.isEmpty()) {
            throw new IllegalArgumentException("Nội dung trống — cần ít nhất 1 phần có nội dung.");
        }
        String groupKey = reuseGroupKey != null ? reuseGroupKey : "multipart-" + System.currentTimeMillis();
        List<CreateQuestionRequest> result = new ArrayList<>();
        for (int i = 0; i < parts.size(); i++) {
            String part = parts.get(i);
            int partNo = i + 1;
            Document doc = Jsoup.parseBodyFragment(part);
            boolean hasGroup = !doc.select(".q-grid, .q-inline-choice").isEmpty();
            boolean hasChoice = !doc.select(".q-choice-group").isEmpty();
            boolean hasChunk = !doc.select(".q-chunk").isEmpty();
            boolean hasBlank = !doc.select(".q-blank").isEmpty();
            long kinds = java.util.stream.Stream.of(hasGroup, hasChoice, hasChunk, hasBlank).filter(b -> b).count();
            if (kinds == 0) {
                throw new IllegalArgumentException("Phần " + partNo + " chưa có Ô trống/Nhóm lựa chọn/Khối sắp xếp/Bảng lưới/Lựa chọn trong câu nào.");
            }
            if (kinds > 1) {
                throw new IllegalArgumentException("Phần " + partNo + " trộn nhiều loại — mỗi phần chỉ 1 loại, chèn thêm đường kẻ ngang để tách.");
            }
            try {
                if (hasGroup) {
                    buildCkeditorGroupRequests(bankId, part, difficulty, explanation, defaultPoints)
                            .forEach(r -> result.add(withGroupKey(r, groupKey)));
                } else if (hasChoice) {
                    for (String subPart : splitPartByGroupBoundary(part, ".q-choice-group")) {
                        result.add(buildCkeditorChoiceRequest(bankId, subPart, null, difficulty, null, null, null, explanation,
                                defaultPoints, null, groupKey, null, null, null));
                    }
                } else if (hasChunk) {
                    for (String subPart : splitPartByGroupBoundary(part, ".q-chunk")) {
                        result.add(buildCkeditorChunkRequest(bankId, subPart, null, difficulty, null, null, null, explanation,
                                defaultPoints, null, groupKey, null, null, null));
                    }
                } else {
                    result.add(buildCkeditorWordBankRequest(bankId, part, null, difficulty, null, null, null, explanation,
                            defaultPoints, null, groupKey, null, null, null));
                }
            } catch (IllegalArgumentException ex) {
                throw new IllegalArgumentException("Phần " + partNo + ": " + ex.getMessage(), ex);
            }
        }
        return result;
    }

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-17 — "Sửa cả khung" (bài nhiều phần):
     * trước khi tạo lại N câu mới từ HTML vừa sửa, LƯU TRỮ (archive) các câu cũ trong nhóm — mirror
     * ĐÚNG cách "Ẩn câu hỏi" ở QuestionBankPage.tsx đang làm (gọi lại {@link #updateResolvedQuestion}
     * với MỌI field giữ NGUYÊN giá trị cũ, chỉ đổi status, để KHÔNG rơi vào nhánh `changesContent`
     * của khoá bảo vệ — xem Javadoc ở đó). Tách thành 2 lượt: kiểm tra AN TOÀN (không câu nào có
     * student_answers) cho CẢ NHÓM trước, rồi mới thật sự archive từng câu — tránh archive dở dang
     * N-1/N câu rồi mới phát hiện câu cuối đã có người làm.
     */
    void archiveQuestionsSafely(List<Question> questions, Long actorUserId) {
        for (Question q : questions) {
            if (studentAnswerRepository.existsByQuestionId(q.getId())) {
                throw new QuestionLockedException("error.questionLocked.default", new Object[]{},
                        "Nhóm câu này đã có học sinh làm câu #" + q.getId() + " — không sửa cả khung được nữa. "
                                + "Hãy tạo nhóm câu mới rồi lưu trữ (archive) nhóm cũ.");
            }
        }
        for (Question q : questions) {
            UpdateQuestionRequest archiveRequest = new UpdateQuestionRequest(
                    q.getContent(), q.getAudioUrl(), q.getImageUrl(), q.getReferencePassage(), q.getExplanation(),
                    q.getCorrectAnswerText(), q.getStructuredContent(), q.getDefaultPoints(), q.getTags(),
                    null, "ARCHIVED", q.getKeyGrammar(), null);
            updateResolvedQuestion(q, archiveRequest, actorUserId);
        }
    }

    /** Tách HTML theo thẻ hr cấp ngoài cùng, bỏ các phần rỗng (VD đường kẻ ở đầu/cuối). */
    private List<String> splitCkeditorParts(String html) {
        List<String> parts = new ArrayList<>();
        StringBuilder current = new StringBuilder();
        for (Node node : Jsoup.parseBodyFragment(html == null ? "" : html).body().childNodes()) {
            if (node instanceof Element el && el.tagName().equals("hr")) {
                addPartIfNotBlank(parts, current.toString());
                current.setLength(0);
            } else {
                current.append(node.outerHtml());
            }
        }
        addPartIfNotBlank(parts, current.toString());
        return parts;
    }

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-18 — 1 phần (giữa 2 đường kẻ ngang)
     * giờ được phép chứa NHIỀU `.q-choice-group`/`.q-chunk` (GV phản hồi: đường kẻ ngang chỉ nên ngăn
     * giữa các NHÓM LOẠI câu, VD 10 câu trắc nghiệm liên tiếp rồi mới đổi sang loại khác — không cần
     * kẻ ngang giữa TỪNG câu cùng loại). Tách thành N "tiểu phần", mỗi tiểu phần = đúng 1 nhóm + đoạn
     * dẫn (stem) đứng NGAY TRƯỚC nó (duyệt node cấp ngoài cùng theo đúng thứ tự tài liệu — mirror cách
     * {@link #splitCkeditorParts} duyệt theo thẻ hr). KHÔNG đổi gì ở CkeditorChoiceParser/
     * CkeditorChunkParser — 2 parser vẫn giữ nguyên ràng buộc "đúng 1 nhóm/lần gọi", vì mỗi tiểu phần
     * trả về CHỈ chứa 1 nhóm (kể cả khi phần gốc chỉ có 1 nhóm — tiểu phần duy nhất = nguyên phần gốc,
     * không mất/đổi nội dung gì, không có rủi ro hồi quy cho case phổ biến nhất).
     */
    private List<String> splitPartByGroupBoundary(String partHtml, String groupSelector) {
        List<String> subParts = new ArrayList<>();
        StringBuilder pendingStem = new StringBuilder();
        for (Node node : Jsoup.parseBodyFragment(partHtml).body().childNodes()) {
            boolean isBoundary = node instanceof Element el
                    && (el.is(groupSelector) || !el.select(groupSelector).isEmpty());
            pendingStem.append(node.outerHtml());
            if (isBoundary) {
                subParts.add(pendingStem.toString());
                pendingStem.setLength(0);
            }
        }
        if (!Jsoup.parseBodyFragment(pendingStem.toString()).body().text().isBlank()) {
            throw new IllegalArgumentException("Đoạn cuối chưa có Nhóm lựa chọn/Khối sắp xếp đi kèm — "
                    + "mỗi câu cần 1 đoạn dẫn (có thể để trống) + ĐÚNG 1 nhóm ngay sau đó.");
        }
        if (subParts.isEmpty()) {
            throw new IllegalArgumentException("Không tách được câu nào trong phần này.");
        }
        return subParts;
    }

    private void addPartIfNotBlank(List<String> parts, String partHtml) {
        Document doc = Jsoup.parseBodyFragment(partHtml);
        if (!doc.body().text().isBlank() || !doc.select("img, audio, .q-blank, .q-choice-group, .q-chunk, .q-grid, .q-inline-choice").isEmpty()) {
            parts.add(partHtml);
        }
    }

    /**
     * Gói hẹp (package-private, không còn `private`) từ 2026-11-27, đã xác nhận với người dùng — dùng
     * thêm ở {@link ExamQuestionService#updateCkeditorMultipartQuestions} để gán {@code groupKey=null}
     * khi "Sửa cả khung" rút gọn 1 nhóm xuống còn ĐÚNG 1 câu (xem Javadoc ở đó) — tái dùng nguyên hàm
     * build record này, không viết lại.
     */
    CreateQuestionRequest withGroupKey(CreateQuestionRequest r, String groupKey) {
        return new CreateQuestionRequest(r.questionBankId(), r.questionType(), r.skill(), r.difficulty(), r.content(),
                r.audioUrl(), r.imageUrl(), r.referencePassage(), r.explanation(), r.correctAnswerText(), r.defaultPoints(),
                r.tags(), r.choices(), r.structuredContent(), groupKey, r.displayNumberOverride(), r.tapescript(),
                r.displayNumberLabel());
    }

    /** Sửa câu hỏi CKEditor5 ở ngân hàng generic — mirror {@link #updateQuestion}. */
    @Transactional
    public QuestionResponse updateCkeditorQuestion(Long id, UpdateCkeditorQuestionRequest request, Long actorUserId) {
        Question question = questionOrThrow(id);
        requireLegacyBank(question.getQuestionBank().getId());
        return updateResolvedQuestion(question, buildCkeditorUpdateRequest(question, request), actorUserId);
    }

    /**
     * Bổ sung 2026-08-28 (đã xác nhận với người dùng) — cho QuestionImportService dùng để pre-check
     * trùng nội dung TRƯỚC KHI tạo bất kỳ câu nào của 1 nhóm "DIEN_TU_NHOM" (nhiều Question/1 dòng
     * Excel) — tránh tạo dở dang N-1/N câu rồi mới phát hiện câu cuối trùng (không dùng transaction
     * REQUIRES_NEW để tự rollback theo dòng vì đã thử và bỏ ở ParentBatchImportService: REQUIRES_NEW
     * suspend transaction ngoài, không thấy được dữ liệu vừa ghi trong cùng transaction/test bọc
     * @Transactional — validate TRƯỚC khi ghi là cách đúng, xem Javadoc ParentBatchImportService).
     * Cùng điều kiện với check trong createQuestionInBank ở trên — KHÔNG viết lại logic riêng.
     */
    @Transactional(readOnly = true)
    boolean existsActiveDuplicate(Long bankId, String content) {
        return questionRepository.existsByQuestionBankIdAndContentAndStatus(bankId, content, Question.Status.ACTIVE);
    }

    /**
     * Primitive dùng chung cho generic bank và ExamQuestionService. Generic
     * bank chặn duplicate; bank nội bộ của Exam cho phép duplicate theo
     * quyết định 2026-08-04.
     */
    @Transactional
    QuestionResponse createQuestionInBank(QuestionBank bank, CreateQuestionRequest request,
                                          Long actorUserId, boolean rejectActiveDuplicate) {
        User actor = getUserOrThrow(actorUserId);
        if (rejectActiveDuplicate && questionRepository.existsByQuestionBankIdAndContentAndStatus(
                bank.getId(), request.content(), Question.Status.ACTIVE)) {
            throw new DuplicateQuestionContentException("error.duplicateQuestionContent.default",
                    new Object[]{bank.getName()},
                    "Câu hỏi này đã tồn tại trong ngân hàng câu hỏi \"" + bank.getName() + "\" (trùng nội dung) — không thể tạo trùng.");
        }
        Question.QuestionType questionType = Question.QuestionType.valueOf(request.questionType());
        requireStructuredContentIfNeeded(questionType, request.structuredContent());

        Question question = new Question();
        question.setQuestionBank(bank);
        question.setQuestionType(questionType);
        if (request.skill() != null) {
            question.setSkill(Question.Skill.valueOf(request.skill()));
        }
        if (request.difficulty() != null) {
            question.setDifficulty(Question.Difficulty.valueOf(request.difficulty()));
        }
        question.setContent(request.content());
        question.setAudioUrl(request.audioUrl());
        question.setImageUrl(request.imageUrl());
        question.setReferencePassage(request.referencePassage());
        question.setTapescript(request.tapescript() == null || request.tapescript().isBlank() ? null : request.tapescript().trim());
        question.setExplanation(request.explanation());
        question.setCorrectAnswerText(request.correctAnswerText());
        question.setStructuredContent(request.structuredContent());
        question.setGroupKey(request.groupKey());
        if (request.defaultPoints() != null) {
            question.setDefaultPoints(request.defaultPoints());
        }
        question.setTags(request.tags());
        question.setDisplayNumberOverride(request.displayNumberOverride());
        question.setDisplayNumberLabel(request.displayNumberLabel());
        question.setCreatedBy(actor);
        question = questionRepository.save(question);
        List<QuestionChoice> savedChoices = saveChoices(question, request.choices());

        writeHistory(question, actor, QuestionHistory.Action.CREATED);
        return toResponse(question, savedChoices);
    }

    /**
     * Sửa câu hỏi — chặn nếu đã có student_answers VÀ request đổi
     * content/choices (SDD "Bảo vệ khi sửa"); các trường khác (status...)
     * luôn sửa được.
     */
    @Transactional
    public QuestionResponse updateQuestion(Long id, UpdateQuestionRequest request, Long actorUserId) {
        Question question = questionRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("error.questionBank.questionNotFound",
                        new Object[]{id}, "Không tìm thấy câu hỏi id=" + id));
        requireLegacyBank(question.getQuestionBank().getId());
        return updateResolvedQuestion(question, request, actorUserId);
    }

    /** Primitive dùng chung sau khi caller đã verify ownership của câu hỏi. */
    @Transactional
    QuestionResponse updateResolvedQuestion(Question question, UpdateQuestionRequest request, Long actorUserId) {
        User actor = getUserOrThrow(actorUserId);
        Long id = question.getId();

        boolean changesContent = !Objects.equals(question.getContent(), request.content()) || request.choices() != null
                || !Objects.equals(question.getCorrectAnswerText(), request.correctAnswerText())
                || !Objects.equals(question.getStructuredContent(), request.structuredContent());
        if (changesContent && studentAnswerRepository.existsByQuestionId(id)) {
            throw new QuestionLockedException("error.questionLocked.default", new Object[]{},
                    "Câu hỏi này đã có học sinh trả lời — không sửa được nội dung/đáp án. Hãy tạo câu hỏi mới rồi lưu trữ (archive) câu này.");
        }
        requireStructuredContentIfNeeded(question.getQuestionType(), request.structuredContent());

        question.setContent(request.content());
        question.setAudioUrl(request.audioUrl());
        question.setImageUrl(request.imageUrl());
        question.setReferencePassage(request.referencePassage());
        if (request.tapescript() != null) {
            question.setTapescript(request.tapescript().isBlank() ? null : request.tapescript().trim());
        }
        question.setExplanation(request.explanation());
        question.setCorrectAnswerText(request.correctAnswerText());
        question.setStructuredContent(request.structuredContent());
        if (request.defaultPoints() != null) {
            question.setDefaultPoints(request.defaultPoints());
        }
        question.setTags(request.tags());
        if (request.status() != null) {
            question.setStatus(Question.Status.valueOf(request.status()));
        }
        question.setKeyGrammar(resolveKeyGrammar(question, request.keyGrammarIds()));
        question = questionRepository.save(question);
        List<QuestionChoice> savedChoices = null;
        if (request.choices() != null) {
            questionChoiceRepository.deleteAll(questionChoiceRepository.findByQuestionIdOrderByDisplayOrder(id));
            savedChoices = saveChoices(question, request.choices());
        }

        writeHistory(question, actor, QuestionHistory.Action.UPDATED);
        return savedChoices != null ? toResponse(question, savedChoices) : toResponse(question);
    }

    /**
     * Key Grammar (filter 2, bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-22, V193) — validate
     * 1-3 mã, khớp từ điển đúng Khối/track của {@code questionBank.curriculum}, và chỉ chấp nhận khi
     * {@code questionType=ESSAY}. Câu hỏi không phải ESSAY luôn bị ép về {@code null} (kể cả khi request
     * gửi kèm ids) — Key Grammar không có ý nghĩa ngoài câu tự luận.
     */
    private List<String> resolveKeyGrammar(Question question, List<String> requestedIds) {
        if (question.getQuestionType() != Question.QuestionType.ESSAY) {
            return null;
        }
        if (requestedIds == null || requestedIds.isEmpty()) {
            return null;
        }
        if (requestedIds.size() > 3) {
            throw new IllegalArgumentException("Key Grammar chỉ được chọn tối đa 3 mã cấu trúc.");
        }
        KeyGrammarDictionary dictionary = loadKeyGrammarDictionary(question);
        if (dictionary == null) {
            throw new IllegalArgumentException(
                    "Khối/chương trình của câu hỏi này chưa có từ điển Key Grammar (chỉ Khối 6-8 có filter 2).");
        }
        for (String reqId : requestedIds) {
            if (dictionary.find(reqId).isEmpty()) {
                throw new IllegalArgumentException("Mã Key Grammar không hợp lệ: " + reqId);
            }
        }
        return requestedIds;
    }

    /**
     * Key Grammar (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-22) — danh sách mã cấu trúc
     * khả dụng để hiện dropdown chọn tay ở modal "Sửa câu hỏi" (FE) — rỗng nếu câu hỏi không phải ESSAY
     * hoặc Khối/chương trình chưa có từ điển (VD Khối 9).
     */
    @Transactional(readOnly = true)
    public List<KeyGrammarStructureResponse> listKeyGrammarOptions(Long questionId, Long actorUserId) {
        return listKeyGrammarOptionsForResolvedQuestion(questionOrThrow(questionId));
    }

    /** Primitive dùng chung — caller (VD ExamQuestionService) đã tự verify ownership của câu hỏi. */
    @Transactional(readOnly = true)
    List<KeyGrammarStructureResponse> listKeyGrammarOptionsForResolvedQuestion(Question question) {
        if (question.getQuestionType() != Question.QuestionType.ESSAY) {
            return List.of();
        }
        KeyGrammarDictionary dictionary = loadKeyGrammarDictionary(question);
        if (dictionary == null) {
            return List.of();
        }
        return dictionary.structures().stream()
                .map(s -> new KeyGrammarStructureResponse(s.id(), s.name(), s.base()))
                .toList();
    }

    private KeyGrammarDictionary loadKeyGrammarDictionary(Question question) {
        Curriculum curriculum = question.getQuestionBank().getCurriculum();
        if (curriculum == null) {
            return null;
        }
        WritingV3Grade grade = WritingV3Grade.forGradeTrack(curriculum.getGradeLevel(), curriculum.getTrack());
        return keyGrammarDictionaryLoader.load(grade);
    }

    private Question questionOrThrow(Long id) {
        return questionRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("error.questionBank.questionNotFound",
                        new Object[]{id}, "Không tìm thấy câu hỏi id=" + id));
    }

    @Transactional(readOnly = true)
    public List<QuestionResponse> listQuestions(Long questionBankId) {
        requireLegacyBank(questionBankId);
        return listQuestionsInBank(questionBankId);
    }

    @Transactional(readOnly = true)
    List<QuestionResponse> listQuestionsInBank(Long questionBankId) {
        return questionRepository.findByQuestionBankIdAndStatus(questionBankId, Question.Status.ACTIVE)
                .stream().map(this::toResponse).toList();
    }

    /**
     * Bổ sung 2026-10-19 (đã xác nhận với người dùng khi review hiệu năng trang "Ngân hàng câu
     * hỏi") — thay cho cách FE cũ tự load TOÀN BỘ câu hỏi của mọi khung chương trình/mọi ngân hàng
     * rồi lọc/phân trang phía client. Lọc + phân trang NGAY ở DB qua
     * QuestionRepository#searchLegacyQuestions, batch-fetch choices theo trang (không N+1 từng câu).
     */
    @Transactional(readOnly = true)
    public Page<QuestionSearchItemResponse> searchQuestions(String search, String questionType, String difficulty,
                                                             String level, int page, int size) {
        int pageSize = Math.min(Math.max(size, 1), MAX_SEARCH_PAGE_SIZE);
        String pattern = search == null || search.isBlank() ? null : "%" + search.trim().toLowerCase(Locale.ROOT) + "%";
        Question.QuestionType type = questionType == null || questionType.isBlank()
                ? null : Question.QuestionType.valueOf(questionType);
        Question.Difficulty diff = difficulty == null || difficulty.isBlank()
                ? null : Question.Difficulty.valueOf(difficulty);
        String levelFilter = level == null || level.isBlank() ? null : level;

        Page<Question> questions = questionRepository.searchLegacyQuestions(Question.Status.ACTIVE, pattern, type,
                diff, levelFilter, PageRequest.of(Math.max(page, 0), pageSize));

        List<Long> ids = questions.getContent().stream().map(Question::getId).toList();
        Map<Long, List<QuestionChoice>> choicesByQuestion = questionChoiceRepository
                .findByQuestionIdInOrderByQuestionIdAscDisplayOrderAsc(ids).stream()
                .collect(Collectors.groupingBy(c -> c.getQuestion().getId(), LinkedHashMap::new, Collectors.toList()));

        List<QuestionSearchItemResponse> content = questions.getContent().stream()
                .map(q -> toSearchItem(q, choicesByQuestion.getOrDefault(q.getId(), List.of())))
                .toList();
        return new PageImpl<>(content, questions.getPageable(), questions.getTotalElements());
    }

    private QuestionSearchItemResponse toSearchItem(Question q, List<QuestionChoice> choices) {
        QuestionBank bank = q.getQuestionBank();
        Curriculum curriculum = bank.getCurriculum();
        return new QuestionSearchItemResponse(
                toResponse(q, choices),
                bank.getId(), bank.getCode(), bank.getName(), bank.getLevel(),
                curriculum == null ? null : curriculum.getId(),
                curriculum == null ? null : curriculum.getCode(),
                curriculum == null ? null : curriculum.getName());
    }

    @Transactional(readOnly = true)
    public QuestionResponse getQuestion(Long id) {
        Question question = questionRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("error.questionBank.questionNotFound",
                        new Object[]{id}, "Không tìm thấy câu hỏi id=" + id));
        requireLegacyBank(question.getQuestionBank().getId());
        return toResponse(question);
    }

    @Transactional(readOnly = true)
    QuestionResponse toResponseForResolvedQuestion(Question question) {
        return toResponse(question);
    }

    // ===================== Helpers =====================

    /**
     * V85 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-04) — WORD_BANK/SENTENCE_BUILDING
     * bắt buộc có structuredContent (key "blanks"/"chunks" tương ứng) để tự chấm được, giống cách
     * FILL_IN_BLANK bắt buộc correctAnswerText.
     */
    private void requireStructuredContentIfNeeded(Question.QuestionType questionType, Map<String, Object> structuredContent) {
        if (questionType != Question.QuestionType.WORD_BANK && questionType != Question.QuestionType.SENTENCE_BUILDING) {
            return;
        }
        String key = questionType == Question.QuestionType.WORD_BANK ? "blanks" : "chunks";
        Object values = structuredContent == null ? null : structuredContent.get(key);
        if (!(values instanceof List<?> list) || list.isEmpty()) {
            throw new IllegalArgumentException(
                    (questionType == Question.QuestionType.WORD_BANK ? "Điền từ - Hộp từ vựng" : "Sắp xếp câu")
                            + " cần có ít nhất 1 phần tử \"" + key + "\" để hệ thống tự chấm.");
        }
    }

    /**
     * saveAll (1 lệnh) thay vì save() từng choice trong loop (bổ sung
     * 2026-10-19, đã xác nhận với người dùng khi review hiệu năng import
     * Excel) — trả lại list đã lưu để caller dùng ngay cho toResponse,
     * tránh phải SELECT lại NGAY SAU KHI vừa INSERT (xem toResponse(Question, List)).
     */
    private List<QuestionChoice> saveChoices(Question question, List<QuestionChoiceRequest> choices) {
        if (choices == null) {
            return List.of();
        }
        List<QuestionChoice> entities = choices.stream().map(c -> {
            QuestionChoice choice = new QuestionChoice();
            choice.setQuestion(question);
            choice.setChoiceLabel(c.choiceLabel());
            choice.setContent(c.content());
            choice.setImageUrl(c.imageUrl());
            choice.setCorrect(c.isCorrect());
            choice.setDisplayOrder(c.displayOrder());
            return choice;
        }).toList();
        return questionChoiceRepository.saveAll(entities);
    }

    private QuestionBank getLegacyBankOrThrow(Long id) {
        QuestionBank bank = questionBankRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("error.questionBank.bankNotFound",
                        new Object[]{id}, "Không tìm thấy ngân hàng câu hỏi id=" + id));
        requireLegacyBank(id);
        return bank;
    }

    private void requireLegacyBank(Long bankId) {
        if (examRepository.existsByQuestionBankId(bankId)) {
            throw new ResourceNotFoundException("error.questionBank.bankNotFound",
                    new Object[]{bankId}, "Không tìm thấy ngân hàng câu hỏi id=" + bankId);
        }
    }

    private User getUserOrThrow(Long id) {
        return userRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("error.questionBank.userNotFound",
                        new Object[]{id}, "Không tìm thấy tài khoản id=" + id));
    }

    private Curriculum curriculumOrThrow(Long id) {
        return curriculumRepository.findByIdAndDeletedAtIsNull(id)
                .orElseThrow(() -> new ResourceNotFoundException("error.questionBank.curriculumNotFound",
                        new Object[]{id}, "Không tìm thấy khung chương trình id=" + id));
    }

    private CurriculumSubject curriculumSubjectOrThrow(Long id) {
        return curriculumSubjectRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("error.questionBank.subjectNotFound",
                        new Object[]{id}, "Không tìm thấy học phần id=" + id));
    }

    private void writeHistory(Question question, User actor, QuestionHistory.Action action) {
        QuestionHistory history = new QuestionHistory();
        history.setQuestion(question);
        history.setChangedBy(actor);
        history.setAction(action);
        Map<String, Object> snapshot = new LinkedHashMap<>();
        snapshot.put("questionType", question.getQuestionType().name());
        snapshot.put("content", question.getContent());
        snapshot.put("status", question.getStatus().name());
        history.setDetails(snapshot);
        questionHistoryRepository.save(history);
    }

    private QuestionBankResponse toResponse(QuestionBank b) {
        return new QuestionBankResponse(
                b.getId(), b.getCode(), b.getName(),
                b.getCurriculum() == null ? null : b.getCurriculum().getId(),
                b.getSubject() == null ? null : b.getSubject().getId(),
                b.getLevel(), b.isActive());
    }

    private QuestionResponse toResponse(Question q) {
        return toResponse(q, questionChoiceRepository.findByQuestionIdOrderByDisplayOrder(q.getId()));
    }

    private QuestionResponse toResponse(Question q, List<QuestionChoice> preloadedChoices) {
        List<QuestionChoiceResponse> choices = preloadedChoices.stream().map(this::toResponse).toList();
        return new QuestionResponse(
                q.getId(), q.getQuestionBank().getId(), q.getQuestionType().name(),
                q.getSkill() == null ? null : q.getSkill().name(),
                q.getDifficulty() == null ? null : q.getDifficulty().name(),
                q.getContent(), q.getAudioUrl(), q.getImageUrl(), q.getReferencePassage(), q.getExplanation(),
                q.getCorrectAnswerText(),
                q.getDefaultPoints(), q.getTags(), q.getStatus().name(), q.getCreatedBy().getId(), choices,
                q.getStructuredContent(), q.getGroupKey(), q.getKeyGrammar(), q.getDisplayNumberOverride(), q.getTapescript(),
                q.getDisplayNumberLabel());
    }

    private QuestionChoiceResponse toResponse(QuestionChoice c) {
        return new QuestionChoiceResponse(c.getId(), c.getChoiceLabel(), c.getContent(), c.getImageUrl(), c.isCorrect(), c.getDisplayOrder());
    }
}
