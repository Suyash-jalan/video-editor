import { MongoClient } from 'mongodb';
import { Redis } from 'ioredis';
import { S3Client, HeadBucketCommand } from '@aws-sdk/client-s3';
import type { ServiceStatus } from '@cutline/schema';
import type { Config } from './config';

async function check(action: () => Promise<unknown>): Promise<ServiceStatus> {
  try {
    await action();
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      detail:
        error instanceof Error
          ? error.message || error.name
          : 'Unknown dependency failure',
    };
  }
}
export async function checkDependencies(
  config: Config,
): Promise<Record<string, ServiceStatus>> {
  const mongo = new MongoClient(config.MONGO_URL, {
    serverSelectionTimeoutMS: 2000,
    connectTimeoutMS: 2000,
  });
  const redis = new Redis(config.REDIS_URL, {
    lazyConnect: true,
    connectTimeout: 2000,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
  });
  // The awaited connect/ping reports this failure; suppress ioredis's duplicate event log.
  redis.on('error', () => {});
  const s3 = new S3Client({
    endpoint: config.S3_ENDPOINT,
    region: config.S3_REGION,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.S3_ACCESS_KEY,
      secretAccessKey: config.S3_SECRET_KEY,
    },
    maxAttempts: 1,
    requestHandler: { connectionTimeout: 2000, requestTimeout: 2000 },
  });
  try {
    const [mongoStatus, redisStatus, storageStatus, qdrantStatus] =
      await Promise.all([
        check(async () => {
          await mongo.connect();
          await mongo.db().command({ ping: 1 });
          const hello = await mongo.db().admin().command({ hello: 1 });
          if (hello.setName !== 'rs0' || !hello.isWritablePrimary)
            throw new Error('Mongo replica set rs0 has no writable primary');
        }),
        check(async () => {
          await redis.connect();
          await redis.ping();
        }),
        check(() =>
          s3.send(new HeadBucketCommand({ Bucket: config.S3_BUCKET })),
        ),
        check(async () => {
          const response = await fetch(`${config.QDRANT_URL}/readyz`, {
            signal: AbortSignal.timeout(2000),
          });
          if (!response.ok)
            throw new Error(`Qdrant readiness HTTP ${response.status}`);
        }),
      ]);
    return {
      mongo: mongoStatus,
      redis: redisStatus,
      storage: storageStatus,
      qdrant: qdrantStatus,
    };
  } finally {
    await mongo.close();
    redis.disconnect();
    s3.destroy();
  }
}
