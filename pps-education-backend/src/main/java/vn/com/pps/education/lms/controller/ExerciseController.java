package vn.com.pps.education.lms.controller;

import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import vn.com.pps.education.lms.dto.AddExerciseQuestionRequest;
import vn.com.pps.education.lms.dto.AssignExerciseQuestionsToPartRequest;
import vn.com.pps.education.lms.dto.CreateExerciseRequest;
import vn.com.pps.education.lms.dto.ExerciseAssignmentResponse;
import vn.com.pps.education.lms.dto.ExerciseQuestionResponse;
import vn.com.pps.education.lms.dto.ExerciseResponse;
import vn.com.pps.education.lms.dto.MergeQuestionsIntoMultipartGroupRequest;
import vn.com.pps.education.lms.dto.MergeWordBankQuestionsRequest;
import vn.com.pps.education.lms.dto.QuestionResponse;
import vn.com.pps.education.lms.dto.RemoveExerciseQuestionsRequest;
import vn.com.pps.education.lms.dto.UpdateExerciseQuestionPointsRequest;
import vn.com.pps.education.lms.dto.UpdateExerciseRequest;
import vn.com.pps.education.lms.dto.UpdateLateSubmissionAllowedRequest;
import vn.com.pps.education.security.AuthenticatedUser;
import vn.com.pps.education.lms.service.ExerciseService;

import java.util.List;

/** UC-40: Soạn & giao đề kiểm tra (FR-LMS-10) — phần lắp đề/giao đề, xem Javadoc ExerciseService. */
@RestController
public class ExerciseController {

    private final ExerciseService exerciseService;

    public ExerciseController(ExerciseService exerciseService) {
        this.exerciseService = exerciseService;
    }

    @PreAuthorize("hasPermission(null, 'lms.exercise.create')")
    @PostMapping("/api/exercises")
    public ResponseEntity<ExerciseResponse> createExercise(@Valid @RequestBody CreateExerciseRequest request,
                                                             @AuthenticationPrincipal AuthenticatedUser actor) {
        return ResponseEntity.ok(exerciseService.createExercise(request, actor.userId()));
    }

    @GetMapping("/api/exercises/{id}")
    public ResponseEntity<ExerciseResponse> getExercise(@PathVariable Long id,
                                                          @AuthenticationPrincipal AuthenticatedUser actor) {
        return ResponseEntity.ok(exerciseService.getExercise(id, actor.userId()));
    }

    @PreAuthorize("hasPermission(null, 'lms.exercise.update')")
    @PutMapping("/api/exercises/{id}")
    public ResponseEntity<ExerciseResponse> updateExercise(@PathVariable Long id, @Valid @RequestBody UpdateExerciseRequest request,
                                                             @AuthenticationPrincipal AuthenticatedUser actor) {
        return ResponseEntity.ok(exerciseService.updateExercise(id, request, actor.userId()));
    }

    /** V87 — "Xóa Bài" (lưu trữ, status=ARCHIVED) — xem Javadoc ExerciseService#deleteExercise. */
    @PreAuthorize("hasPermission(null, 'lms.exercise.update')")
    @DeleteMapping("/api/exercises/{id}")
    public ResponseEntity<Void> deleteExercise(@PathVariable Long id, @AuthenticationPrincipal AuthenticatedUser actor) {
        exerciseService.deleteExercise(id, actor.userId());
        return ResponseEntity.noContent().build();
    }

    @PreAuthorize("hasPermission(null, 'lms.exercise.update')")
    @PostMapping("/api/exercises/{id}/questions")
    public ResponseEntity<ExerciseQuestionResponse> addQuestion(@PathVariable Long id,
                                                                  @Valid @RequestBody AddExerciseQuestionRequest request,
                                                                  @AuthenticationPrincipal AuthenticatedUser actor) {
        return ResponseEntity.ok(exerciseService.addQuestion(id, request, actor.userId()));
    }

    @GetMapping("/api/exercises/{id}/questions")
    public ResponseEntity<List<ExerciseQuestionResponse>> listQuestions(@PathVariable Long id,
                                                                          @AuthenticationPrincipal AuthenticatedUser actor) {
        return ResponseEntity.ok(exerciseService.listQuestions(id, actor.userId()));
    }

