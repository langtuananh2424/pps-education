package vn.com.pps.education.lms.controller;

import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import vn.com.pps.education.lms.dto.CkeConversionRepairReport;
import vn.com.pps.education.lms.dto.FillInBlankGroupMigrationReport;
import vn.com.pps.education.lms.dto.GridGroupUngroupReport;
import vn.com.pps.education.lms.dto.LegacyQuestionCkeConversionReport;
import vn.com.pps.education.lms.dto.SentenceBuildingChunkOrderBackfillReport;
import vn.com.pps.education.lms.service.CkeConversionRepairer;
import vn.com.pps.education.lms.service.ExerciseService;
import vn.com.pps.education.lms.service.GridGroupUngrouper;
import vn.com.pps.education.lms.service.LegacyQuestionCkeConverter;
import vn.com.pps.education.lms.service.QuestionBankMigrationService;
import vn.com.pps.education.lms.service.SentenceBuildingChunkOrderBackfiller;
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
    private final LegacyQuestionCkeConverter legacyQuestionCkeConverter;
    private final GridGroupUngrouper gridGroupUngrouper;
    private final CkeConversionRepairer ckeConversionRepairer;
    private final SentenceBuildingChunkOrderBackfiller sentenceBuildingChunkOrderBackfiller;

    public QuestionBankMigrationController(QuestionBankMigrationService questionBankMigrationService,
                                            ExerciseService exerciseService,
                                            LegacyQuestionCkeConverter legacyQuestionCkeConverter,
                                            GridGroupUngrouper gridGroupUngrouper,
                                            CkeConversionRepairer ckeConversionRepairer,
                                            SentenceBuildingChunkOrderBackfiller sentenceBuildingChunkOrderBackfiller) {
        this.questionBankMigrationService = questionBankMigrationService;
        this.exerciseService = exerciseService;
        this.legacyQuestionCkeConverter = legacyQuestionCkeConverter;
        this.gridGroupUngrouper = gridGroupUngrouper;
        this.ckeConversionRepairer = ckeConversionRepairer;
        this.sentenceBuildingChunkOrderBackfiller = sentenceBuildingChunkOrderBackfiller;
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

    /**
     * Bổ sung 2026-11-28, đã xác nhận với người dùng — endpoint TẠM THỜI (chạy tay, không lộ ra sidebar)
     * chuyển đổi hàng loạt câu hỏi CŨ (chữ thường) sang CKE, xem Javadoc {@link LegacyQuestionCkeConverter}.
     * BẮT BUỘC gọi {@code dryRun=true} trước, đối chiếu báo cáo, rồi mới gọi {@code dryRun=false} —
     * KHÔNG có cơ chế hoàn tác tự động (sửa content tại chỗ, không archive câu cũ).
     */
    @PostMapping("/api/admin/questions/convert-legacy-to-cke")
    public ResponseEntity<LegacyQuestionCkeConversionReport> convertLegacyQuestionsToCke(
            @RequestParam(defaultValue = "true") boolean dryRun,
            @RequestParam(required = false) Long curriculumId,
            @AuthenticationPrincipal AuthenticatedUser actor) {
        return ResponseEntity.ok(legacyQuestionCkeConverter.convertLegacyQuestionsToCke(dryRun, curriculumId, actor.userId()));
    }

    /**
     * Bổ sung 2026-11-28, đã xác nhận với người dùng — endpoint TẠM THỜI (chạy tay, không lộ ra sidebar)
     * bỏ {@code group_key} của các group "Bảng lưới" (grid-, luôn MULTIPLE_CHOICE) để từng câu con mở
     * được CKE như câu đơn, xem Javadoc {@link GridGroupUngrouper}. BẮT BUỘC gọi {@code dryRun=true}
     * trước — không có cơ chế hoàn tác tự động (chỉ null groupKey, không archive/tạo câu mới, nhưng vẫn
     * nên đối chiếu báo cáo trước khi chạy thật).
     */
    @PostMapping("/api/admin/questions/ungroup-grid-questions")
    public ResponseEntity<GridGroupUngroupReport> ungroupGridQuestions(
            @RequestParam(defaultValue = "true") boolean dryRun,
            @RequestParam(required = false) Long curriculumId) {
        return ResponseEntity.ok(gridGroupUngrouper.ungroupGridQuestions(dryRun, curriculumId));
    }

    /**
     * Fix bug thật 2026-11-28, đã xác nhận với người dùng qua ảnh chụp — endpoint TẠM THỜI sửa lại các
     * câu đã bị {@code convert-legacy-to-cke} BẢN CŨ (có bug, đã fix) lưu nhầm widget `.q-choice-group`/
     * `.q-chunk` vào content, xem Javadoc {@link CkeConversionRepairer}. BẮT BUỘC gọi
     * {@code dryRun=true} trước — không có cơ chế hoàn tác tự động.
     */
    @PostMapping("/api/admin/questions/repair-badly-converted-cke")
    public ResponseEntity<CkeConversionRepairReport> repairBadlyConvertedCke(
            @RequestParam(defaultValue = "true") boolean dryRun) {
        return ResponseEntity.ok(ckeConversionRepairer.repairBadlyConvertedChoiceAndChunkQuestions(dryRun));
    }

    /**
     * Bổ sung 2026-11-28, đã xác nhận với người dùng qua ảnh chụp — endpoint TẠM THỜI backfill
     * {@code structuredContent.chunkOrder} cho câu SENTENCE_BUILDING cũ (import trước khi có cơ chế
     * này, hiện khối từ random mỗi lần thay vì giữ đúng thứ tự xáo trộn GV liệt kê sẵn trong đề), xem
     * Javadoc {@link SentenceBuildingChunkOrderBackfiller}.
     */
    @PostMapping("/api/admin/questions/backfill-sentence-building-chunk-order")
    public ResponseEntity<SentenceBuildingChunkOrderBackfillReport> backfillSentenceBuildingChunkOrder(
            @RequestParam(defaultValue = "true") boolean dryRun) {
        return ResponseEntity.ok(sentenceBuildingChunkOrderBackfiller.backfillChunkOrder(dryRun));
    }
}
