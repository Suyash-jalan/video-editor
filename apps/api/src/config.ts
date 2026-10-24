import { z } from 'zod';
export const configSchema = z.object({
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_ORIGIN: z.string().url().default('http://localhost:5173'),
  MONGO_URL: z
    .string()
    .default(
      'mongodb://localhost:27017/cutline?replicaSet=rs0&directConnection=true',
    ),
  REDIS_URL: z.string().url().default('redis://localhost:6379'),
  S3_ENDPOINT: z.string().url().default('http://localhost:9000'),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().default('cutline'),
  S3_ACCESS_KEY: z.string().default('cutline-local'),
  S3_SECRET_KEY: z.string().default('cutline-local-password'),
  QDRANT_URL: z.string().url().default('http://localhost:6333'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
});
export type Config = z.infer<typeof configSchema>;
