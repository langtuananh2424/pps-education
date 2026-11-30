-- Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — cấp "Phần" (A/B/...) chứa 1 nhóm câu
-- hỏi trong 1 Bài cụ thể (VD sách chia "A. Circle the correct option" 5 câu / "B. Grammatical Error
-- Correction" 5 câu). MỌI câu cùng 1 Phần mang CHUNG giá trị cột này (gom hiển thị y hệt cơ chế
-- questions.group_key đang gom "Đọc hiểu — lưới"/"1 audio nhiều câu" hiện có, nhưng đây là field RIÊNG
-- vì group_key là thuộc tính của Question/tái dùng được nhiều Bài, còn part_label chỉ đúng cho 1 Bài cụ
-- thể). KHÔNG tham gia logic đếm/sắp xếp display_order/số hiển thị, KHÔNG phải ExerciseSection (V226 —
-- đó là "Nghe ép", có pass_threshold/kết quả riêng, bắt buộc NULL với Bài thường). NULL = không thuộc
-- Phần nào, hiển thị PHẲNG như hiện tại (hành vi mặc định, đa số câu không cần).
ALTER TABLE exercise_questions ADD COLUMN part_label VARCHAR(255);
CREATE INDEX idx_exercise_questions_part_label ON exercise_questions(exercise_id, part_label) WHERE part_label IS NOT NULL;
