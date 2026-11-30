package vn.com.pps.education.lms.repository;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import vn.com.pps.education.lms.domain.Question;

import java.util.List;

public interface QuestionRepository extends JpaRepository<Question, Long> {
    List<Question> findByQuestionBankIdAndStatus(Long questionBankId, Question.Status status);

    /**
     * Chống trùng câu hỏi trong cùng 1 ngân hàng — xem QuestionBankService#createQuestion. CHỈ so với
     * câu đang ACTIVE — câu đã ARCHIVED không tính, để không chặn nhầm luồng sửa hợp lệ khi câu hỏi đã
     * có student_answers (bắt buộc archive câu cũ + tạo câu mới thay thế, có thể trùng nội dung nếu chỉ
     * sửa đáp án chứ không sửa câu hỏi — xem QuestionBankService#updateQuestion/QuestionLockedException).
     */
    boolean existsByQuestionBankIdAndContentAndStatus(Long questionBankId, String content, Question.Status status);

    java.util.Optional<Question> findByIdAndQuestionBankId(Long id, Long questionBankId);

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-17 — "Sửa cả khung" (bài nhiều phần,
     * groupKey bắt đầu "multipart-"): lấy lại đúng N câu đã tạo cùng 1 lần Lưu để dựng lại HTML gốc.
     * Sắp theo `id` (không phải ExerciseQuestion.displayOrder — Question không biết Bài nào đang gắn
     * nó, 1 Question lý thuyết gắn được nhiều Exercise) — id tăng dần ĐÚNG thứ tự đã tạo trong
     * cùng 1 giao dịch multipart (xem ExamQuestionService#createCkeditorMultipartQuestions).
     */
    /**
     * Fix bug thật 2026-11-17 (đã xác nhận với người dùng qua ảnh chụp — "Sửa cả khung" mở lại lần 2
     * bị lặp nội dung) — PHẢI lọc `status = ACTIVE`: "Sửa cả khung" archive N câu cũ + tạo M câu mới
     * CÙNG 1 groupKey (xem ExamQuestionService#updateCkeditorMultipartQuestions), thiếu lọc status thì
     * lần mở sau lấy về CẢ câu đã archive LẪN câu mới, dựng lại thành tài liệu lặp — càng sửa càng lặp.
     */
    List<Question> findByQuestionBankIdAndGroupKeyAndStatusOrderByIdAsc(Long questionBankId, String groupKey, Question.Status status);

    /**
     * Bổ sung 2026-11-18, đã xác nhận với người dùng — migration 1 lần "gộp FILL_IN_BLANK nhóm cũ
     * (DIEN_TU_NHOM) sang WORD_BANK" (xem QuestionBankMigrationService). Lấy đúng N câu của 1 group để
     * dựng lại HTML gộp — không ràng buộc theo questionBankId vì method gọi theo groupKey đã xác định
     * sẵn (khác {@link #findByQuestionBankIdAndGroupKeyAndStatusOrderByIdAsc} vốn dùng khi đã biết bank
     * trước, ở đây đi NGƯỢC từ danh sách groupKey toàn hệ thống).
     */
    List<Question> findByQuestionTypeAndGroupKeyAndStatusOrderByIdAsc(Question.QuestionType questionType, String groupKey, Question.Status status);

    /**
     * Bổ sung 2026-11-18, đã xác nhận với người dùng — liệt kê toàn bộ groupKey còn thuộc diện migration
     * (xem QuestionBankMigrationService), theo đúng thứ tự tạo nhóm (groupKey FILL_IN_BLANK cũ luôn có
     * tiền tố timestamp tăng dần, nhưng sort theo MIN(id) cho chắc chắn đúng thứ tự tài liệu gốc).
     *
     * Bổ sung tham số `curriculumId` (2026-11-28, đã xác nhận với người dùng — sửa lại từ
     * `questionBankId` ban đầu: mỗi Ngân hàng câu hỏi ở đây chỉ ứng với 1 LESSON, không phải cả 1
     * khối/sách — lọc theo đúng `curriculum_id` mới phủ hết TOÀN BỘ Unit/Lesson của 1 khối/chương
     * trình trong 1 lần gọi) — cho phép chạy migration CHỈ cho ĐÚNG 1 khối thay vì toàn hệ thống cùng
     * lúc, giảm rủi ro khi chạy thật trên production. `null` = giữ hành vi cũ (toàn hệ thống).
     */
    @Query("""
            select q.groupKey from Question q
            where q.questionType = :questionType and q.groupKey is not null and q.status = :status
              and (:curriculumId is null or q.questionBank.curriculum.id = :curriculumId)
            group by q.groupKey
            order by min(q.id) asc
            """)
    List<String> findDistinctGroupKeysByQuestionTypeAndStatus(@Param("questionType") Question.QuestionType questionType,
                                                                @Param("status") Question.Status status,
                                                                @Param("curriculumId") Long curriculumId);

    /**
     * Bổ sung 2026-10-19 (đã xác nhận với người dùng khi review hiệu năng trang "Ngân hàng câu hỏi")
     * — trước đây FE tự load TOÀN BỘ câu hỏi của MỌI khung chương trình/MỌI ngân hàng rồi mới lọc/phân
     * trang phía client (xem QuestionBankPage.tsx cũ). Query này cho phép lọc + phân trang NGAY ở DB,
     * cùng điều kiện "chỉ bank legacy" với QuestionBankRepository#findLegacyByCurriculumId (loại bank
     * nội bộ của Exam). join fetch question_bank/curriculum để tránh N+1 khi map ra response theo trang.
     */
    @Query("""
            select q from Question q
            join fetch q.questionBank qb
            left join fetch qb.curriculum c
            where q.status = :status
              and not exists (select e.id from Exam e where e.questionBank = qb)
              and (:search is null or lower(q.content) like :search or cast(q.id as string) like :search)
              and (:questionType is null or q.questionType = :questionType)
              and (:difficulty is null or q.difficulty = :difficulty)
              and (:level is null or qb.level = :level)
            order by q.id desc
            """)
    Page<Question> searchLegacyQuestions(@Param("status") Question.Status status,
                                          @Param("search") String search,
                                          @Param("questionType") Question.QuestionType questionType,
                                          @Param("difficulty") Question.Difficulty difficulty,
                                          @Param("level") String level,
                                          Pageable pageable);

    /**
     * Bổ sung 2026-11-28, đã xác nhận với người dùng — ứng viên chuyển đổi hàng loạt câu CŨ (chữ thường)
     * sang CKE (xem LegacyQuestionCkeConverter). Lọc thô bằng SQL (status/groupKey/questionType) — điều
     * kiện CHI TIẾT hơn (content đã là HTML CKE chưa, WORD_BANK/FILL_IN_BLANK khớp dữ liệu hay không) để
     * ở tầng Java (CkeditorContentBuilder#isConvertible), không viết lại bằng SQL thô (đúng solid.md D).
     */
    @Query("""
            select q from Question q
            where q.status = :status and q.groupKey is null and q.questionType in :questionTypes
              and (:curriculumId is null or q.questionBank.curriculum.id = :curriculumId)
            order by q.id asc
            """)
    List<Question> findLegacyCkeConversionCandidates(@Param("status") Question.Status status,
                                                       @Param("questionTypes") List<Question.QuestionType> questionTypes,
                                                       @Param("curriculumId") Long curriculumId);

    /**
     * Bổ sung 2026-11-28, đã xác nhận với người dùng — liệt kê các group "Bảng lưới"/"Lựa chọn trong
     * câu" (groupKey tiền tố "grid-"/"cloze-") để bỏ groupKey, biến từng câu con thành câu đơn tự mở
     * CKE được ngay (xem GridGroupUngrouper) — mỗi câu con đã có đủ content/choices/referencePassage
     * riêng, KHÔNG cần dựng lại nội dung, chỉ null groupKey.
     */
    @Query("""
            select q.groupKey from Question q
            where q.questionType = :questionType and q.status = :status
              and q.groupKey like concat(:groupKeyPrefix, '%')
              and (:curriculumId is null or q.questionBank.curriculum.id = :curriculumId)
            group by q.groupKey
            order by min(q.id) asc
            """)
    List<String> findDistinctGroupKeysByPrefixAndTypeAndStatus(@Param("questionType") Question.QuestionType questionType,
                                                                 @Param("groupKeyPrefix") String groupKeyPrefix,
                                                                 @Param("status") Question.Status status,
                                                                 @Param("curriculumId") Long curriculumId);

    /**
     * Fix bug thật 2026-11-28, đã xác nhận với người dùng qua ảnh chụp — tìm câu đã bị
     * {@code LegacyQuestionCkeConverter} (bản cũ, có bug) lưu nhầm widget `.q-choice-group`/`.q-chunk`
     * thẳng vào {@code content} (gây lặp đáp án/khối sắp xếp), xem {@code CkeConversionRepairer}.
     */
    @Query("""
            select q from Question q
            where q.status = :status and q.groupKey is null
              and q.questionType in :questionTypes
              and (q.content like '%q-choice-group%' or q.content like '%q-chunk%')
            order by q.id asc
            """)
    List<Question> findBadlyConvertedChoiceOrChunkQuestions(@Param("status") Question.Status status,
                                                             @Param("questionTypes") List<Question.QuestionType> questionTypes);

    /**
     * Bổ sung 2026-11-28, đã xác nhận với người dùng qua ảnh chụp — câu SENTENCE_BUILDING cũ (import
     * trước khi có cơ chế {@code chunkOrder}, xem QuestionImportService dòng ~1020) hiện khối từ random
     * mỗi lần render thay vì giữ đúng thứ tự xáo trộn GV đã liệt kê sẵn trong content gốc — xem
     * {@code SentenceBuildingChunkOrderBackfiller}.
     */
    List<Question> findByQuestionTypeAndGroupKeyIsNullAndStatus(Question.QuestionType questionType, Question.Status status);

    /**
     * Fix bug thật 2026-11-30, đã xác nhận với người dùng qua ảnh chụp — câu SENTENCE_BUILDING ĐÃ gộp
     * vào nhóm "multipart-..." (qua "Gộp & Sửa chung") vẫn cần backfill {@code chunkOrder} y hệt câu
     * đứng riêng (groupKey không liên quan gì tới thứ tự xáo trộn hiển thị) — trước đây
     * {@link #findByQuestionTypeAndGroupKeyIsNullAndStatus} bỏ sót hẳn các câu này.
     */
    List<Question> findByQuestionTypeAndStatus(Question.QuestionType questionType, Question.Status status);
}
