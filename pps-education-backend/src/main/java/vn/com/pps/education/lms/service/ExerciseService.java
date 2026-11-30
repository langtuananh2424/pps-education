package vn.com.pps.education.lms.service;

import vn.com.pps.education.notification.service.NotificationService;
import vn.com.pps.education.permission.service.PermissionEvaluationService;

import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import vn.com.pps.education.academic.domain.ClassEnrollment;
import vn.com.pps.education.academic.domain.ClassSession;
import vn.com.pps.education.academic.domain.CurriculumSubject;
import vn.com.pps.education.lms.domain.Exam;
import vn.com.pps.education.lms.domain.Exercise;
import vn.com.pps.education.lms.domain.ExerciseAssignment;
import vn.com.pps.education.lms.domain.ExerciseQuestion;
import vn.com.pps.education.notification.domain.Notification;
import vn.com.pps.education.lms.domain.Question;
import vn.com.pps.education.lms.domain.QuestionBank;
import vn.com.pps.education.lms.domain.QuestionChoice;
import vn.com.pps.education.academic.domain.SchoolClass;
import vn.com.pps.education.auth.domain.User;
import vn.com.pps.education.lms.dto.AddExerciseQuestionRequest;
import vn.com.pps.education.lms.dto.AssignExerciseQuestionsToPartRequest;
import vn.com.pps.education.lms.dto.CreateExerciseRequest;
import vn.com.pps.education.lms.dto.CreateQuestionRequest;
import vn.com.pps.education.lms.dto.ExerciseAssignmentResponse;
import vn.com.pps.education.lms.dto.ExerciseQuestionChoiceResponse;
import vn.com.pps.education.lms.dto.ExerciseQuestionResponse;
import vn.com.pps.education.lms.dto.ExerciseResponse;
import vn.com.pps.education.lms.dto.QuestionResponse;
import vn.com.pps.education.lms.dto.RemoveExerciseQuestionsRequest;
import vn.com.pps.education.lms.dto.UpdateExerciseQuestionPointsRequest;
import vn.com.pps.education.lms.dto.UpdateExerciseRequest;
import vn.com.pps.education.exception.NotAssignedTeacherForClassException;
import vn.com.pps.education.exception.ResourceNotFoundException;
import vn.com.pps.education.academic.repository.ClassEnrollmentRepository;
import vn.com.pps.education.academic.repository.ClassTeacherRepository;
import vn.com.pps.education.academic.repository.CurriculumSubjectRepository;
import vn.com.pps.education.lms.repository.ExamClassAssignmentRepository;
import vn.com.pps.education.lms.repository.ExamRepository;
import vn.com.pps.education.lms.repository.ExerciseAssignmentRepository;
import vn.com.pps.education.lms.repository.ExerciseAttemptRepository;
import vn.com.pps.education.lms.repository.ExerciseQuestionRepository;
import vn.com.pps.education.lms.repository.ExerciseRepository;
import vn.com.pps.education.lms.repository.QuestionChoiceRepository;
import vn.com.pps.education.lms.repository.QuestionRepository;
import vn.com.pps.education.lms.repository.StudentAnswerRepository;
import vn.com.pps.education.academic.repository.SchoolClassRepository;
import vn.com.pps.education.student.repository.StudentRepository;
import vn.com.pps.education.auth.repository.UserRepository;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;

/**
 * UC-40: Soạn & giao đề kiểm tra (FR-LMS-10) — phần lắp đề + publish.
 * Xem docs/uc/phan-he-07-lms-portal.md. Dùng chung Question (ngân hàng)
 * từ QuestionBankService, không gộp 2 Service (xem Javadoc đó).
 *
 * createExercise/addQuestion/publishExercise (TEACHER) qua
 * @PreAuthorize("hasPermission(null,'lms.exercise.create/update/publish')")
 * ở ExerciseController (Hybrid PBAC — V28/V62).
 *
 * V65 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-07-30):
 * "Soạn & Giao đề" KHÔNG còn bước giao lớp/deadline/target students —
 * publishExercise() giờ chỉ đánh dấu đề "đủ điều kiện dùng làm nguồn".
 * Việc giao thật cho lớp (tạo {@link ExerciseAssignment}) chuyển hẳn sang
 * {@code deliverToClass}, gọi TỪ StudentCommentService khi Giáo viên chọn
 * đề này làm "BTVN buổi sau" ở Nhận xét (UC-21) — không còn expose qua
 * ExerciseController nữa (endpoint POST /api/exercises/{id}/assign đã bị
 * xóa). requireAssignedTeacher vẫn giữ nguyên làm row-level scope check.
 *
 * Kho đề (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-07-30):
 * tái cấu trúc 2 cấp — mỗi "Bài" (Exercise) thuộc 1 "Đề" ({@link Exam},
 * xem {@code ExamService}). Điều kiện hiển thị/giao cho lớp đổi từ "khớp
 * khung chương trình" sang "Đề đã gán cho lớp"
 * ({@code ExamClassAssignmentRepository}) — ÁP DỤNG CHO MỌI exerciseType
 * (không riêng ASSIGNED), nên SELF_PRACTICE/MOCK_TEST/SKILL_PRACTICE mất
 * cơ chế "mở tự do sau khi Publish" cũ (xem requireCanViewExercise +
 * ExerciseAttemptService#startAttempt, và docs UC-27).
 */
@Service
public class ExerciseService {

    /** Câu hỏi trắc nghiệm/đúng-sai có phương án chọn sẵn (lộ cho HS khi làm bài) — khớp AUTO_GRADABLE_TYPES của ExerciseAttemptService. */
    private static final Set<Question.QuestionType> CHOICE_BASED_TYPES = Set.of(
            Question.QuestionType.MULTIPLE_CHOICE, Question.QuestionType.MULTIPLE_ANSWER, Question.QuestionType.TRUE_FALSE);

    private final ExerciseRepository exerciseRepository;
    private final ExerciseQuestionRepository exerciseQuestionRepository;
    private final ExerciseAttemptRepository exerciseAttemptRepository;
    private final ExerciseAssignmentRepository exerciseAssignmentRepository;
    private final ExamRepository examRepository;
    private final ExamClassAssignmentRepository examClassAssignmentRepository;
    private final QuestionRepository questionRepository;
    private final QuestionChoiceRepository questionChoiceRepository;
    private final StudentAnswerRepository studentAnswerRepository;
    private final QuestionBankService questionBankService;
    private final CurriculumSubjectRepository curriculumSubjectRepository;
    private final SchoolClassRepository schoolClassRepository;
    private final ClassTeacherRepository classTeacherRepository;
    private final ClassEnrollmentRepository classEnrollmentRepository;
    private final StudentRepository studentRepository;
    private final UserRepository userRepository;
    private final NotificationService notificationService;
    private final PermissionEvaluationService permissionEvaluationService;
    private final ForcedListeningService forcedListeningService;
    /** V71: xem Javadoc tương tự ở ReviewVideoService — chạy riêng 1 giao dịch lồng khi thử tạo bản
     * giao, để race thua (bắt DataIntegrityViolationException) chỉ rollback đúng giao dịch con này. */
    private final TransactionTemplate requiresNewTransactionTemplate;

    private static final String PERM_EXAM_MANAGE = "lms.exam.manage";
    /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-13 — mirror StudentCommentService#APP_ZONE. */
    private static final ZoneId APP_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");

