import type { Db } from 'mongodb';
import { ListObjectsV2Command } from '@aws-sdk/client-s3';
import type { Storage } from '@cutline/storage';
export async function maintain(db: Db, storage: Storage) {
  const expired = await db
    .collection('uploads')
    .find({
      status: { $in: ['uploading', 'completing'] },
      expiresAt: { $lt: new Date() },
    })
    .limit(100)
    .toArray();
  for (const row of expired) {
    try {
      await storage.abort(String(row.key), String(row.storageUploadId));
    } catch (error) {
      if (!(
        error &&
        typeof error === 'object' &&
        'name' in error &&
        error.name === 'NoSuchUpload'
      ))
        throw error;
    }
    await db
      .collection('uploads')
      .updateOne({ _id: row._id }, { $set: { status: 'aborted' } });
  }
  const deleted = await db
    .collection('projects')
    .find({ deleted: true, cleanupDone: { $ne: true } })
    .limit(10)
    .toArray();
  for (const project of deleted) {
    const active = await db
      .collection('assets')
      .countDocuments({ projectId: project.id, status: 'processing' });
    if (active) continue;
    const prefix = `${project.ownerId}/${project.id}/`;
    // A Short uses immutable source objects. Retain this tombstone and its quota
    // until dependent assets are removed, then retry cleanup on the next sweep.
    const dependents = await db.collection('assets').countDocuments({
      projectId: { $ne: project.id },
      storageKey: {
        $regex: `^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
      },
    });
    if (dependents) continue;
    let continuation: string | undefined;
    for (const upload of await db
      .collection('uploads')
      .find({
        projectId: project.id,
        status: { $in: ['uploading', 'completing'] },
      })
      .toArray()) {
      try {
        await storage.abort(String(upload.key), String(upload.storageUploadId));
      } catch (error) {
        if (!(
          error &&
          typeof error === 'object' &&
          'name' in error &&
          error.name === 'NoSuchUpload'
        ))
          throw error;
      }
    }
    do {
      const list = await storage.client.send(
        new ListObjectsV2Command({
          Bucket: storage.bucket,
          Prefix: prefix,
          ...(continuation ? { ContinuationToken: continuation } : {}),
        }),
      );
      for (const object of list.Contents ?? [])
        if (object.Key) await storage.remove(object.Key);
      continuation = list.NextContinuationToken;
    } while (continuation);
    const vector = await fetch(
      `${process.env.QDRANT_URL ?? 'http://localhost:6333'}/collections/cutline/points/delete?wait=true`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          filter: {
            must: [{ key: 'projectId', match: { value: project.id } }],
          },
        }),
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!vector.ok && vector.status !== 404)
      throw new Error(`Vector cleanup failed ${vector.status}`);
    for (const collection of [
      'assets',
      'transcripts',
      'scenes',
      'analysis',
      'uploads',
      'opLog',
      'snapshots',
      'versions',
      'agentRuns',
      'renders',
    ])
      await db.collection(collection).deleteMany({ projectId: project.id });
    await db
      .collection('projects')
      .updateOne(
        { _id: project._id },
        { $set: { cleanupDone: true, cleanupAt: new Date() } },
      );
  }
}