    /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-08-18 — sửa điểm 1 câu hỏi đã gắn vào Bài, chỉ khi còn DRAFT. */
    @PreAuthorize("hasPermission(null, 'lms.exercise.update')")
    @PutMapping("/api/exercises/{id}/questions/{exerciseQuestionId}/points")
    public ResponseEntity<ExerciseQuestionResponse> updateQuestionPoints(@PathVariable Long id,
                                                                          @PathVariable Long exerciseQuestionId,
                                                                          @Valid @RequestBody UpdateExerciseQuestionPointsRequest request,
                                                                          @AuthenticationPrincipal AuthenticatedUser actor) {
        return ResponseEntity.ok(exerciseService.updateQuestionPoints(id, exerciseQuestionId, request, actor.userId()));
    }

    /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — gán/gỡ nhãn "Phần A/B..." cho N câu đã chọn, không giới hạn theo trạng thái Bài. */
    @PreAuthorize("hasPermission(null, 'lms.exercise.update')")
    @PutMapping("/api/exercises/{id}/questions/part-label")
    public ResponseEntity<List<ExerciseQuestionResponse>> assignQuestionsToPart(@PathVariable Long id,
                                                                                 @Valid @RequestBody AssignExerciseQuestionsToPartRequest request,
                                                                                 @AuthenticationPrincipal AuthenticatedUser actor) {
        return ResponseEntity.ok(exerciseService.assignQuestionsToPart(id, request, actor.userId()));
    }

    /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — tách 1 câu WORD_BANK đã gộp nhiều ô thành lại N câu riêng, xem Javadoc ExerciseService#splitMergedWordBankQuestion. */
    @PreAuthorize("hasPermission(null, 'lms.exercise.update')")
    @PostMapping("/api/exercises/{id}/questions/{exerciseQuestionId}/split-word-bank")
    public ResponseEntity<List<QuestionResponse>> splitMergedWordBankQuestion(@PathVariable Long id,
                                                                               @PathVariable Long exerciseQuestionId,
                                                                               @AuthenticationPrincipal AuthenticatedUser actor) {
        return ResponseEntity.ok(exerciseService.splitMergedWordBankQuestion(id, exerciseQuestionId, actor.userId()));
    }

    /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — gộp N câu WORD_BANK 1-ô đã chọn thành 1 câu, xem Javadoc ExerciseService#mergeWordBankQuestionsIntoOne. */
    @PreAuthorize("hasPermission(null, 'lms.exercise.update')")
    @PostMapping("/api/exercises/{id}/questions/merge-word-bank")
    public ResponseEntity<QuestionResponse> mergeWordBankQuestionsIntoOne(@PathVariable Long id,
                                                                           @Valid @RequestBody MergeWordBankQuestionsRequest request,
                                                                           @AuthenticationPrincipal AuthenticatedUser actor) {
        return ResponseEntity.ok(exerciseService.mergeWordBankQuestionsIntoOne(id, request.exerciseQuestionIds(), actor.userId()));
    }

    /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-07-31 — gỡ câu hỏi khỏi Bài, chỉ khi còn DRAFT. */
    @PreAuthorize("hasPermission(null, 'lms.exercise.update')")
    @DeleteMapping("/api/exercises/{id}/questions/{exerciseQuestionId}")
    public ResponseEntity<Void> removeQuestion(@PathVariable Long id,
                                                @PathVariable Long exerciseQuestionId,
                                                @AuthenticationPrincipal AuthenticatedUser actor) {
        exerciseService.removeQuestion(id, exerciseQuestionId, actor.userId());
        return ResponseEntity.noContent().build();
    }

    /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-10-19 — gỡ nhiều câu hỏi khỏi Bài cùng lúc, chỉ khi còn DRAFT. */
    @PreAuthorize("hasPermission(null, 'lms.exercise.update')")
    @DeleteMapping("/api/exercises/{id}/questions")
    public ResponseEntity<Void> removeQuestions(@PathVariable Long id,
                                                 @Valid @RequestBody RemoveExerciseQuestionsRequest request,
                                                 @AuthenticationPrincipal AuthenticatedUser actor) {
        exerciseService.removeQuestions(id, request.exerciseQuestionIds(), actor.userId());
        return ResponseEntity.noContent().build();
    }

