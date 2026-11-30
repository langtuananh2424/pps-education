package vn.com.pps.education.lms.domain;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

import java.math.BigDecimal;

/** Bảng exercise_questions (SDD > LMS & Portal > Ngân hàng câu hỏi & Bài tập > e) — câu hỏi thuộc đề. */
@Getter
@Setter
@Entity
@Table(name = "exercise_questions")
public class ExerciseQuestion {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "exercise_id", nullable = false)
    private Exercise exercise;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "question_id", nullable = false)
    private Question question;

    /** V226 — bài tập con chứa câu này; NULL với Bài thường, bắt buộc với Bài "Nghe ép" (validate ở Service). */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "section_id")
    private ExerciseSection section;

    @Column(name = "display_order", nullable = false)
    private int displayOrder;

    @Column(nullable = false, precision = 5, scale = 2)
    private BigDecimal points;

    /**
     * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — nhãn "Phần A/B..." (VD sách chia
     * "A. Circle the correct option" / "B. Grammatical Error Correction"). MỌI câu cùng 1 Phần mang
     * CHUNG giá trị field này (gom hiển thị ở FE, xem ExerciseService#assignQuestionsToPart). NULL =
     * không thuộc Phần nào, hiển thị phẳng như trước. KHÔNG tham gia logic đếm/sắp xếp displayOrder.
     */
    @Column(name = "part_label")
    private String partLabel;
}
