import { MongoClient } from 'mongodb';
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';

if (existsSync('.env')) loadEnvFile('.env');
const client = new MongoClient(
  process.env.MONGO_URL ??
    'mongodb://localhost:27018/cutline?replicaSet=rs0&directConnection=true',
);
try {
  await client.connect();
  const failures = await client
    .db()
    .collection('agent_failures')
    .find({}, { projection: { _id: 0 } })
    .sort({ createdAt: -1 })
    .limit(500)
    .toArray();
  const drafts = failures.map((failure, index) => ({
    id: `failure-${String(failure.id ?? index).slice(0, 48)}`,
    prompt: String(failure.prompt ?? ''),
    fixture: 'review-required',
    expectedIntent: 'unknown',
    params: {},
    tolerance: {},
    expectedValidation: 'invalid',
    source: 'agent_failures',
    rawOutput: String(failure.rawOutput ?? '').slice(0, 32000),
    errors: String(failure.errors ?? '').slice(0, 8000),
    repairResult:
      typeof failure.repairResult === 'string'
        ? failure.repairResult.slice(0, 32000)
        : null,
  }));
  await mkdir('docs/eval-drafts', { recursive: true });
  const output = `docs/eval-drafts/failures-${new Date().toISOString().replaceAll(':', '-')}.json`;
  await writeFile(output, JSON.stringify(drafts, null, 2));
  console.log(
    `Wrote ${drafts.length} reviewable eval case drafts to ${output}`,
  );
} catch (error) {
  console.error(
    `Could not convert planner failures: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
} finally {
  await client.close();
}
