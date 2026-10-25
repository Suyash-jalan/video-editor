import {
  S3Client,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  ListPartsCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
  HeadObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createWriteStream, createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
export class Storage {
  readonly client: S3Client;
  readonly bucket: string;
  constructor(
    env: {
      S3_BUCKET?: string | undefined;
      S3_ENDPOINT?: string | undefined;
      S3_REGION?: string | undefined;
      S3_ACCESS_KEY?: string | undefined;
      S3_SECRET_KEY?: string | undefined;
    } = process.env,
  ) {
    this.bucket = env.S3_BUCKET ?? 'cutline';
    this.client = new S3Client({
      endpoint: env.S3_ENDPOINT ?? 'http://localhost:9000',
      region: env.S3_REGION ?? 'us-east-1',
      forcePathStyle: true,
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY ?? 'cutline-local',
        secretAccessKey: env.S3_SECRET_KEY ?? 'cutline-local-password',
      },
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }
  async configure() {
    // MinIO configures browser CORS via MINIO_API_CORS_ALLOW_ORIGIN in Compose.
    // TODO(phase-2): Add a deployment-specific bucket lifecycle rule on S3 backends
    // supporting AbortIncompleteMultipartUpload. Local MinIO rejects that action.
    await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
  }
  async init(key: string, contentType: string) {
    const r = await this.client.send(
      new CreateMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        ContentType: contentType,
        ChecksumAlgorithm: 'SHA256',
      }),
    );
    if (!r.UploadId) throw new Error('Storage did not return upload id');
    return r.UploadId;
  }
  partUrl(key: string, id: string, n: number, checksum: string) {
    return getSignedUrl(
      this.client,
      new UploadPartCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: id,
        PartNumber: n,
        ChecksumSHA256: checksum,
      }),
      {
        expiresIn: 600,
        unhoistableHeaders: new Set(['x-amz-checksum-sha256']),
      },
    );
  }
  async parts(key: string, id: string) {
    const result = [];
    let marker: number | undefined;
    do {
      const r = await this.client.send(
        new ListPartsCommand({
          Bucket: this.bucket,
          Key: key,
          UploadId: id,
          ...(marker ? { PartNumberMarker: String(marker) } : {}),
        }),
      );
      result.push(...(r.Parts ?? []));
      marker = r.IsTruncated ? Number(r.NextPartNumberMarker) : undefined;
    } while (marker);
    return result;
  }
  async complete(key: string, id: string) {
    const parts = await this.parts(key, id);
    return this.client.send(
      new CompleteMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: id,
        MultipartUpload: {
          Parts: parts.map((p) => ({
            PartNumber: p.PartNumber!,
            ETag: p.ETag!,
            ...(p.ChecksumSHA256 ? { ChecksumSHA256: p.ChecksumSHA256 } : {}),
          })),
        },
      }),
    );
  }
  abort(key: string, id: string) {
    return this.client.send(
      new AbortMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: id,
      }),
    );
  }
  head(key: string) {
    return this.client.send(
      new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }
  async read(key: string) {
    const r = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    if (!r.Body) throw new Error('Empty storage response');
    return r.Body.transformToByteArray();
  }
  async putFile(key: string, path: string, type: string) {
    const size = (await stat(path)).size;
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: createReadStream(path),
        ContentLength: size,
        ContentType: type,
      }),
    );
    return key;
  }
  async download(key: string, path: string) {
    const r = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    if (!r.Body) throw new Error('Empty storage response');
    await pipeline(r.Body as Readable, createWriteStream(path));
  }
  async put(key: string, body: Uint8Array | string, type: string) {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: type,
      }),
    );
    return key;
  }
  remove(key: string) {
    return this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }
  signed(key: string, attachment = false) {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ...(attachment
          ? { ResponseContentDisposition: 'attachment; filename="cutline.mp4"' }
          : {}),
      }),
      { expiresIn: 600 },
    );
  }
}
