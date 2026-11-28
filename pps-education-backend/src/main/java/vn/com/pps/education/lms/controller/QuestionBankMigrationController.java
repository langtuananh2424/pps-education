package vn.com.pps.education.lms.controller;

import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import vn.com.pps.education.lms.dto.FillInBlankGroupMigrationReport;
import vn.com.pps.education.lms.service.ExerciseService;
import vn.com.pps.education.lms.service.QuestionBankMigrationService;
import vn.com.pps.education.security.AuthenticatedUser;

import java.util.Map;

/**
 * Bổ sung 2026-11-18, đã xác nhận với người dùng — endpoint TẠM THỜI (chạy tay 1-2 lần rồi có thể xoá,
 * KHÔNG lộ ra sidebar/menu GV) để gộp N câu FILL_IN_BLANK rời cùng groupKey cũ (dạng "DIEN_TU_NHOM")
 * thành 1 câu WORD_BANK mở sửa được bằng CKE — xem Javadoc {@link QuestionBankMigrationService}. Gate
 * bằng {@code system.settings.manage} (mirror {@code SpeakingAiGradingTestController}) — chỉ Admin hệ
 * thống gọi được, mỗi môi trường (local/staging/production) phải tự gọi riêng (xem plan migration —
 * 3 DB hoàn toàn tách biệt, không có dữ liệu/số liệu chung giữa các môi trường).
 *
 * BẮT BUỘC gọi {@code dryRun=true} trước, đối chiếu báo cáo, rồi mới gọi {@code dryRun=false} — việc
 * đổi exercise_questions sang câu gộp KHÔNG có cơ chế hoàn tác tự động (câu cũ chỉ ARCHIVE, không xoá,
 * nhưng exercise_questions đã đổi thì phải tự sửa tay nếu phát hiện sai).
 *
 * {@code curriculumId} (bổ sung 2026-11-28, đã xác nhận với người dùng — sửa lại từ
 * {@code questionBankId} ban đầu: phát hiện mỗi Ngân hàng câu hỏi chỉ ứng với 1 LESSON, không phải cả
 * khối/sách, nên lọc theo đó không phủ hết được 1 khối trong 1 lần gọi) — tuỳ chọn, lọc chạy CHỈ cho
 * 1 khối/chương trình mỗi lần, khớp đúng quy trình rà soát từng sách/unit đã thống nhất, thay vì chạy
 * toàn hệ thống 1 lần (vẫn làm được nếu bỏ trống tham số, dùng cho local/test).
 */
@RestController
@PreAuthorize("hasPermission(null, 'system.settings.manage')")
public class QuestionBankMigrationController {

    private final QuestionBankMigrationService questionBankMigrationService;
    private final ExerciseService exerciseService;

    public QuestionBankMigrationController(QuestionBankMigrationService questionBankMigrationService,
                                            ExerciseService exerciseService) {
        this.questionBankMigrationService = questionBankMigrationService;
        this.exerciseService = exerciseService;
    }

    @PostMapping("/api/admin/questions/migrate-fill-in-blank-groups")
    public ResponseEntity<FillInBlankGroupMigrationReport> migrateFillInBlankGroups(
            @RequestParam(defaultValue = "true") boolean dryRun,
            @RequestParam(required = false) Long curriculumId,
            @AuthenticationPrincipal AuthenticatedUser actor) {
        return ResponseEntity.ok(questionBankMigrationService.migrateFillInBlankGroupsToWordBank(dryRun, curriculumId, actor.userId()));
    }

    /**
     * Sửa dữ liệu 1 lần (2026-11-18, đã xác nhận với người dùng) — xem Javadoc
     * {@link ExerciseService#compactAllExerciseQuestionDisplayOrders}. Chỉ cần gọi 1 lần SAU KHI đã
     * chạy {@code migrate-fill-in-blank-groups?dryRun=false} trên mỗi môi trường (local/staging/
     * production) — các lần chạy migration SAU ngày sửa bug này không còn tạo ra khoảng hở nữa.
     */
    @PostMapping("/api/admin/questions/compact-exercise-question-display-order")
    public ResponseEntity<Map<String, Integer>> compactDisplayOrder() {
        int fixedCount = exerciseService.compactAllExerciseQuestionDisplayOrders();
        return ResponseEntity.ok(Map.of("exercisesFixed", fixedCount));
    }
}
