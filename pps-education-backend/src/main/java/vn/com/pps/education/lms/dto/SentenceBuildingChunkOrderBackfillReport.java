package vn.com.pps.education.lms.dto;

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-28 — báo cáo backfill
 * {@code structuredContent.chunkOrder} cho câu SENTENCE_BUILDING cũ, xem
 * {@code SentenceBuildingChunkOrderBackfiller}.
 */
public record SentenceBuildingChunkOrderBackfillReport(
        boolean dryRun,
        int candidatesFound,
        int backfilled,
        int skippedAlreadySet,
        int skippedNoMatch) {
}
