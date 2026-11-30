package vn.com.pps.education.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.CreateBucketRequest;
import software.amazon.awssdk.services.s3.model.HeadBucketRequest;
import software.amazon.awssdk.services.s3.model.NoSuchBucketException;
import software.amazon.awssdk.services.s3.model.PutBucketPolicyRequest;

/**
 * Bổ sung 2026-11-27, đã xác nhận với người dùng — thay thế hẳn container riêng "minio-init" (vốn
 * cần image {@code quay.io/minio/mc} có shell để chạy script tạo bucket/policy, xem
 * {@code deploy/docker-compose.staging.yml}) bằng cách tự tạo bucket NGAY TRONG app — dùng lại ĐÚNG
 * {@link S3Client} đã cấu hình sẵn (R2 thật hoặc MinIO tự host đều tương thích S3 API như nhau,
 * xem {@link R2StorageConfig}), không cần thêm image/CLI nào. Lý do đổi: image mc ghim theo tag/
 * digest ở staging đã bị quay.io gỡ (401 Unauthorized khi pull) — không ổn định để dựa vào cho local
 * dev; tự tạo bucket qua AWS SDK sẵn có không phụ thuộc registry ngoài nào thêm.
 *
 * CHỈ chạy khi {@code app.media.r2.endpoint-url} được set (tức đang tự host MinIO, không phải
 * Cloudflare R2 thật — R2 thật GV tự tạo bucket qua Dashboard từ trước, không cần/không nên tự động
 * tạo hộ) — xem Javadoc {@link R2StorageConfig}.
 */
@Component
@Order(0)
public class MinioBucketInitializer implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(MinioBucketInitializer.class);

    private final S3Client s3Client;
    private final String bucket;
    private final String endpointUrl;

    public MinioBucketInitializer(S3Client s3Client,
                                   @Value("${app.media.r2.bucket}") String bucket,
                                   @Value("${app.media.r2.endpoint-url:}") String endpointUrl) {
        this.s3Client = s3Client;
        this.bucket = bucket;
        this.endpointUrl = endpointUrl;
    }

    /** MinIO (image Chainguard, không có công cụ shell để healthcheck docker-compose) có thể chưa kịp
     * lắng nghe khi backend khởi động xong container trước — thử lại thay vì phụ thuộc depends_on. */
    private static final int MAX_ATTEMPTS = 20;
    private static final long RETRY_DELAY_MS = 2000;

    @Override
    public void run(ApplicationArguments args) {
        if (endpointUrl.isBlank()) {
            return; // Cloudflare R2 thật — bucket GV tự tạo tay qua Dashboard, không tự động đụng vào.
        }
        for (int attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            try {
                ensureBucketAndPolicy();
                return;
            } catch (Exception ex) {
                if (attempt == MAX_ATTEMPTS) {
                    // Không chặn khởi động app vì lỗi này — chỉ ảnh hưởng tính năng tải ảnh/audio, không
                    // phải lỗi tắt cả hệ thống. GV vẫn tạo bucket tay qua console MinIO nếu cần.
                    log.error("[MinioBucketInitializer] Khong tao duoc bucket '{}' tren {} sau {} lan thu: {}",
                            bucket, endpointUrl, MAX_ATTEMPTS, ex.getMessage());
                    return;
                }
                try {
                    Thread.sleep(RETRY_DELAY_MS);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    return;
                }
            }
        }
    }

    private void ensureBucketAndPolicy() {
        try {
            s3Client.headBucket(HeadBucketRequest.builder().bucket(bucket).build());
            log.info("[MinioBucketInitializer] Bucket '{}' da ton tai tren {}", bucket, endpointUrl);
        } catch (NoSuchBucketException ex) {
            s3Client.createBucket(CreateBucketRequest.builder().bucket(bucket).build());
            log.info("[MinioBucketInitializer] Da tao bucket '{}' tren {}", bucket, endpointUrl);
        }
        // Cho phép đọc ẩn danh toàn bộ bucket — mirror ý nghĩa policy ở staging (ảnh/audio câu hỏi cần
        // xem được qua URL public), đơn giản hoá cho local dev (không tách theo từng prefix như
        // staging vì local không cần siết chặt bằng production).
        String policy = "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Principal\":{\"AWS\":[\"*\"]},"
                + "\"Action\":[\"s3:GetObject\"],\"Resource\":[\"arn:aws:s3:::" + bucket + "/*\"]}]}";
        s3Client.putBucketPolicy(PutBucketPolicyRequest.builder().bucket(bucket).policy(policy).build());
        log.info("[MinioBucketInitializer] Da ap dung policy doc an danh cho bucket '{}'", bucket);
    }
}