    /** Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-17 — gộp N câu đứng riêng thành 1 nhóm "bài nhiều phần" để dùng "Sửa cả khung", chỉ khi còn DRAFT. */
    @PreAuthorize("hasPermission(null, 'lms.exercise.update')")
    @PostMapping("/api/exercises/{id}/questions/merge-multipart")
    public ResponseEntity<List<QuestionResponse>> mergeQuestionsIntoMultipartGroup(@PathVariable Long id,
                                                                                     @Valid @RequestBody MergeQuestionsIntoMultipartGroupRequest request,
                                                                                     @AuthenticationPrincipal AuthenticatedUser actor) {
        return ResponseEntity.ok(exerciseService.mergeQuestionsIntoMultipartGroup(id, request.questionIds(), actor.userId()));
    }

    /**
     * Fix bug thật 2026-11-18, đã xác nhận với người dùng — thay cho việc FE tự gỡ N câu cũ + gắn M
     * câu mới bằng nhiều lệnh gọi rời rạc (dễ kẹt dở dang khi 1 lệnh giữa chừng lỗi), gọi 1 lần endpoint
     * này NGAY SAU KHI "Sửa cả khung" lưu nội dung thành công — tự atomic gỡ + gắn lại ĐÚNG N câu ACTIVE
     * hiện có của groupKey, không cần FE truyền exerciseQuestionId nào. Xem Javadoc
     * ExerciseService#reattachMultipartGroupQuestions.
     */
    @PreAuthorize("hasPermission(null, 'lms.exercise.update')")
    @PostMapping("/api/exercises/{id}/questions/groups/{groupKey}/reattach")
    public ResponseEntity<List<ExerciseQuestionResponse>> reattachMultipartGroupQuestions(
            @PathVariable Long id, @PathVariable String groupKey, @RequestBody List<Long> newQuestionIds,
            @AuthenticationPrincipal AuthenticatedUser actor) {
        return ResponseEntity.ok(exerciseService.reattachMultipartGroupQuestions(id, groupKey, newQuestionIds, actor.userId()));
    }

    @GetMapping("/api/classes/{classId}/exercises")
    public ResponseEntity<List<ExerciseAssignmentResponse>> listAssignmentsForClass(@PathVariable Long classId,
                                                                                      @AuthenticationPrincipal AuthenticatedUser actor) {
        return ResponseEntity.ok(exerciseService.listAssignmentsForClass(classId, actor.userId()));
    }

    /**
     * V165 (bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-09-07) — bật/tắt lại "Cho phép nộp
     * bài muộn" cho 1 bản giao ĐÃ tạo, gọi từ trang "Xem chi tiết" BTVN (Thống kê BTVN).
     */
    @PreAuthorize("hasPermission(null, 'lms.exercise.deadline.confirm')")
    @PutMapping("/api/exercise-assignments/{id}/late-submission-allowed")
    public ResponseEntity<ExerciseAssignmentResponse> updateLateSubmissionAllowed(@PathVariable Long id,
                                                                                    @Valid @RequestBody UpdateLateSubmissionAllowedRequest request,
                                                                                    @AuthenticationPrincipal AuthenticatedUser actor) {
        return ResponseEntity.ok(exerciseService.updateLateSubmissionAllowed(id, request.lateSubmissionAllowed(), request.lateSubmissionDeadline(), actor.userId()));
    }

    /** Kho đề — nguồn cho dropdown "BTVN buổi sau" ở Nhận xét học viên: Bài đã Publish, thuộc 1 Đề đã gán cho lớp. */
    @GetMapping("/api/classes/{classId}/exercises/published")
    public ResponseEntity<List<ExerciseResponse>> listPublishedForClass(@PathVariable Long classId,
                                                                          @AuthenticationPrincipal AuthenticatedUser actor) {
        return ResponseEntity.ok(exerciseService.listPublishedForClass(classId, actor.userId()));
    }

    /** V65 — Publish giờ chỉ đánh dấu đề "đủ điều kiện dùng làm nguồn", không còn giao lớp (xem Javadoc ExerciseService). */
    @PreAuthorize("hasPermission(null, 'lms.exercise.publish')")
    @PostMapping("/api/exercises/{id}/publish")
    public ResponseEntity<ExerciseResponse> publishExercise(@PathVariable Long id,
                                                              @AuthenticationPrincipal AuthenticatedUser actor) {
        return ResponseEntity.ok(exerciseService.publishExercise(id, actor.userId()));
    }

}