    public ExerciseService(ExerciseRepository exerciseRepository,
                            ExerciseQuestionRepository exerciseQuestionRepository,
                            ExerciseAttemptRepository exerciseAttemptRepository,
                            ExerciseAssignmentRepository exerciseAssignmentRepository,
                            ExamRepository examRepository,
                            ExamClassAssignmentRepository examClassAssignmentRepository,
                            QuestionRepository questionRepository,
                            QuestionChoiceRepository questionChoiceRepository,
                            StudentAnswerRepository studentAnswerRepository,
                            QuestionBankService questionBankService,
                            CurriculumSubjectRepository curriculumSubjectRepository,
                            SchoolClassRepository schoolClassRepository,
                            ClassTeacherRepository classTeacherRepository,
                            ClassEnrollmentRepository classEnrollmentRepository,
                            StudentRepository studentRepository,
                            UserRepository userRepository,
                            NotificationService notificationService,
                            PermissionEvaluationService permissionEvaluationService,
                            ForcedListeningService forcedListeningService,
                            PlatformTransactionManager transactionManager) {
        this.exerciseRepository = exerciseRepository;
        this.exerciseQuestionRepository = exerciseQuestionRepository;
        this.exerciseAttemptRepository = exerciseAttemptRepository;
        this.exerciseAssignmentRepository = exerciseAssignmentRepository;
        this.examRepository = examRepository;
        this.examClassAssignmentRepository = examClassAssignmentRepository;
        this.questionRepository = questionRepository;
        this.questionChoiceRepository = questionChoiceRepository;
        this.studentAnswerRepository = studentAnswerRepository;
        this.questionBankService = questionBankService;
        this.curriculumSubjectRepository = curriculumSubjectRepository;
        this.schoolClassRepository = schoolClassRepository;
        this.classTeacherRepository = classTeacherRepository;
        this.classEnrollmentRepository = classEnrollmentRepository;
        this.studentRepository = studentRepository;
        this.userRepository = userRepository;
        this.notificationService = notificationService;
        this.permissionEvaluationService = permissionEvaluationService;
        this.forcedListeningService = forcedListeningService;
        this.requiresNewTransactionTemplate = new TransactionTemplate(transactionManager);
        this.requiresNewTransactionTemplate.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    /** Main Flow bước 2: soạn Bài (DRAFT) trong 1 Đề, chọn loại SELF_PRACTICE/ASSIGNED/... */
    @Transactional
    public ExerciseResponse createExercise(CreateExerciseRequest request, Long actorUserId) {
        User actor = getUserOrThrow(actorUserId);

        Exercise exercise = new Exercise();
        exercise.setCode(request.code());
        exercise.setTitle(request.title());
        exercise.setExam(examOrThrow(request.examId()));
        if (request.subjectId() != null) {
            exercise.setSubject(curriculumSubjectOrThrow(request.subjectId()));
        }
        exercise.setExerciseType(Exercise.ExerciseType.valueOf(request.exerciseType()));
        if (request.skillCategory() != null) {
            exercise.setSkillCategory(Exercise.SkillCategory.valueOf(request.skillCategory()));
        }
        exercise.setTotalPoints(request.totalPoints());
        exercise.setTimeLimitMinutes(request.timeLimitMinutes());
        exercise.setAllowRetake(request.allowRetake());
        exercise.setMaxAttempts(request.maxAttempts());
        exercise.setShowCorrectAnswers(request.showCorrectAnswers());
        if (request.passThresholdPercent() != null) {
            exercise.setPassThresholdPercent(request.passThresholdPercent());
        }
        if (request.forcedListening()) {
            // V226 (Nghe ép) — chỉ cho Bài nhóm kỹ năng LISTENING; cố định từ lúc tạo.
            if (exercise.getSkillCategory() != Exercise.SkillCategory.LISTENING) {
                throw new IllegalArgumentException("Nghe ép chỉ áp dụng cho Bài thuộc nhóm kỹ năng Nghe (LISTENING).");
            }
            exercise.setForcedListening(true);
            applyTapescriptUnlock(exercise, request.tapescriptFirstUnlockAttempts(), request.tapescriptUnlockStep());
        }
        exercise.setCreatedBy(actor);
        exercise = exerciseRepository.save(exercise);
        return toResponse(exercise, List.of());
    }

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-04 — sửa lại thông tin 1 Bài đã soạn
     * (trước đây chỉ tạo được, không sửa được nữa). Không sửa code/examId/exerciseType (cố định từ
     * lúc tạo, giống quy ước ExamService#updateExam) — không giới hạn theo status, mirror updateExam.
     *
     * skillCategory (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-10): CHO sửa lại nhưng
     * CHỈ khi Bài chưa có câu hỏi nào — skillCategory dùng để khóa loại câu hỏi (kind) được phép soạn
     * (xem CreateAndAssignExerciseModal.tsx phía FE), đổi khi đã có câu hỏi sẽ làm câu hỏi cũ sai loại
     * so với skillCategory mới.
     */
    @Transactional
    public ExerciseResponse updateExercise(Long id, UpdateExerciseRequest request, Long actorUserId) {
        Exercise exercise = getExerciseOrThrow(id);
        exercise.setTitle(request.title());
        exercise.setSubject(request.subjectId() == null ? null : curriculumSubjectOrThrow(request.subjectId()));
        exercise.setTotalPoints(request.totalPoints());
        exercise.setAllowRetake(request.allowRetake());
        exercise.setMaxAttempts(request.allowRetake() ? request.maxAttempts() : null);
        exercise.setShowCorrectAnswers(request.showCorrectAnswers());
        if (request.passThresholdPercent() != null) {
            exercise.setPassThresholdPercent(request.passThresholdPercent());
        }
        if (exercise.isForcedListening()) {
            applyTapescriptUnlock(exercise, request.tapescriptFirstUnlockAttempts(), request.tapescriptUnlockStep());
        }
        if (request.skillCategory() != null) {
            Exercise.SkillCategory newSkillCategory = Exercise.SkillCategory.valueOf(request.skillCategory());
            if (newSkillCategory != exercise.getSkillCategory()) {
                if (exerciseQuestionRepository.countByExerciseId(id) > 0) {
                    throw new IllegalArgumentException(
                            "Không thể đổi Nhóm kỹ năng vì Bài này đã có câu hỏi. Gỡ hết câu hỏi trước khi đổi.");
                }
                exercise.setSkillCategory(newSkillCategory);
            }
        }
        exercise = exerciseRepository.save(exercise);
        return toResponse(exercise, exerciseQuestionRepository.findByExerciseIdOrderByDisplayOrder(id));
    }

    /**
     * V87 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-04) — "Xóa Bài" = lưu trữ
     * (status=ARCHIVED, đã có sẵn trong enum từ đầu nhưng chưa từng có đường gọi tới). KHÔNG xóa cứng
     * vì exercise_questions/exercise_assignments/exercise_attempts/student_answers có thể đã tham
     * chiếu (dữ liệu bài làm thật của học sinh). ARCHIVED tự động chặn học sinh xem/làm tiếp qua
     * {@link #requireCanViewExercise} (yêu cầu status=PUBLISHED) — không cần sửa gì thêm ở đó;
     * {@link #listByExam} cũng đã lọc bỏ Bài ARCHIVED khỏi danh sách GV xem trong Kho đề.
     */
    @Transactional
    public void deleteExercise(Long id, Long actorUserId) {
        Exercise exercise = getExerciseOrThrow(id);
        exercise.setStatus(Exercise.Status.ARCHIVED);
        exerciseRepository.save(exercise);
    }

    /** V226 (Nghe ép) — NULL = giữ nguyên (mặc định 3 và 2 từ DB); mỗi số phải ≥ 1. */
    private static void applyTapescriptUnlock(Exercise exercise, Integer firstUnlockAttempts, Integer unlockStep) {
        if (firstUnlockAttempts != null) {
            if (firstUnlockAttempts < 1) {
                throw new IllegalArgumentException("Số lượt chưa đạt để mở tapescript phải từ 1 trở lên.");
            }
            exercise.setTapescriptFirstUnlockAttempts(firstUnlockAttempts);
        }
        if (unlockStep != null) {
            if (unlockStep < 1) {
                throw new IllegalArgumentException("Số lượt chưa đạt để mở thêm 1 câu phải từ 1 trở lên.");
            }
            exercise.setTapescriptUnlockStep(unlockStep);
        }
    }

    /** Main Flow bước 1: gắn câu hỏi (từ ngân hàng hoặc vừa soạn) vào đề. */
    @Transactional
    public ExerciseQuestionResponse addQuestion(Long exerciseId, AddExerciseQuestionRequest request, Long actorUserId) {
        Exercise exercise = getExerciseOrThrow(exerciseId);
        Question question = questionRepository.findById(request.questionId())
                .orElseThrow(() -> new ResourceNotFoundException("error.exercise.questionNotFound",
                        new Object[]{request.questionId()}, "Không tìm thấy câu hỏi id=" + request.questionId()));
        if (!question.getQuestionBank().getId().equals(exercise.getExam().getQuestionBank().getId())) {
            throw new IllegalArgumentException(
                    "Câu hỏi này không thuộc Đề đang chọn.");
        }
        if (exerciseQuestionRepository.existsByExerciseIdAndQuestionId(exerciseId, request.questionId())) {
            throw new IllegalArgumentException("Câu hỏi này đã có trong đề rồi.");
        }
        requireWithinTotalPoints(exercise, exerciseQuestionRepository.findByExerciseIdOrderByDisplayOrder(exerciseId),
                null, request.points());

        ExerciseQuestion eq = new ExerciseQuestion();
        eq.setExercise(exercise);
        eq.setQuestion(question);
        eq.setDisplayOrder(request.displayOrder());
        eq.setPoints(request.points());
        // V226 (Nghe ép) — bài tập con chứa câu; null với Bài thường (ném lỗi nếu truyền sectionId cho Bài thường).
        eq.setSection(forcedListeningService.resolveSectionForNewQuestion(exercise, request.sectionId(), question));
        eq.setPartLabel(request.partLabel() == null || request.partLabel().isBlank() ? null : request.partLabel().trim());
        eq = exerciseQuestionRepository.save(eq);
        return toResponse(eq);
    }

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-18 — cho phép Giáo viên sửa lại điểm
     * của 1 câu hỏi ĐÃ gắn vào Bài (trước đây chỉ set 1 lần lúc gắn, không sửa lại được). Mirror
     * removeQuestion: chỉ sửa được khi Bài còn DRAFT (tránh đổi điểm sau khi đã Publish/học sinh có
     * thể đã làm bài, ảnh hưởng ngược lại điểm đã chấm).
     */
    @Transactional
    public ExerciseQuestionResponse updateQuestionPoints(Long exerciseId, Long exerciseQuestionId,
                                                           UpdateExerciseQuestionPointsRequest request, Long actorUserId) {
        Exercise exercise = getExerciseOrThrow(exerciseId);
        if (exercise.getStatus() != Exercise.Status.DRAFT) {
            throw new IllegalArgumentException(
                    "Đề này đã Publish — không sửa điểm câu hỏi được nữa, chỉ sửa được khi còn Nháp (DRAFT).");
        }
        List<ExerciseQuestion> questions = exerciseQuestionRepository.findByExerciseIdOrderByDisplayOrder(exerciseId);
        ExerciseQuestion eq = questions.stream().filter(q -> q.getId().equals(exerciseQuestionId)).findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("error.exercise.questionNotFoundInExercise",
                        new Object[]{exerciseQuestionId, exerciseId},
                        "Không tìm thấy câu hỏi id=" + exerciseQuestionId + " trong đề id=" + exerciseId));
        requireWithinTotalPoints(exercise, questions, exerciseQuestionId, request.points());
        eq.setPoints(request.points());
        eq = exerciseQuestionRepository.save(eq);
        return toResponse(eq);
    }

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-18 — tổng điểm các câu hỏi trong 1
     * Bài không được vượt quá {@code exercises.total_points} đã setup lúc tạo/sửa Bài.
     * {@code excludeQuestionId} dùng khi SỬA điểm 1 câu đã có sẵn — loại điểm cũ của chính câu đó ra
     * khỏi tổng trước khi cộng điểm mới vào, tránh đếm trùng.
     */
    private void requireWithinTotalPoints(Exercise exercise, List<ExerciseQuestion> existingQuestions,
                                           Long excludeQuestionId, BigDecimal newPoints) {
        BigDecimal currentTotal = existingQuestions.stream()
                .filter(q -> excludeQuestionId == null || !q.getId().equals(excludeQuestionId))
                .map(ExerciseQuestion::getPoints)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal newTotal = currentTotal.add(newPoints);
        if (newTotal.compareTo(exercise.getTotalPoints()) > 0) {
            throw new IllegalArgumentException(
                    "Tổng điểm câu hỏi (" + newTotal + ") vượt quá điểm tổng đã setup cho Bài (" + exercise.getTotalPoints() + ").");
        }
    }

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-07-31 — gỡ 1
     * câu hỏi khỏi Bài. Chỉ cho phép khi Bài còn DRAFT (chưa Publish) —
     * theo đúng quyết định đã chốt, tránh gỡ câu hỏi khỏi Bài đã giao cho
     * học sinh làm (có thể đã có StudentAnswer cho câu đó).
     */
    @Transactional
    public void removeQuestion(Long exerciseId, Long exerciseQuestionId, Long actorUserId) {
        Exercise exercise = getExerciseOrThrow(exerciseId);
        if (exercise.getStatus() != Exercise.Status.DRAFT) {
            throw new IllegalArgumentException(
                    "Đề này đã Publish — không gỡ câu hỏi được nữa, chỉ gỡ được khi còn Nháp (DRAFT).");
        }
        ExerciseQuestion eq = exerciseQuestionRepository.findById(exerciseQuestionId)
                .orElseThrow(() -> new ResourceNotFoundException("error.exercise.questionNotFoundSimple",
                        new Object[]{exerciseQuestionId}, "Không tìm thấy câu hỏi id=" + exerciseQuestionId + " trong đề."));
        if (!eq.getExercise().getId().equals(exerciseId)) {
            throw new ResourceNotFoundException("error.exercise.questionNotFoundInExercise",
                    new Object[]{exerciseQuestionId, exerciseId},
                    "Không tìm thấy câu hỏi id=" + exerciseQuestionId + " trong đề id=" + exerciseId);
        }
        exerciseQuestionRepository.delete(eq);
    }

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-10-19 — gỡ
     * nhiều câu hỏi khỏi Bài cùng 1 lần gọi (thay vì gọi {@link #removeQuestion}
     * lặp lại từng câu, chậm khi cần dọn nhiều câu — trang "Kho đề"). Cùng
     * điều kiện/ràng buộc như removeQuestion: chỉ gỡ được khi Bài còn
     * DRAFT, mọi id phải thuộc đúng Bài đang thao tác.
     */
    @Transactional
    public void removeQuestions(Long exerciseId, List<Long> exerciseQuestionIds, Long actorUserId) {
        Exercise exercise = getExerciseOrThrow(exerciseId);
        if (exercise.getStatus() != Exercise.Status.DRAFT) {
            throw new IllegalArgumentException(
                    "Đề này đã Publish — không gỡ câu hỏi được nữa, chỉ gỡ được khi còn Nháp (DRAFT).");
        }
        List<ExerciseQuestion> toDelete = exerciseQuestionRepository.findAllById(exerciseQuestionIds);
        if (toDelete.size() != exerciseQuestionIds.size()) {
            throw new ResourceNotFoundException("error.exercise.questionNotFoundSimple",
                    new Object[]{exerciseQuestionIds}, "Không tìm thấy 1 hoặc nhiều câu hỏi trong đề.");
        }
        for (ExerciseQuestion eq : toDelete) {
            if (!eq.getExercise().getId().equals(exerciseId)) {
                throw new ResourceNotFoundException("error.exercise.questionNotFoundInExercise",
                        new Object[]{eq.getId(), exerciseId},
                        "Không tìm thấy câu hỏi id=" + eq.getId() + " trong đề id=" + exerciseId);
            }
        }
        exerciseQuestionRepository.deleteAll(toDelete);
    }

    /**
     * Fix bug thật 2026-11-18 (đã xác nhận với người dùng qua ảnh chụp — "Xem trước dạng học sinh"
     * chỉ hiện 1 câu dù "Sửa cả khung" vẫn hiện đủ N câu) — gỡ root cause thật sự: FE trước đây tự làm
     * "gỡ N câu cũ + gắn lại M câu mới" bằng N+M lệnh gọi API TUẦN TỰ rời rạc (xem handleGroupUpdated,
     * ExerciseAssignPage.tsx), không atomic — nếu 1 lệnh gọi giữa chừng lỗi (dễ xảy ra nhất: vượt
     * {@link #requireWithinTotalPoints} khi GV gõ nhầm "Điểm mỗi câu" = tổng điểm cả nhóm thay vì điểm
     * từng câu, VD gõ "10" cho 10 câu thay vì "1"/câu), Bài bị kẹt ở trạng thái dở dang (gắn được vài
     * câu rồi dừng) — VÀ vì FE dựa vào danh sách `exerciseQuestionId` CŨ tự lưu trong state để gỡ ở
     * lần sửa SAU, trạng thái dở dang đó khiến MỌI lần sửa cả khung kế tiếp đều gọi gỡ với id đã KHÔNG
     * còn tồn tại (bị gỡ ở lần lỗi trước) → {@link #removeQuestions} ném lỗi ngay từ bước gỡ → vòng lặp
     * gắn lại không bao giờ chạy tới — kẹt vĩnh viễn ở đúng trạng thái dở dang ban đầu dù GV đã sửa lại
     * điểm đúng ở các lần sau. Thay bằng 1 giao dịch DUY NHẤT (đúng quy tắc "1 UC = 1 transaction
     * boundary" — xem .claude/rules/architecture.md): tự tra "N câu ĐANG gắn của đúng groupKey này"
     * (không phụ thuộc gì vào id FE tự nhớ — luôn đúng theo CSDL hiện tại, không có khái niệm "cũ/stale"
     * nào để kẹt), kiểm tổng điểm 1 LẦN DUY NHẤT cho cả nhóm (so sánh TỔNG điểm nhóm mới với TỔNG điểm
     * nhóm cũ + các câu khác, không kiểm tăng dần từng câu như addQuestion — tránh y hệt bẫy vượt điểm
     * giữa chừng), rồi gỡ + gắn lại trong CÙNG 1 @Transactional — không có trạng thái dở dang nào có
     * thể xảy ra nữa (hoặc thành công trọn vẹn, hoặc không đổi gì).
     *
     * Fix bug thật 2026-11-27 (đã xác nhận với người dùng qua ảnh chụp — "Sửa cả khung" lưu thành công
     * (archive N câu cũ + tạo M câu mới) nhưng bước gắn lại vào Bài này LẠI báo "Không tìm thấy câu
     * hỏi", để lại Bài trỏ vào đúng N câu VỪA bị archive) — root cause: khi M=1 (gộp cả nhóm về ĐÚNG 1
     * câu), {@code ExamQuestionService#updateCkeditorMultipartQuestions} CHỦ Ý gán {@code groupKey=null}
     * cho câu kết quả duy nhất đó (fix bug khác — xem Javadoc ở đó, tránh "bút chì sửa nhanh" nhảy vào
     * form cũ) — khiến query CŨ ở đây (tìm câu ACTIVE theo ĐÚNG groupKey) không tìm thấy gì nữa, vì câu
     * mới không còn mang groupKey. Sửa: nhận THẲNG danh sách id câu mới từ FE (đã có sẵn ngay sau khi
     * Lưu thành công, xem {@code handleGroupUpdated} — ExerciseAssignPage.tsx) thay vì tự suy luận lại
     * qua groupKey — đúng cũng nhanh hơn (đỡ 1 query), vừa không còn phụ thuộc groupKey còn hay mất.
     */
    @Transactional
    public List<ExerciseQuestionResponse> reattachMultipartGroupQuestions(Long exerciseId, String groupKey,
                                                                           List<Long> newQuestionIds, Long actorUserId) {
        Exercise exercise = getExerciseOrThrow(exerciseId);
        if (exercise.getStatus() != Exercise.Status.DRAFT) {
            throw new IllegalArgumentException(
                    "Đề này đã Publish — không sửa lại nhóm câu hỏi được nữa, chỉ sửa được khi còn Nháp (DRAFT).");
        }
        List<ExerciseQuestion> all = exerciseQuestionRepository.findByExerciseIdOrderByDisplayOrder(exerciseId);
        List<ExerciseQuestion> oldRows = all.stream()
                .filter(eq -> groupKey.equals(eq.getQuestion().getGroupKey()))
                .toList();
        int startOrder = oldRows.isEmpty() ? all.size() + 1
                : oldRows.stream().mapToInt(ExerciseQuestion::getDisplayOrder).min().orElseThrow();
        if (newQuestionIds == null || newQuestionIds.isEmpty()) {
            throw new ResourceNotFoundException("error.questionBank.questionNotFound", new Object[]{groupKey},
                    "Không tìm thấy nhóm câu hỏi groupKey=" + groupKey + " trong ngân hàng của đề này.");
        }
        List<Question> found = questionRepository.findAllById(newQuestionIds);
        Map<Long, Question> byId = found.stream().collect(java.util.stream.Collectors.toMap(Question::getId, q -> q));
        List<Question> activeQuestions = newQuestionIds.stream()
                .map(id -> {
                    Question q = byId.get(id);
                    if (q == null || q.getStatus() != Question.Status.ACTIVE) {
                        throw new ResourceNotFoundException("error.questionBank.questionNotFound", new Object[]{id},
                                "Không tìm thấy câu hỏi id=" + id + " (đã ACTIVE) trong ngân hàng của đề này.");
                    }
                    return q;
                })
                .toList();
        BigDecimal otherPointsSum = all.stream()
                .filter(eq -> !groupKey.equals(eq.getQuestion().getGroupKey()))
                .map(ExerciseQuestion::getPoints).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal newGroupPointsSum = activeQuestions.stream().map(Question::getDefaultPoints)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        if (otherPointsSum.add(newGroupPointsSum).compareTo(exercise.getTotalPoints()) > 0) {
            throw new IllegalArgumentException(
                    "Tổng điểm nhóm câu này (" + newGroupPointsSum + ") cộng các câu khác trong Bài (" + otherPointsSum
                            + ") vượt quá điểm tổng đã setup cho Bài (" + exercise.getTotalPoints() + ").");
        }
        exerciseQuestionRepository.deleteAll(oldRows);
        List<ExerciseQuestion> created = new ArrayList<>();
        for (int i = 0; i < activeQuestions.size(); i++) {
            Question q = activeQuestions.get(i);
            ExerciseQuestion eq = new ExerciseQuestion();
            eq.setExercise(exercise);
            eq.setQuestion(q);
            eq.setDisplayOrder(startOrder + i);
            eq.setPoints(q.getDefaultPoints());
            // Giữ lại đúng bài tập con (Nghe ép) theo vị trí cũ nếu số câu không đổi — hiếm khi kết hợp
            // "Sửa cả khung" với Nghe ép, không có tín hiệu nào khác để map lại khi số câu thay đổi.
            if (i < oldRows.size()) {
                eq.setSection(oldRows.get(i).getSection());
            }
            created.add(exerciseQuestionRepository.save(eq));
        }
        return created.stream().map(this::toResponse).toList();
    }

    /**
     * Bổ sung 2026-11-18, đã xác nhận với người dùng — dùng cho
     * {@code QuestionBankMigrationService#migrateFillInBlankGroupsToWordBank}: N câu FILL_IN_BLANK rời
     * (nhóm {@code groupKey} cũ, dạng "DIEN_TU_NHOM") đã được gộp thành 1 câu WORD_BANK mới
     * ({@code newQuestionId}, KHÔNG có groupKey) — đổi N dòng {@code exercise_questions} cũ sang 1 dòng
     * trỏ câu mới. Mirror {@link #reattachMultipartGroupQuestions} nhưng khác 2 điểm có chủ đích: (1)
     * KHÔNG chặn theo {@code exercise.getStatus() != DRAFT} — nội dung/đáp án của câu mới giữ NGUYÊN
     * 100% so với N câu cũ (không phải GV sửa tay qua CKE), nên áp dụng được cả cho Bài đã Publish; (2)
     * caller (migration) đã tự đảm bảo Exercise này CHƯA có {@code exercise_attempts} nào trước khi gọi
     * — method này KHÔNG tự kiểm tra lại, chỉ là bước ghi dữ liệu thuần, an toàn dựa vào caller.
     *
     * Fix bug thật 2026-11-18 (đã xác nhận với người dùng qua ảnh chụp — "Xem trước dạng học sinh" nhảy
     * số "Câu 1" rồi "Câu 11", bỏ trống 2-10) — N dòng {@code exercise_questions} cũ GỘP thành 1 dòng
     * mới làm {@code display_order} của các câu PHÍA SAU trong Bài bị hở (vẫn giữ nguyên số cũ, VD 11,
     * 12... dù 9 vị trí 2-10 đã trống). {@code display_order} được hiển thị THẲNG làm "Câu N" (không có
     * tầng đánh số lại ở FE — xem {@code ExerciseAssignPage.tsx}), đúng tiền lệ
     * {@link #mergeQuestionsIntoMultipartGroup} đã "đánh số lại TOÀN BỘ exercise_questions của Bài này
     * cho chắc chắn không lệch/trùng" — áp dụng lại đúng nguyên tắc đó ở đây.
     */
    @Transactional
    public void reattachFillInBlankGroupInExercise(Long exerciseId, String groupKey, Long newQuestionId, Long actorUserId) {
        Exercise exercise = getExerciseOrThrow(exerciseId);
        Question newQuestion = questionRepository.findById(newQuestionId)
                .orElseThrow(() -> new ResourceNotFoundException("error.questionBank.questionNotFound",
                        new Object[]{newQuestionId}, "Không tìm thấy câu hỏi mới id=" + newQuestionId));
        List<ExerciseQuestion> all = exerciseQuestionRepository.findByExerciseIdOrderByDisplayOrder(exerciseId);
        List<ExerciseQuestion> oldRows = all.stream()
                .filter(eq -> groupKey.equals(eq.getQuestion().getGroupKey()))
                .toList();
        if (oldRows.isEmpty()) {
            return;
        }
        int startOrder = oldRows.stream().mapToInt(ExerciseQuestion::getDisplayOrder).min().orElseThrow();
        BigDecimal mergedPoints = oldRows.stream().map(ExerciseQuestion::getPoints).reduce(BigDecimal.ZERO, BigDecimal::add);

        exerciseQuestionRepository.deleteAll(oldRows);
        ExerciseQuestion eq = new ExerciseQuestion();
        eq.setExercise(exercise);
        eq.setQuestion(newQuestion);
        eq.setPoints(mergedPoints);
        eq.setSection(oldRows.get(0).getSection());

        List<ExerciseQuestion> remaining = new ArrayList<>(all);
        remaining.removeAll(oldRows);
        int insertionIndex = 0;
        while (insertionIndex < remaining.size() && remaining.get(insertionIndex).getDisplayOrder() < startOrder) {
            insertionIndex++;
        }
        remaining.add(insertionIndex, eq);
        for (int i = 0; i < remaining.size(); i++) {
            remaining.get(i).setDisplayOrder(i + 1);
        }
        exerciseQuestionRepository.saveAll(remaining);
    }

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — NGƯỢC LẠI {@link #reattachFillInBlankGroupInExercise}:
     * tách 1 câu WORD_BANK đã gộp nhiều ô (do migration gộp FILL_IN_BLANK ở trên, hoặc GV tự gộp tay)
     * thành lại N câu WORD_BANK 1-ô riêng biệt — mỗi `<p>` cấp ngoài cùng (đã có đúng 1 `.q-blank`) của
     * content gốc trở thành 1 câu mới, giữ NGUYÊN y hệt HTML của chính dòng đó (không viết lại). Dùng khi
     * GV muốn hiển thị/chấm từng câu riêng thay vì 1 câu gộp N điểm (xem ảnh chụp người dùng gửi — muốn
     * mỗi dòng là 1 "CÂU N" riêng trong danh sách, không phải 1 câu duy nhất chứa N ô).
     *
     * KHÔNG giới hạn theo {@code exercise.getStatus()} (khác hẳn {@link #mergeQuestionsIntoMultipartGroup}
     * — ở đây lưới an toàn THẬT nằm ở {@code archiveQuestionsSafely}: nếu câu gộp ĐÃ có học sinh làm
     * (bất kỳ đâu), toàn bộ thao tác bị chặn ngay từ đầu — nên cho phép tách trên Bài đã Publish vẫn an
     * toàn, giống lý do đã áp dụng cho {@code assignQuestionsToPart}).
     *
     * Câu gộp đang gắn ở NHIỀU Bài (hiếm nhưng có thể) thì tách lại ở MỌI Bài đang gắn nó, không chỉ Bài
     * truyền vào — mirror đúng vòng lặp exerciseIds của {@link FillInBlankGroupMigrator}, tránh để Bài
     * khác trỏ vào câu đã bị archive mà không hay (đúng bug lớp đã gặp ở migration trước).
     */
    @Transactional
    public List<QuestionResponse> splitMergedWordBankQuestion(Long exerciseId, Long exerciseQuestionId, Long actorUserId) {
        getExerciseOrThrow(exerciseId);
        ExerciseQuestion triggerRow = exerciseQuestionRepository.findById(exerciseQuestionId)
                .orElseThrow(() -> new ResourceNotFoundException("error.exercise.questionNotFoundInExercise",
                        new Object[]{exerciseQuestionId, exerciseId},
                        "Không tìm thấy câu hỏi id=" + exerciseQuestionId + " trong đề id=" + exerciseId));
        Question merged = triggerRow.getQuestion();
        if (merged.getQuestionType() != Question.QuestionType.WORD_BANK) {
            throw new IllegalArgumentException("Chỉ tách được câu loại Điền từ - Hộp từ vựng (WORD_BANK).");
        }

        Document doc = Jsoup.parseBodyFragment(merged.getContent() == null ? "" : merged.getContent());
        List<Element> paragraphs = doc.body().children().stream()
                .filter(el -> "p".equals(el.tagName()) && !el.select(".q-blank").isEmpty())
                .toList();
        if (paragraphs.size() < 2) {
            throw new IllegalArgumentException("Câu này chỉ có 1 dòng/ô trống — không cần tách.");
        }

        QuestionBank bank = merged.getQuestionBank();
        List<Question> newQuestions = new ArrayList<>();
        for (Element p : paragraphs) {
            Element blankEl = p.select(".q-blank").first();
            String answer = blankEl == null ? "" : blankEl.attr("data-answer");
            CreateQuestionRequest request = new CreateQuestionRequest(
                    bank.getId(), Question.QuestionType.WORD_BANK.name(),
                    merged.getSkill() == null ? null : merged.getSkill().name(),
                    merged.getDifficulty() == null ? null : merged.getDifficulty().name(),
                    p.outerHtml(), merged.getAudioUrl(), null, null, null, null,
                    BigDecimal.ONE, null, null, Map.of("blanks", List.of(answer)), null, null);
            QuestionResponse created = questionBankService.createQuestionInBank(bank, request, actorUserId, false);
            newQuestions.add(questionRepository.findById(created.id())
                    .orElseThrow(() -> new ResourceNotFoundException("error.questionBank.questionNotFound",
                            new Object[]{created.id()}, "Không tìm thấy câu hỏi vừa tạo id=" + created.id())));
        }

        // Lưới an toàn THẬT SỰ — tự ném QuestionLockedException nếu câu gộp đã có student_answers (bất kỳ
        // Bài nào), rollback TOÀN BỘ kể cả N câu mới vừa tạo ở trên, xem Javadoc archiveQuestionsSafely.
        questionBankService.archiveQuestionsSafely(List.of(merged), actorUserId);

        Map<Long, List<ExerciseQuestion>> rowsByExercise = exerciseQuestionRepository.findByQuestionIdIn(List.of(merged.getId())).stream()
                .collect(Collectors.groupingBy(eq -> eq.getExercise().getId()));
        for (Map.Entry<Long, List<ExerciseQuestion>> entry : rowsByExercise.entrySet()) {
            if (exerciseAttemptRepository.existsByExerciseId(entry.getKey())) {
                continue; // Bài đã có lượt làm — giữ nguyên exercise_questions cũ (vẫn hiện đúng cho lịch sử)
            }
            for (ExerciseQuestion oldRow : entry.getValue()) {
                reattachSplitQuestionsInExercise(entry.getKey(), oldRow, newQuestions);
            }
        }

        return newQuestions.stream().map(questionBankService::toResponseForResolvedQuestion).toList();
    }

    /** Tách 1 dòng `exercise_questions` (câu gộp cũ) thành N dòng mới, điểm chia đều (dồn phần dư làm tròn vào câu CUỐI để tổng khớp tuyệt đối), giữ nguyên vị trí/Phần/bài tập con. */
    private void reattachSplitQuestionsInExercise(Long exerciseId, ExerciseQuestion oldRow, List<Question> newQuestions) {
        Exercise exercise = getExerciseOrThrow(exerciseId);
        List<ExerciseQuestion> all = exerciseQuestionRepository.findByExerciseIdOrderByDisplayOrder(exerciseId);
        int startOrder = oldRow.getDisplayOrder();
        BigDecimal totalPoints = oldRow.getPoints();
        BigDecimal each = totalPoints.divide(BigDecimal.valueOf(newQuestions.size()), 2, RoundingMode.HALF_UP);

        exerciseQuestionRepository.delete(oldRow);
        BigDecimal assignedSoFar = BigDecimal.ZERO;
        List<ExerciseQuestion> newRows = new ArrayList<>();
        for (int i = 0; i < newQuestions.size(); i++) {
            ExerciseQuestion eq = new ExerciseQuestion();
            eq.setExercise(exercise);
            eq.setQuestion(newQuestions.get(i));
            BigDecimal points = (i == newQuestions.size() - 1) ? totalPoints.subtract(assignedSoFar) : each;
            eq.setPoints(points);
            assignedSoFar = assignedSoFar.add(points);
            eq.setSection(oldRow.getSection());
            eq.setPartLabel(oldRow.getPartLabel());
            newRows.add(eq);
        }

        List<ExerciseQuestion> remaining = new ArrayList<>(all);
        remaining.remove(oldRow);
        int insertionIndex = 0;
        while (insertionIndex < remaining.size() && remaining.get(insertionIndex).getDisplayOrder() < startOrder) {
            insertionIndex++;
        }
        remaining.addAll(insertionIndex, newRows);
        for (int i = 0; i < remaining.size(); i++) {
            remaining.get(i).setDisplayOrder(i + 1);
        }
        exerciseQuestionRepository.saveAll(remaining);
    }

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — NGƯỢC LẠI {@link #splitMergedWordBankQuestion}:
     * gộp N câu WORD_BANK 1-ô ĐỨNG RIÊNG (không groupKey) đã chọn thành lại 1 câu WORD_BANK N-ô duy nhất.
     * Lý do cần: 1 "Hộp từ vựng" (wordBankOptions) chỉ hiện ĐÚNG 1 lần khi nằm trong 1 câu duy nhất —
     * tách thành N câu riêng thì không có chỗ nào hiện hộp DÙNG CHUNG cho cả N câu nữa (mỗi câu độc lập,
     * xem Javadoc "Sửa cả khung" — mỗi phần giữa 2 đường kẻ ngang là 1 câu riêng, không chia sẻ gì với
     * phần khác). GV thêm "Hộp từ vựng" vào 1 trong N câu rồi gộp lại — hộp đó được giữ nguyên.
     *
     * CHỈ gộp được câu đang dùng DUY NHẤT trong chính Bài này (không dùng ở Bài nào khác) — tránh để Bài
     * khác trỏ vào câu đã bị archive mà không hay (đúng lớp bug đã gặp ở migration trước).
     */
    @Transactional
    public QuestionResponse mergeWordBankQuestionsIntoOne(Long exerciseId, List<Long> exerciseQuestionIds, Long actorUserId) {
        if (exerciseQuestionIds == null || exerciseQuestionIds.size() < 2) {
            throw new IllegalArgumentException("Cần chọn ít nhất 2 câu để gộp thành 1 câu.");
        }
        getExerciseOrThrow(exerciseId);
        List<ExerciseQuestion> all = exerciseQuestionRepository.findByExerciseIdOrderByDisplayOrder(exerciseId);
        Set<Long> wanted = new java.util.HashSet<>(exerciseQuestionIds);
        List<ExerciseQuestion> selected = all.stream().filter(eq -> wanted.contains(eq.getId())).toList();
        if (selected.size() != wanted.size()) {
            throw new ResourceNotFoundException("error.exercise.questionNotFoundSimple",
                    new Object[]{exerciseQuestionIds}, "Không tìm thấy 1 hoặc nhiều câu hỏi (exerciseQuestionId) trong đề id=" + exerciseId + ".");
        }

        List<Question> oldQuestions = new ArrayList<>();
        for (ExerciseQuestion eq : selected) {
            Question q = eq.getQuestion();
            if (q.getQuestionType() != Question.QuestionType.WORD_BANK || q.getGroupKey() != null) {
                throw new IllegalArgumentException("Câu #" + q.getId() + " không phải WORD_BANK đứng riêng — không gộp được.");
            }
            long usedElsewhere = exerciseQuestionRepository.findByQuestionIdIn(List.of(q.getId())).stream()
                    .filter(other -> !other.getExercise().getId().equals(exerciseId))
                    .count();
            if (usedElsewhere > 0) {
                throw new IllegalArgumentException("Câu #" + q.getId() + " đang dùng ở Bài khác — không gộp được (sẽ làm Bài đó trỏ vào câu bị lưu trữ).");
            }
            oldQuestions.add(q);
        }

        Question first = oldQuestions.get(0);
        StringBuilder mergedContent = new StringBuilder();
        List<Object> blanks = new ArrayList<>();
        List<String> wordBankOptions = null;
        List<String> explanations = new ArrayList<>();
        for (Question q : oldQuestions) {
            mergedContent.append(q.getContent() == null ? "" : q.getContent());
            Object b = q.getStructuredContent() == null ? null : q.getStructuredContent().get("blanks");
            if (b instanceof List<?> list) {
                blanks.addAll(list);
            }
            if (wordBankOptions == null) {
                Object wb = q.getStructuredContent() == null ? null : q.getStructuredContent().get("wordBankOptions");
                if (wb instanceof List<?> list && !list.isEmpty()) {
                    wordBankOptions = list.stream().map(String::valueOf).toList();
                }
            }
            if (q.getExplanation() != null && !q.getExplanation().isBlank()) {
                explanations.add(q.getExplanation().trim());
            }
        }
        BigDecimal totalPoints = selected.stream().map(ExerciseQuestion::getPoints).reduce(BigDecimal.ZERO, BigDecimal::add);

        Map<String, Object> structuredContent = new LinkedHashMap<>();
        structuredContent.put("blanks", blanks);
        if (wordBankOptions != null) {
            structuredContent.put("wordBankOptions", wordBankOptions);
        }

        CreateQuestionRequest request = new CreateQuestionRequest(
                first.getQuestionBank().getId(), Question.QuestionType.WORD_BANK.name(),
                first.getSkill() == null ? null : first.getSkill().name(),
                first.getDifficulty() == null ? null : first.getDifficulty().name(),
                mergedContent.toString(), first.getAudioUrl(), null, null,
                explanations.isEmpty() ? null : String.join("\n\n", explanations), null,
                totalPoints, null, null, structuredContent, null, null);
        QuestionResponse created = questionBankService.createQuestionInBank(first.getQuestionBank(), request, actorUserId, false);

        // Lưới an toàn THẬT SỰ — rollback TOÀN BỘ (kể cả câu mới vừa tạo) nếu bất kỳ câu nào trong N câu
        // đã có student_answers, xem Javadoc archiveQuestionsSafely.
        questionBankService.archiveQuestionsSafely(oldQuestions, actorUserId);

        Question newQuestion = questionRepository.findById(created.id())
                .orElseThrow(() -> new ResourceNotFoundException("error.questionBank.questionNotFound",
                        new Object[]{created.id()}, "Không tìm thấy câu hỏi vừa tạo id=" + created.id()));
        int startOrder = selected.stream().mapToInt(ExerciseQuestion::getDisplayOrder).min().orElseThrow();
        ExerciseQuestion newRow = new ExerciseQuestion();
        newRow.setExercise(selected.get(0).getExercise());
        newRow.setQuestion(newQuestion);
        newRow.setPoints(totalPoints);
        newRow.setSection(selected.get(0).getSection());
        newRow.setPartLabel(selected.get(0).getPartLabel());

        exerciseQuestionRepository.deleteAll(selected);
        List<ExerciseQuestion> remaining = new ArrayList<>(all);
        remaining.removeAll(selected);
        int insertionIndex = 0;
        while (insertionIndex < remaining.size() && remaining.get(insertionIndex).getDisplayOrder() < startOrder) {
            insertionIndex++;
        }
        remaining.add(insertionIndex, newRow);
        for (int i = 0; i < remaining.size(); i++) {
            remaining.get(i).setDisplayOrder(i + 1);
        }
        exerciseQuestionRepository.saveAll(remaining);

        return questionBankService.toResponseForResolvedQuestion(newQuestion);
    }

    /**
     * Sửa dữ liệu 1 lần (2026-11-18, đã xác nhận với người dùng qua ảnh chụp) — các Bài đã migrate
     * TRƯỚC KHI fix {@link #reattachFillInBlankGroupInExercise} ở trên (chạy dryRun=false trước khi
     * phát hiện bug "nhảy số Câu 1 → Câu 11") đang có {@code display_order} bị HỞ. Đánh số lại TOÀN BỘ
     * {@code exercise_questions} của MỌI Bài có hở (1..N liên tục, không khoảng trống) — AN TOÀN/vô hại
     * với Bài không hở (no-op, không ghi gì) vì chỉ gọi save khi phát hiện có thay đổi thật.
     * KHÔNG CÒN CẦN sau khi chạy xong 1 lần trên mỗi môi trường — method tạm thời, có thể xoá cùng lúc
     * xoá {@code QuestionBankMigrationController}.
     */
    @Transactional
    public int compactAllExerciseQuestionDisplayOrders() {
        int fixedCount = 0;
        for (Exercise exercise : exerciseRepository.findAll()) {
            List<ExerciseQuestion> rows = exerciseQuestionRepository.findByExerciseIdOrderByDisplayOrder(exercise.getId());
            boolean hasGap = false;
            for (int i = 0; i < rows.size(); i++) {
                if (rows.get(i).getDisplayOrder() != i + 1) {
                    hasGap = true;
                    break;
                }
            }
            if (!hasGap) {
                continue;
            }
            for (int i = 0; i < rows.size(); i++) {
                rows.get(i).setDisplayOrder(i + 1);
            }
            exerciseQuestionRepository.saveAll(rows);
            fixedCount++;
        }
        return fixedCount;
    }

    // Bổ sung 2026-11-17, đã xác nhận với người dùng — FILL_IN_BLANK (điền 1 ô) về bản chất chỉ là
    // WORD_BANK còn đúng 1 ô trống, khác mỗi UI hiển thị. Gộp nhóm KHÔNG tự đổi loại ngay (chỉ gán
    // groupKey) — câu chỉ thật sự đổi thành WORD_BANK khi nhóm đó qua "Sửa cả khung" và được Lưu lại
    // (archive FILL_IN_BLANK cũ + tạo WORD_BANK mới, xem QuestionBankService#buildCkeditorEditHtml
    // phía FE dựng lại đúng hình dạng 1-ô-trống cho loại này).
    private static final java.util.Set<Question.QuestionType> CKEDITOR_MULTIPART_ELIGIBLE_TYPES = java.util.Set.of(
            Question.QuestionType.MULTIPLE_CHOICE, Question.QuestionType.MULTIPLE_ANSWER, Question.QuestionType.TRUE_FALSE,
            Question.QuestionType.SENTENCE_BUILDING, Question.QuestionType.ESSAY, Question.QuestionType.WORD_BANK,
            Question.QuestionType.FILL_IN_BLANK);

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-17 — gộp N câu CŨ đứng riêng (chưa
     * từng thuộc nhóm nào, tạo bằng Excel/form tay/CKE đơn lẻ) thành 1 nhóm "bài nhiều phần"
     * (groupKey "multipart-...") để từ đó dùng được "Sửa cả khung"
     * (ExamQuestionService#updateCkeditorMultipartQuestions). CHỈ gán groupKey — KHÔNG đụng
     * content/đáp án của câu nào, nên không cần/không qua {@code updateResolvedQuestion}.
     */
    @Transactional
    public List<QuestionResponse> mergeQuestionsIntoMultipartGroup(Long exerciseId, List<Long> questionIds, Long actorUserId) {
        if (questionIds == null || questionIds.size() < 2) {
            throw new IllegalArgumentException("Cần chọn ít nhất 2 câu để gộp thành 1 nhóm.");
        }
        Exercise exercise = getExerciseOrThrow(exerciseId);
        List<ExerciseQuestion> all = exerciseQuestionRepository.findByExerciseIdOrderByDisplayOrder(exerciseId);
        java.util.Set<Long> wanted = new java.util.HashSet<>(questionIds);
        List<ExerciseQuestion> selected = all.stream().filter(eq -> wanted.contains(eq.getQuestion().getId())).toList();
        if (selected.size() != questionIds.size()) {
            throw new ResourceNotFoundException("error.exercise.questionNotFoundSimple",
                    new Object[]{questionIds}, "Không tìm thấy 1 hoặc nhiều câu hỏi trong đề id=" + exerciseId + ".");
        }
        for (ExerciseQuestion eq : selected) {
            Question q = eq.getQuestion();
            // Sửa lại 2026-11-17, đã xác nhận với người dùng — TRƯỚC đây chặn CỨNG mọi câu đã có
            // groupKey, kể cả câu CHƯA ai làm, hơi quá tay. Chỉ còn chặn đúng 2 nhóm nội dung câu con
            // ĐÃ BỊ RÚT GỌN (groupKey "grid-"/"cloze-" — Bảng lưới/Lựa chọn trong câu, content chỉ còn
            // "(n)", không đủ dữ liệu dựng lại). Câu thuộc nhóm KHÁC (VD "auto-import-group-"/
            // "fillblank-import-" từ Excel cũ, hoặc "multipart-" của 1 nhóm khác) vẫn giữ ĐỦ nội dung
            // nên gộp lại được bình thường — chỉ ĐỔI groupKey của ĐÚNG các câu được chọn sang nhóm
            // mới, KHÔNG đụng các câu còn lại của nhóm cũ (nhóm cũ co lại, không mất/không đè).
            if (q.getGroupKey() != null && (q.getGroupKey().startsWith("grid-") || q.getGroupKey().startsWith("cloze-"))) {
                throw new IllegalArgumentException("Câu #" + q.getId()
                        + " thuộc Bảng lưới/Lựa chọn trong câu — nội dung câu con đã bị rút gọn, không gộp lại được.");
            }
            if (!CKEDITOR_MULTIPART_ELIGIBLE_TYPES.contains(q.getQuestionType())) {
                throw new IllegalArgumentException("Câu #" + q.getId() + " loại " + q.getQuestionType()
                        + " không hỗ trợ gộp nhóm/sửa bằng CKEditor5.");
            }
            if (studentAnswerRepository.existsByQuestionId(q.getId())) {
                throw new IllegalArgumentException("Câu #" + q.getId() + " đã có học sinh làm — không gộp nhóm được nữa.");
            }
        }

        String groupKey = "multipart-" + System.currentTimeMillis();
        for (ExerciseQuestion eq : selected) {
            Question q = eq.getQuestion();
            q.setGroupKey(groupKey);
            questionRepository.save(q);
        }

        // Dồn các câu được chọn về LIỀN NHAU, bắt đầu từ đúng vị trí câu ĐẦU TIÊN trong số chúng (theo
        // displayOrder hiện có) — FE chỉ gom hiển thị được các câu LIỀN NHAU cùng groupKey. Đánh số lại
        // toàn bộ exercise_questions của Bài này cho chắc chắn không lệch/trùng displayOrder.
        int firstSelectedPos = all.indexOf(selected.get(0));
        int insertionPoint = 0;
        for (int i = 0; i < firstSelectedPos; i++) {
            if (!selected.contains(all.get(i))) insertionPoint++;
        }
        List<ExerciseQuestion> nonSelected = new java.util.ArrayList<>(all);
        nonSelected.removeAll(selected);
        List<ExerciseQuestion> reordered = new java.util.ArrayList<>(nonSelected.subList(0, insertionPoint));
        reordered.addAll(selected);
        reordered.addAll(nonSelected.subList(insertionPoint, nonSelected.size()));
        for (int i = 0; i < reordered.size(); i++) {
            reordered.get(i).setDisplayOrder(i + 1);
        }
        exerciseQuestionRepository.saveAll(reordered);

        return selected.stream().map(eq -> questionBankService.toResponseForResolvedQuestion(eq.getQuestion())).toList();
    }

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — gán/gỡ nhãn "Phần A/B..." cho N
     * câu đã chọn trong 1 Bài (xem Javadoc ExerciseQuestion.partLabel). Khác hẳn
     * {@link #mergeQuestionsIntoMultipartGroup}/{@link #updateQuestionPoints}: KHÔNG chặn theo
     * {@code exercise.getStatus()} — nhãn Phần thuần hiển thị, không ảnh hưởng điểm/đáp án đã chấm, cần
     * sửa được cả khi Bài đã Publish/đã có học sinh làm bài.
     */
    @Transactional
    public List<ExerciseQuestionResponse> assignQuestionsToPart(Long exerciseId, AssignExerciseQuestionsToPartRequest request, Long actorUserId) {
        getExerciseOrThrow(exerciseId);
        List<ExerciseQuestion> all = exerciseQuestionRepository.findByExerciseIdOrderByDisplayOrder(exerciseId);
        java.util.Set<Long> wanted = new java.util.HashSet<>(request.exerciseQuestionIds());
        List<ExerciseQuestion> selected = all.stream().filter(eq -> wanted.contains(eq.getId())).toList();
        if (selected.size() != wanted.size()) {
            throw new ResourceNotFoundException("error.exercise.questionNotFoundSimple",
                    new Object[]{request.exerciseQuestionIds()},
                    "Không tìm thấy 1 hoặc nhiều câu hỏi (exerciseQuestionId) trong đề id=" + exerciseId + ".");
        }
        String label = request.partLabel() == null || request.partLabel().isBlank() ? null : request.partLabel().trim();
        if (label != null) {
            // Dồn các câu được chọn về LIỀN NHAU, bắt đầu từ đúng vị trí câu ĐẦU TIÊN trong số chúng —
            // mirror đúng đoạn dồn vị trí của mergeQuestionsIntoMultipartGroup ở trên: FE chỉ gom hiển
            // thị được các câu LIỀN NHAU cùng partLabel, giống hệt lý do groupKey cần liền nhau.
            int firstSelectedPos = all.indexOf(selected.get(0));
            int insertionPoint = 0;
            for (int i = 0; i < firstSelectedPos; i++) {
                if (!selected.contains(all.get(i))) insertionPoint++;
            }
            List<ExerciseQuestion> nonSelected = new java.util.ArrayList<>(all);
            nonSelected.removeAll(selected);
            List<ExerciseQuestion> reordered = new java.util.ArrayList<>(nonSelected.subList(0, insertionPoint));
            reordered.addAll(selected);
            reordered.addAll(nonSelected.subList(insertionPoint, nonSelected.size()));
            for (int i = 0; i < reordered.size(); i++) {
                reordered.get(i).setDisplayOrder(i + 1);
            }
            exerciseQuestionRepository.saveAll(reordered);
        }
        selected.forEach(eq -> eq.setPartLabel(label));
        return exerciseQuestionRepository.saveAll(selected).stream().map(this::toResponse).toList();
    }

    /** UC-24/UC-27: HS chỉ xem được đề ASSIGNED nếu có assignment ACTIVE khớp lớp đang học; SELF_PRACTICE/MOCK_TEST/SKILL_PRACTICE mở tự do khi đã PUBLISHED. Actor không phải học sinh (GV/Staff) xem được mọi đề. */
    @Transactional(readOnly = true)
    public ExerciseResponse getExercise(Long id, Long actorUserId) {
        Exercise exercise = getExerciseOrThrow(id);
        requireCanViewExercise(exercise, actorUserId);
        List<ExerciseQuestion> questions = exerciseQuestionRepository.findByExerciseIdOrderByDisplayOrder(id);
        return toResponse(exercise, questions);
    }

    @Transactional(readOnly = true)
    public List<ExerciseQuestionResponse> listQuestions(Long exerciseId, Long actorUserId) {
        Exercise exercise = getExerciseOrThrow(exerciseId);
        requireCanViewExercise(exercise, actorUserId);
        return exerciseQuestionRepository.findByExerciseIdOrderByDisplayOrder(exerciseId).stream()
                .map(this::toResponse).toList();
    }

    /** Bổ sung: GV xem lại danh sách đề đã giao cho 1 lớp (trước đây có repo method nhưng không controller/service nào gọi). */
    @Transactional(readOnly = true)
    public List<ExerciseAssignmentResponse> listAssignmentsForClass(Long classId, Long actorUserId) {
        requireAssignedTeacher(classId, actorUserId);
        return exerciseAssignmentRepository.findBySchoolClassIdAndStatus(classId, ExerciseAssignment.Status.ACTIVE)
                .stream().map(this::toResponse).toList();
    }

    /**
     * Kho đề (bổ sung ngoài SDD gốc, đã xác nhận với người dùng
     * 2026-07-30): danh sách Bài đã Publish, thuộc 1 Đề đã gán cho lớp —
     * nguồn cho dropdown "BTVN buổi sau" ở Nhận xét học viên (UC-21). ÁP
     * DỤNG CHO MỌI exerciseType (không riêng ASSIGNED như trước Kho đề).
     * V150 — không còn nhóm/gộp gì ở đây nữa (xem HomeworkSkillBatchService
     * cho phần chọn theo nhóm kỹ năng); trả nguyên danh sách Bài Published.
     */
    @Transactional(readOnly = true)
    public List<ExerciseResponse> listPublishedForClass(Long classId, Long actorUserId) {
        requireAssignedTeacher(classId, actorUserId);
        return exerciseRepository.findAvailableForClass(classId, Exercise.Status.PUBLISHED).stream()
                .map(e -> toResponse(e, exerciseQuestionRepository.findByExerciseIdOrderByDisplayOrder(e.getId())))
                .toList();
    }

    /** Kho đề — danh sách Bài (mọi status, kể cả DRAFT) thuộc 1 Đề, để GV tự quản lý trong ExamController. */
    @Transactional(readOnly = true)
    public List<ExerciseResponse> listByExam(Long examId, Long actorUserId) {
        return exerciseRepository.findByExamId(examId).stream()
                .filter(e -> e.getStatus() != Exercise.Status.ARCHIVED)
                .map(e -> toResponse(e, exerciseQuestionRepository.findByExerciseIdOrderByDisplayOrder(e.getId())))
                .toList();
    }

    /** Main Flow bước 4 (SELF_PRACTICE): xác nhận lưu đề, không cần giao lớp. */
    @Transactional
    public ExerciseResponse publishExercise(Long id, Long actorUserId) {
        Exercise exercise = getExerciseOrThrow(id);
        forcedListeningService.validateForPublish(exercise);
        exercise.setStatus(Exercise.Status.PUBLISHED);
        exercise = exerciseRepository.save(exercise);
        return toResponse(exercise, exerciseQuestionRepository.findByExerciseIdOrderByDisplayOrder(id));
    }

    /**
     * V65 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-07-30):
     * giao Bài cho TOÀN BỘ học sinh ACTIVE của 1 lớp (không còn
     * target_student_ids cá nhân hóa — luôn cả lớp), publish Bài, thông
     * báo học sinh. Gọi TỪ {@code StudentCommentService} khi Giáo viên
     * chọn Bài này làm "BTVN buổi sau" — KHÔNG expose qua Controller,
     * requireAssignedTeacher vẫn là rào chặn duy nhất (đúng tinh thần
     * assignExercise cũ, chỉ khác điểm gọi).
     *
     * Kho đề (bổ sung ngoài SDD gốc, đã xác nhận với người dùng
     * 2026-07-30): bỏ hẳn rào exerciseType==ASSIGNED — ÁP DỤNG CHO MỌI
     * loại đề. Thay bằng rào phạm vi mới: Đề của Bài này phải đã được gán
     * cho lớp (mirror ReviewVideoService#deliverToClass's inScope check).
     *
     * V70 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-07-31,
     * fix bug thông báo bị gửi lặp N lần): "Gửi nhận xét" hàng loạt cho
     * nhiều học sinh CÙNG buổi, CÙNG chọn 1 Bài → FE gửi N request riêng
     * biệt, mỗi request gọi ĐÚNG đây với CÙNG (exerciseId, classId,
     * dueAt) — dueAt tính từ buổi học (resolveNextSessionDueAt), giống
     * hệt nhau cho mọi học sinh trong cùng buổi. Nếu đã có 1 lần giao
     * ACTIVE khớp CHÍNH XÁC (Bài, lớp, dueAt) — request TRÙNG LẶP trong
     * CÙNG 1 đợt gửi — tái dùng nguyên bản ghi đó, KHÔNG tạo mới, KHÔNG
     * gọi lại notifyAssignedStudents (tránh N thông báo giống hệt nhau
     * cho toàn bộ học sinh lớp). Mirror ReviewVideoService#deliverToClass.
     *
     * V71 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-03,
     * fix race condition của chính cơ chế chống trùng V70): xem Javadoc
     * chi tiết ở ReviewVideoService#deliverToClass — check-rồi-insert ở
     * tầng ứng dụng KHÔNG atomic, đã tái hiện thực tế 2 request đồng thời
     * cùng tạo được 2 bản giao trùng. UNIQUE index DB (exercise_id,
     * class_id, due_at) WHERE status='ACTIVE' làm chốt chặn cuối cùng;
     * INSERT chạy trong giao dịch lồng PROPAGATION_REQUIRES_NEW để thua
     * race chỉ rollback giao dịch con, không kéo theo giao dịch ngoài.
     */
    @Transactional
    public ExerciseAssignment deliverToClass(Long exerciseId, Long classId, OffsetDateTime dueAt, Long actorUserId) {
        return deliverToClass(exerciseId, classId, dueAt, false, actorUserId, null);
    }

    /**
     * V123 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-14): overload nhận thêm buổi
     * học nguồn (xem Javadoc {@link ExerciseAssignment#getSourceClassSession()}) — chỉ
     * StudentCommentService (đường "BTVN buổi sau", có sẵn ClassSession trong scope) truyền vào;
     * mọi caller khác (test, tương lai nếu có endpoint giao thủ công lại) dùng overload 4 tham số ở
     * trên, sourceClassSession để NULL.
     *
     * V165 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-07) — thêm tham số
     * {@code lateSubmissionAllowed} (nối dây cột {@link ExerciseAssignment#isLateSubmissionAllowed()}
     * đã có sẵn từ V18 nhưng chưa từng được set).
     */
    public ExerciseAssignment deliverToClass(Long exerciseId, Long classId, OffsetDateTime dueAt, boolean lateSubmissionAllowed,
                                              Long actorUserId, ClassSession sourceClassSession) {
        return deliverToClass(exerciseId, classId, dueAt, lateSubmissionAllowed, actorUserId, sourceClassSession, true);
    }

    /**
     * V150 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-25) — overload nội bộ (package-
     * private) cho {@link HomeworkSkillBatchService#assignBatchToClass}: 1 "Lô" gọi lại đây N lần (1
     * lần/Bài THẬT trong Lô) — {@code notify=false} để tắt thông báo TỪNG Bài ở đây, tránh học sinh
     * nhận N thông báo gần như giống hệt nhau chỉ khác tên Bài (bug thật đã gặp, xem ảnh chụp Portal
     * học sinh 2026-08-25) — HomeworkSkillBatchService tự gửi đúng 1 thông báo GỘP cho cả Lô sau khi
     * giao xong toàn bộ N Bài. Mọi caller khác (giao 1 Bài lẻ, kể cả test) vẫn dùng 2 overload public ở
     * trên (notify=true, hành vi không đổi).
     */
    ExerciseAssignment deliverToClass(Long exerciseId, Long classId, OffsetDateTime dueAt, boolean lateSubmissionAllowed,
                                       Long actorUserId, ClassSession sourceClassSession, boolean notify) {
        // Cắt về độ chính xác microsecond NGAY từ đầu — cột due_at (TIMESTAMPTZ) của Postgres chỉ lưu
        // tới microsecond, còn OffsetDateTime.now() ở tầng gọi có thể mang độ chính xác nanosecond
        // (phát hiện thực tế 2026-08-06, tái hiện được cả khi chạy 1 mình với DB sạch — KHÔNG phải
        // lỗi rò rỉ dữ liệu giữa các test). Kết hợp với sameDueAt() bên dưới (so theo instant thực,
        // không so cả offset) để so sánh đáng tin cậy giữa dueAt gốc trong bộ nhớ và bản đã
        // round-trip qua DB (JDBC trả TIMESTAMPTZ về offset UTC "Z", khác offset hệ thống VD
        // "+07:00" mà OffsetDateTime.now() tạo ra — cùng 1 thời điểm nhưng Objects.equals() coi là
        // khác nhau vì so cả offset).
        dueAt = dueAt == null ? null : dueAt.truncatedTo(ChronoUnit.MICROS);
        Exercise exercise = getExerciseOrThrow(exerciseId);
        requireAssignedTeacher(classId, actorUserId);
        SchoolClass schoolClass = getClassOrThrow(classId);
        if (schoolClass.getStatus() != SchoolClass.Status.IN_PROGRESS) {
            throw new IllegalStateException("Lớp học \"" + schoolClass.getName()
                    + "\" đang ở trạng thái " + schoolClass.getStatus()
                    + " — chỉ được phép giao bài cho lớp học đang ở trạng thái Đang học.");
        }
        User actor = getUserOrThrow(actorUserId);
        if (!examClassAssignmentRepository.existsByExamIdAndSchoolClassId(exercise.getExam().getId(), classId)) {
            throw new IllegalArgumentException(
                    "Đề của bài này chưa được gán cho lớp — vào Kho đề để gán trước.");
        }

        OffsetDateTime finalDueAt = dueAt;
        Long sourceSessionId = sourceClassSession == null ? null : sourceClassSession.getId();
        List<ExerciseAssignment> activeForExerciseAndClass = exerciseAssignmentRepository
                .findByExerciseIdAndSchoolClassIdAndStatus(exerciseId, classId, ExerciseAssignment.Status.ACTIVE);
        // V128 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-19) — đảo ngược 1 phần quyết
        // định 2026-08-06 ngay bên dưới: "giao lại = huỷ bản cũ + giao bản mới" giờ CHỈ áp dụng khi giao
        // lại từ ĐÚNG CÙNG buổi Nhận xét nguồn (sourceClassSession) — sửa lựa chọn trong lúc còn soạn 1
        // buổi vẫn hành xử như cũ. Giao CÙNG 1 Bài từ 2 buổi Nhận xét KHÁC NHAU (VD buổi trước + buổi
        // sau đều chọn lại đúng Bài đó) giờ là 2 bài tập ĐỘC LẬP, chấm điểm riêng — không đụng bản giao
        // của buổi kia. Lọc về đúng phạm vi buổi nguồn TRƯỚC khi áp toàn bộ logic sameSession/cancel bên
        // dưới, các bản giao từ buổi khác coi như không tồn tại ở đây.
        List<ExerciseAssignment> activeFromSameSession = activeForExerciseAndClass.stream()
                .filter(a -> java.util.Objects.equals(a.getSourceClassSession() == null ? null : a.getSourceClassSession().getId(), sourceSessionId))
                .toList();
        var sameSession = activeFromSameSession.stream().filter(a -> sameDueAt(a.getDueAt(), finalDueAt)).findFirst();
        if (sameSession.isPresent()) {
            return sameSession.get();
        }
        // Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-06 — fix bug thật: giao lại (dueAt
        // KHÁC lần giao trước) không hủy bản giao ACTIVE cũ, để lại NHIỀU bản giao ACTIVE cùng lúc cho
        // cùng (Bài, lớp) — học sinh mở "BTVN" thấy điểm/trạng thái của lượt làm CŨ dán nhầm lên bản
        // giao MỚI (toAssignedResponse lấy "lượt gần nhất" theo exerciseId+studentId, không phân biệt
        // bản giao nào). Mirror ĐÚNG cơ chế đã có sẵn ở ReviewVideoService#deliverToClass (V69): "giao
        // lại = 1 lượt MỚI" — hủy mọi bản giao ACTIVE cũ CÙNG buổi nguồn trước khi tạo bản giao mới
        // (V128: chỉ còn "cùng buổi nguồn" — xem ghi chú ở activeFromSameSession).
        activeFromSameSession.forEach(this::cancelAssignment);

        ExerciseAssignment assignment;
        try {
            assignment = requiresNewTransactionTemplate.execute(status -> {
                ExerciseAssignment a = new ExerciseAssignment();
                a.setExercise(exercise);
                a.setSchoolClass(schoolClass);
                a.setAssignedBy(actor);
                a.setDueAt(finalDueAt);
                a.setLateSubmissionAllowed(lateSubmissionAllowed);
                a.setSourceClassSession(sourceClassSession);
                return exerciseAssignmentRepository.saveAndFlush(a);
            });
        } catch (DataIntegrityViolationException e) {
            // Race condition (V71) — xem Javadoc ReviewVideoService#deliverToClass. Đọc lại bản ghi đã
            // thắng, KHÔNG tạo mới/không báo lại. V128: lọc thêm theo đúng buổi nguồn, tránh vô tình
            // khớp nhầm bản giao (Bài, lớp, dueAt trùng ngẫu nhiên) của 1 buổi Nhận xét khác.
            return exerciseAssignmentRepository
                    .findByExerciseIdAndSchoolClassIdAndStatus(exerciseId, classId, ExerciseAssignment.Status.ACTIVE)
                    .stream()
                    .filter(a -> java.util.Objects.equals(a.getSourceClassSession() == null ? null : a.getSourceClassSession().getId(), sourceSessionId))
                    .filter(a -> sameDueAt(a.getDueAt(), finalDueAt)).findFirst()
                    .orElseThrow(() -> e);
        }

        exercise.setStatus(Exercise.Status.PUBLISHED);
        exerciseRepository.save(exercise);

        if (notify) {
            notifyAssignedStudents(schoolClass, exercise, assignment);
        }
        return assignment;
    }

    /**
     * So 2 due_at theo INSTANT thực (isEqual), không so cả offset — TIMESTAMPTZ round-trip qua
     * JDBC trả về offset UTC "Z" trong khi OffsetDateTime.now() ở tầng gọi mang offset hệ thống
     * (VD "+07:00"); Objects.equals() coi 2 giá trị cùng 1 thời điểm nhưng khác offset là KHÁC
     * nhau, khiến sameSession không bao giờ khớp dù buổi trùng nhau.
     */
    private static boolean sameDueAt(OffsetDateTime a, OffsetDateTime b) {
        if (a == null || b == null) {
            return a == b;
        }
        return a.isEqual(b);
    }

    /** Hủy 1 bản giao (VD Giáo viên đổi lựa chọn "BTVN buổi sau" ở Nhận xét khi comment còn DRAFT — V65). */
    @Transactional
    public void cancelAssignment(ExerciseAssignment assignment) {
        assignment.setStatus(ExerciseAssignment.Status.CANCELLED);
        exerciseAssignmentRepository.save(assignment);
    }

    /**
     * V165 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-07) — bật/tắt lại "Cho phép nộp
     * bài muộn" cho 1 bản giao ĐÃ tạo (kể cả đã quá hạn) — trả lời nhu cầu "lỡ ban đầu không cho nộp
     * muộn mà học sinh chưa xong thì sao", gọi từ trang "Xem chi tiết" BTVN (Thống kê BTVN) Giáo viên
     * đang xem, không cần tạo lại bản giao từ đầu.
     *
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-13 — thêm tham số
     * {@code lateSubmissionDeadline} (hạn chót nộp muộn cụ thể, NULL = không giới hạn) — chỉ áp dụng
     * khi lateSubmissionAllowed=true, ép NULL nếu không (tránh lưu 1 hạn "mồ côi" không còn ý nghĩa gì
     * khi đã tắt cho nộp muộn). Phải sau dueAt nếu dueAt có giá trị — hạn nộp muộn đứng TRƯỚC hạn gốc
     * không có ý nghĩa gì. Kiểu {@link LocalDateTime} (không offset, mirror
     * {@code StudentCommentService#resolveDueAt}) — tự quy đổi theo múi giờ ứng dụng.
     */
    @Transactional
    public ExerciseAssignmentResponse updateLateSubmissionAllowed(Long assignmentId, boolean lateSubmissionAllowed,
                                                                     LocalDateTime lateSubmissionDeadline, Long actorUserId) {
        ExerciseAssignment assignment = exerciseAssignmentOrThrow(assignmentId);
        requireAssignedTeacher(assignment.getSchoolClass().getId(), actorUserId);
        OffsetDateTime effectiveDeadline = lateSubmissionAllowed && lateSubmissionDeadline != null
                ? lateSubmissionDeadline.atZone(APP_ZONE).toOffsetDateTime() : null;
        if (effectiveDeadline != null && assignment.getDueAt() != null && !effectiveDeadline.isAfter(assignment.getDueAt())) {
            throw new IllegalArgumentException("Hạn nộp muộn phải sau hạn nộp gốc (" + assignment.getDueAt() + ").");
        }
        assignment.setLateSubmissionAllowed(lateSubmissionAllowed);
        assignment.setLateSubmissionDeadline(effectiveDeadline);
        assignment = exerciseAssignmentRepository.save(assignment);
        return toResponse(assignment);
    }

    // ===================== Helpers =====================

    private void notifyAssignedStudents(SchoolClass schoolClass, Exercise exercise, ExerciseAssignment assignment) {
        List<ClassEnrollment> enrollments = classEnrollmentRepository
                .findBySchoolClassIdAndStatus(schoolClass.getId(), ClassEnrollment.Status.ACTIVE);
        String title = "Bài kiểm tra mới được giao";
        String content = "Đề \"" + exercise.getTitle() + "\" đã được giao cho lớp " + schoolClass.getName() + ".";
        Map<String, Object> metadata = new LinkedHashMap<>();
        metadata.put("assignmentLabel", "Đề \"" + exercise.getTitle() + "\"");
        metadata.put("className", schoolClass.getName());
        metadata.put("dueAt", assignment.getDueAt());
        for (ClassEnrollment enrollment : enrollments) {
            notificationService.notify(enrollment.getStudent().getUser().getId(),
                    Notification.NotificationType.OTHER, title, content,
                    metadata, "EXERCISE_ASSIGNMENT", assignment.getId(),
                    Notification.Priority.NORMAL, null);
        }
    }

    /** Quyền lms.exam.manage (V107) vượt rào — quản trị viên thao tác Bài của lớp bất kỳ, không cần được phân công dạy. */
    private void requireAssignedTeacher(Long classId, Long actorUserId) {
        if (permissionEvaluationService.hasPermission(actorUserId, PERM_EXAM_MANAGE)) {
            return;
        }
        if (!classTeacherRepository.existsBySchoolClassIdAndTeacherIdAndAssignedToIsNull(classId, actorUserId)) {
            throw new NotAssignedTeacherForClassException(
                    "error.notAssignedTeacherForClass.default", new Object[]{}, "Bạn không được phân công giảng dạy lớp này.");
        }
    }

    /**
     * Actor không phải học sinh (GV/Staff — đã qua @PreAuthorize
     * lms.exercise.x / lms.question-bank.x ở phần lệnh khác) luôn xem
     * được; HS chỉ xem Bài mình được phép làm.
     *
     * Kho đề (bổ sung ngoài SDD gốc, đã xác nhận với người dùng
     * 2026-07-30): bỏ nhánh rẽ theo exerciseType — MỌI loại đề (kể cả
     * SELF_PRACTICE/MOCK_TEST/SKILL_PRACTICE) giờ đều cần có
     * ExerciseAssignment ACTIVE khớp lớp đang học, không còn "mở tự do
     * sau khi Publish" (mirror ReviewVideoService#requireStudentCanViewSet
     * đã làm vậy cho CONNECTION/REFLEX từ V65).
     */
    private void requireCanViewExercise(Exercise exercise, Long actorUserId) {
        var student = studentRepository.findByUserId(actorUserId);
        if (student.isEmpty()) {
            return; // staff/teacher/admin — không hạn chế thêm ở đây
        }
        if (exercise.getStatus() != Exercise.Status.PUBLISHED) {
            throw new ResourceNotFoundException("error.exercise.notFoundById",
                    new Object[]{exercise.getId()}, "Không tìm thấy đề id=" + exercise.getId());
        }
        // Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-06: chấp nhận CẢ ACTIVE lẫn
        // COMPLETED (không chỉ ACTIVE) — mirror ExerciseAttemptService#listMyAssignedExercises (V92).
        // Trước đây học sinh ĐÃ ĐẠT (bản giao tự đóng COMPLETED, xem applyPassOutcome) bị chặn xem lại
        // chính đề mình vừa làm/xem đáp án, dù danh sách BTVN vẫn hiện đúng bài đó.
        boolean hasVisibleAssignment = classEnrollmentRepository.findByStudentId(student.get().getId()).stream()
                .filter(e -> e.getStatus() == ClassEnrollment.Status.ACTIVE)
                .anyMatch(e -> !exerciseAssignmentRepository.findByExerciseIdAndSchoolClassIdAndStatus(
                        exercise.getId(), e.getSchoolClass().getId(), ExerciseAssignment.Status.ACTIVE).isEmpty()
                        || !exerciseAssignmentRepository.findByExerciseIdAndSchoolClassIdAndStatus(
                        exercise.getId(), e.getSchoolClass().getId(), ExerciseAssignment.Status.COMPLETED).isEmpty());
        if (!hasVisibleAssignment) {
            throw new ResourceNotFoundException("error.exercise.notFoundById",
                    new Object[]{exercise.getId()}, "Không tìm thấy đề id=" + exercise.getId());
        }
    }

    private User getUserOrThrow(Long id) {
        return userRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("error.exercise.userNotFound",
                        new Object[]{id}, "Không tìm thấy tài khoản id=" + id));
    }

    /** V87 — không lộ Đề đã "xóa" (deleted_at), cùng pattern ExamService#getExamOrThrow. */
    private Exam examOrThrow(Long id) {
        return examRepository.findByIdAndDeletedAtIsNull(id)
                .orElseThrow(() -> new ResourceNotFoundException("error.exercise.examNotFound",
                        new Object[]{id}, "Không tìm thấy Đề id=" + id));
    }

    private CurriculumSubject curriculumSubjectOrThrow(Long id) {
        return curriculumSubjectRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("error.exercise.subjectNotFound",
                        new Object[]{id}, "Không tìm thấy học phần id=" + id));
    }

    private SchoolClass getClassOrThrow(Long id) {
        return schoolClassRepository.findByIdAndDeletedAtIsNull(id)
                .orElseThrow(() -> new ResourceNotFoundException("error.exercise.classNotFound",
                        new Object[]{id}, "Không tìm thấy lớp học id=" + id));
    }

    private Exercise getExerciseOrThrow(Long id) {
        return exerciseRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("error.exercise.notFoundById",
                        new Object[]{id}, "Không tìm thấy đề id=" + id));
    }

    private ExerciseAssignment exerciseAssignmentOrThrow(Long id) {
        return exerciseAssignmentRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("error.exercise.assignmentNotFound",
                        new Object[]{id}, "Không tìm thấy bản giao id=" + id));
    }

    private ExerciseResponse toResponse(Exercise e, List<ExerciseQuestion> questions) {
        boolean hasEssayOrSpeaking = questions.stream().anyMatch(eq ->
                eq.getQuestion().getQuestionType() == Question.QuestionType.ESSAY
                        || eq.getQuestion().getQuestionType() == Question.QuestionType.SPEAKING);
        return new ExerciseResponse(
                e.getId(), e.getUuid(), e.getCode(), e.getTitle(),
                e.getExam().getId(), e.getExam().getCode(), e.getExam().getTitle(), e.getExam().getTeacherType().name(),
                e.getSubject() == null ? null : e.getSubject().getId(),
                e.getExerciseType().name(), e.getSkillCategory() == null ? null : e.getSkillCategory().name(),
                e.getTotalPoints(), e.getTimeLimitMinutes(), e.isAllowRetake(),
                e.getMaxAttempts(), e.isShowCorrectAnswers(), e.getPassThresholdPercent(), e.getStatus().name(),
                e.getCreatedBy().getId(), hasEssayOrSpeaking,
                e.getExam().getSubTopic() == null ? null : e.getExam().getSubTopic().getUnit().getTitle(),
                e.getExam().getSubTopic() == null ? null : e.getExam().getSubTopic().getTitle(),
                e.isForcedListening(), e.getTapescriptFirstUnlockAttempts(), e.getTapescriptUnlockStep());
    }

    private ExerciseQuestionResponse toResponse(ExerciseQuestion eq) {
        Question question = eq.getQuestion();
        List<QuestionChoice> rawChoices = CHOICE_BASED_TYPES.contains(question.getQuestionType())
                ? questionChoiceRepository.findByQuestionIdOrderByDisplayOrder(question.getId())
                : List.of();
        List<ExerciseQuestionChoiceResponse> choices = rawChoices.stream().map(this::toChoiceResponse).toList();
        // Sửa lại 2026-11-15 (đã xác nhận với người dùng, đi kèm việc bỏ trừ điểm chọn thừa ở
        // ExerciseAttemptService#multipleAnswerPartialScore) — lộ SỐ LƯỢNG đáp án đúng (KHÔNG lộ
        // DANH TÍNH, choices[] vẫn không kèm is_correct như trước) để FE giới hạn số ô được tick, mirror
        // đúng ràng buộc "số ô trả lời cố định" của đề giấy IELTS thật (xem Javadoc saveAnswer).
        Integer multipleAnswerRequiredCount = question.getQuestionType() == Question.QuestionType.MULTIPLE_ANSWER
                ? (int) rawChoices.stream().filter(QuestionChoice::isCorrect).count()
                : null;
        // Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-06: referencePassage của câu Nghe
        // (skill=LISTENING) là transcript/đáp án gợi ý — trước đây trả không điều kiện ở đây khiến học
        // sinh đọc được ngay qua DevTools/Network dù FE chưa render ra UI. Giờ chỉ lộ qua endpoint
        // GET /api/attempts/{id}/listening-hint sau khi đã nghe hết đủ số lần cấu hình (xem
        // ListeningHintService). Giữ nguyên hành vi cũ cho câu KHÔNG phải LISTENING (VD đoạn văn Đọc
        // hiểu — Lưới cần hiện ngay, không phải đáp án).
        String referencePassage = question.getSkill() == Question.Skill.LISTENING ? null : question.getReferencePassage();
        return new ExerciseQuestionResponse(
                eq.getId(), eq.getExercise().getId(), question.getId(),
                question.getQuestionType().name(), question.getContent(),
                eq.getDisplayOrder(), eq.getPoints(), choices,
                question.getSkill() == null ? null : question.getSkill().name(),
                question.getAudioUrl(), referencePassage,
                shuffledStructuredContent(question), question.getGroupKey(), question.getImageUrl(),
                eq.getSection() == null ? null : eq.getSection().getId(), question.getDisplayNumberLabel(),
                multipleAnswerRequiredCount, eq.getPartLabel());
    }

    /**
     * V85 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-04) — QUAN TRỌNG: Question.
     * structuredContent của WORD_BANK/SENTENCE_BUILDING lưu ĐÚNG thứ tự đáp án (chính là đáp án
     * đúng). Endpoint này (GET /api/exercises/{id}/questions) là endpoint HỌC SINH gọi để làm bài
     * (TakeExerciseModal) — TUYỆT ĐỐI không được trả nguyên thứ tự gốc, dù UI có tự xáo trộn hiển thị
     * (network response vẫn lộ qua devtools). Trả về bản sao đã xáo trộn ngẫu nhiên mỗi lần gọi —
     * word bank/khối câu chỉ cần lộ TẬP hợp từ, không lộ thứ tự đúng. Cùng nguyên tắc với choices ở
     * trên (không kèm isCorrect) — xem Javadoc ExerciseQuestionResponse.
     */
    private Map<String, Object> shuffledStructuredContent(Question question) {
        Map<String, Object> raw = question.getStructuredContent();
        if (raw == null) {
            return null;
        }
        Map<String, Object> shuffled = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : raw.entrySet()) {
            // "chunkOrder" (bổ sung 2026-10-21, đã xác nhận với người dùng) KHÔNG được xáo trộn — đây là
            // thứ tự XÁO TRỘN CỐ ĐỊNH do GV tự soạn sẵn (từ cột "Nội dung" của SAP_XEP_CAU, xem
            // QuestionImportService), không phải thứ tự đáp án đúng nên không có gì để lộ — xáo trộn thêm
            // ở đây sẽ phá mất yêu cầu hiện đúng thứ tự GV đã soạn.
            if (entry.getValue() instanceof List<?> list && !"chunkOrder".equals(entry.getKey())) {
                List<Object> copy = new ArrayList<>(list);
                Collections.shuffle(copy);
                shuffled.put(entry.getKey(), copy);
            } else {
                shuffled.put(entry.getKey(), entry.getValue());
            }
        }
        return shuffled;
    }

    /** Map phương án cho HS chọn — KHÔNG lộ is_correct (xem ExerciseQuestionChoiceResponse). */
    private ExerciseQuestionChoiceResponse toChoiceResponse(QuestionChoice c) {
        return new ExerciseQuestionChoiceResponse(c.getId(), c.getChoiceLabel(), c.getContent(), c.getImageUrl(), c.getDisplayOrder());
    }

    private ExerciseAssignmentResponse toResponse(ExerciseAssignment a) {
        return new ExerciseAssignmentResponse(
                a.getId(), a.getUuid(), a.getExercise().getId(), a.getExercise().getTitle(), a.getExercise().getCode(),
                a.getSchoolClass().getId(), a.getAssignedBy().getId(),
                a.getAvailableFrom(), a.getDueAt(), a.isLateSubmissionAllowed(), a.getLateSubmissionDeadline(), a.getLatePenaltyPercent(),
                a.getTargetStudentIds(), a.getStatus().name());
    }
}
