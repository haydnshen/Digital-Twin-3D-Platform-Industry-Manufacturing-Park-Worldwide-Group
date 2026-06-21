// ==========================================================================
// 模型文件存储适配器
// 支持本地磁盘 或 S3/MinIO/OSS（通过 @aws-sdk/client-s3，可选依赖）。
// 未配置 S3 时回退到本地 controlled storage。
// ==========================================================================
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function getS3Client() {
    try {
        const { S3Client } = require('@aws-sdk/client-s3');
        return new S3Client({
            endpoint: process.env.S3_ENDPOINT,
            region: process.env.AWS_REGION || 'us-east-1',
            credentials: {
                accessKeyId: process.env.S3_ACCESS_KEY || process.env.AWS_ACCESS_KEY_ID,
                secretAccessKey: process.env.S3_SECRET_KEY || process.env.AWS_SECRET_ACCESS_KEY,
            },
            forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
        });
    } catch {
        return null;
    }
}

function useObjectStorage() {
    return !!(process.env.S3_ENDPOINT && process.env.S3_BUCKET && (process.env.S3_ACCESS_KEY || process.env.AWS_ACCESS_KEY_ID));
}

async function uploadToS3({ key, filePath, contentType }) {
    const s3 = getS3Client();
    if (!s3) throw new Error('S3 client not available; install @aws-sdk/client-s3 or disable S3 env vars');
    const { PutObjectCommand } = require('@aws-sdk/client-s3');
    const body = fs.readFileSync(filePath);
    await s3.send(new PutObjectCommand({
        Bucket: process.env.S3_BUCKET,
        Key: key,
        Body: body,
        ContentType: contentType || 'application/octet-stream',
    }));
    const endpoint = process.env.S3_ENDPOINT.replace(/\/$/, '');
    const bucket = process.env.S3_BUCKET;
    return process.env.S3_FORCE_PATH_STYLE === 'true'
        ? `${endpoint}/${bucket}/${key}`
        : `${endpoint}/${key}`;
}

async function saveUploadedModel({ uploadRoot, relativePath, localFilePath, contentType }) {
    if (useObjectStorage()) {
        const s3Uri = await uploadToS3({ key: relativePath, filePath: localFilePath, contentType });
        // 上传成功后删除本地临时文件
        try { fs.unlinkSync(localFilePath); } catch { /* ignore */ }
        return { storage: 's3', uri: s3Uri };
    }
    // 本地存储：确保目标路径存在，文件已在 localFilePath（multer 写入）
    const target = path.resolve(uploadRoot, relativePath);
    const targetDir = path.dirname(target);
    fs.mkdirSync(targetDir, { recursive: true });
    fs.renameSync(localFilePath, target);
    return { storage: 'local', uri: `/uploaded-models/${relativePath.split(path.sep).join('/')}` };
}

module.exports = { useObjectStorage, saveUploadedModel };
