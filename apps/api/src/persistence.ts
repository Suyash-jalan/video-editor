import { createHash, randomUUID } from 'node:crypto';
import { MongoClient, type ClientSession, type Db } from 'mongodb';
import {
  emptyTimeline,
  projectSchema,
  timelineSchema,
  type Asset,
  type Op,
  type Project,
  type Timeline,
} from '@cutline/schema';
import { applyGroup, assertValid } from '@cutline/timeline-engine';

export class ApiError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}
interface ProjectRow extends Project {
  _id: string;
  undo: string[];
  redo: string[];
  opCount: number;
  deleted?: boolean;
}
interface LogRow {
  _id: string;
  projectId: string;
  seq: number;
  groupId: string;
  ops: Op[];
  inverse: Op[];
  actor: 'user' | 'agent';
  agentRunId?: string;
  ts: string;
  baseVersion: number;
  fingerprint: string;
}
interface Snapshot {
  _id: string;
  projectId: string;
  seq: number;
  timeline: Timeline;
}
export interface VersionRow {
  _id: string;
  id: string;
  projectId: string;
  name: string;
  seq: number;
  createdAt: string;
}
const withoutId = { _id: 0 } as const;
export class TimelineStore {
  readonly client: MongoClient;
  readonly db: Db;
  private initialized: Promise<void> | undefined;
  constructor(url: string, database?: string) {
    this.client = new MongoClient(url, { serverSelectionTimeoutMS: 3000 });
    this.db = this.client.db(database);
  }
  async ready() {
    this.initialized ??= (async () => {
      await this.client.connect();
      await this.db
        .collection('projects')
        .createIndex({ ownerId: 1, updatedAt: -1 });
      await this.db
        .collection('opLog')
        .createIndex({ projectId: 1, seq: 1 }, { unique: true });
      await this.db
        .collection('opLog')
        .createIndex({ projectId: 1, groupId: 1 }, { unique: true });
      await this.db
        .collection('snapshots')
        .createIndex({ projectId: 1, seq: -1 }, { unique: true });
      await this.db
        .collection('users')
        .createIndex({ email: 1 }, { unique: true });
      await this.db
        .collection('sessions')
        .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    })();
    return this.initialized;
  }
  async close() {
    await this.client.close();
  }
  async project(
    ownerId: string,
    id: string,
    session?: ClientSession,
  ): Promise<ProjectRow> {
    await this.ready();
    const row = await this.db
      .collection<ProjectRow>('projects')
      .findOne(
        { _id: id, ownerId, deleted: { $ne: true } },
        { ...(session ? { session } : {}) },
      );
    if (!row) throw new ApiError(404, 'Project not found');
    return row;
  }
  async create(ownerId: string, name: string) {
    await this.ready();
    const id = randomUUID(),
      now = new Date().toISOString(),
      timeline = emptyTimeline(id);
    const project: ProjectRow = {
      _id: id,
      id,
      ownerId,
      name,
      ...timeline.settings,
      createdAt: now,
      updatedAt: now,
      headVersion: 0,
      undo: [],
      redo: [],
      opCount: 0,
    };
    await this.client.withSession((session) =>
      session.withTransaction(async () => {
        await this.db
          .collection<ProjectRow>('projects')
          .insertOne(project, { session });
        await this.db
          .collection<Snapshot>('snapshots')
          .insertOne(
            { _id: `${id}:0`, projectId: id, seq: 0, timeline },
            { session },
          );
      }),
    );
    return projectSchema.parse(
      Object.fromEntries(
        Object.entries(project).filter(
          ([key]) => !['_id', 'undo', 'redo', 'opCount'].includes(key),
        ),
      ),
    );
  }
  async list(ownerId: string) {
    await this.ready();
    return this.db
      .collection<ProjectRow>('projects')
      .find(
        { ownerId, deleted: { $ne: true } },
        { projection: { _id: 0, undo: 0, redo: 0, opCount: 0 } },
      )
      .sort({ updatedAt: -1 })
      .toArray();
  }
  async load(
    ownerId: string,
    id: string,
    at?: number,
    session?: ClientSession,
  ) {
    const project = await this.project(ownerId, id, session),
      seq = at ?? project.headVersion;
    if (seq < 0 || seq > project.headVersion)
      throw new ApiError(404, 'Version not found');
    const options = session ? { session } : {};
    const snapshot = await this.db
      .collection<Snapshot>('snapshots')
      .findOne(
        { projectId: id, seq: { $lte: seq } },
        { ...options, sort: { seq: -1 } },
      );
    if (!snapshot) throw new ApiError(500, 'Timeline snapshot missing');
    let timeline = timelineSchema.parse(snapshot.timeline);
    const tail = await this.db
      .collection<LogRow>('opLog')
      .find({ projectId: id, seq: { $gt: snapshot.seq, $lte: seq } }, options)
      .sort({ seq: 1 })
      .toArray();
    for (const group of tail) {
      timeline = applyGroup(timeline, group.ops).timeline;
      timeline.version = group.seq;
    }
    if (timeline.version !== seq)
      throw new ApiError(500, 'Incomplete operation history');
    return { timeline, seq };
  }
  async append(
    ownerId: string,
    id: string,
    input: { baseSeq: number; groupId: string; ops: Op[] },
    mode: 'edit' | 'undo' | 'redo' | 'restore' = 'edit',
    restoreSeq?: number,
    actor: 'user' | 'agent' = 'user',
    agentRunId?: string,
  ) {
    await this.ready();
    const fingerprint = createHash('sha256')
      .update(JSON.stringify({ input, mode, restoreSeq, actor, agentRunId }))
      .digest('hex');
    const result = await this.client.withSession((session) =>
      session.withTransaction(async () => {
        const project = await this.project(ownerId, id, session);
        const duplicate = await this.db
          .collection<LogRow>('opLog')
          .findOne({ projectId: id, groupId: input.groupId }, { session });
        if (duplicate) {
          if (duplicate.fingerprint !== fingerprint)
            throw new ApiError(
              409,
              'Group id was already used for a different request',
            );
          return this.load(ownerId, id, duplicate.seq, session);
        }
        if (project.headVersion !== input.baseSeq)
          throw new ApiError(409, 'Timeline changed; reload before editing', {
            currentHead: project.headVersion,
          });
        const { timeline } = await this.load(ownerId, id, undefined, session);
        let ops = input.ops;
        const undo = [...project.undo],
          redo = [...project.redo];
        if (mode === 'undo' || mode === 'redo') {
          const source = (mode === 'undo' ? undo : redo).pop();
          if (!source) throw new ApiError(409, `Nothing to ${mode}`);
          const group = await this.db
            .collection<LogRow>('opLog')
            .findOne({ projectId: id, groupId: source }, { session });
          if (!group) throw new ApiError(500, 'Undo history missing');
          ops = group.inverse;
          (mode === 'undo' ? redo : undo).push(input.groupId);
        } else {
          if (mode === 'restore')
            ops = [
              {
                type: 'restoreState',
                state: (await this.load(ownerId, id, restoreSeq, session))
                  .timeline,
              },
            ];
          undo.push(input.groupId);
          redo.length = 0;
        }
        const assets = await this.db
          .collection<Asset>('assets')
          .find({ projectId: id }, { session, projection: withoutId })
          .toArray();
        const changed = applyGroup(timeline, ops, assets),
          seq = project.headVersion + 1;
        changed.timeline.version = seq;
        const now = new Date().toISOString(),
          opCount = project.opCount + ops.length;
        const updated = await this.db
          .collection<ProjectRow>('projects')
          .updateOne(
            { _id: id, ownerId, headVersion: input.baseSeq },
            {
              $set: {
                headVersion: seq,
                updatedAt: now,
                undo,
                redo,
                opCount,
                ...changed.timeline.settings,
              },
            },
            { session },
          );
        if (updated.modifiedCount !== 1)
          throw new ApiError(409, 'Timeline changed', {
            currentHead: project.headVersion,
          });
        await this.db.collection<LogRow>('opLog').insertOne(
          {
            _id: `${id}:${seq}`,
            projectId: id,
            seq,
            groupId: input.groupId,
            ops,
            inverse: changed.inverse,
            actor,
            ...(agentRunId ? { agentRunId } : {}),
            ts: now,
            baseVersion: input.baseSeq,
            fingerprint,
          },
          { session },
        );
        if (Math.floor(opCount / 200) > Math.floor(project.opCount / 200))
          await this.snapshot(changed.timeline, session);
        return { timeline: changed.timeline, seq };
      }),
    );
    if (!result) throw new ApiError(500, 'Commit did not complete');
    return result;
  }
  private async snapshot(timeline: Timeline, session: ClientSession) {
    await this.db.collection<Snapshot>('snapshots').updateOne(
      { _id: `${timeline.projectId}:${timeline.version}` },
      {
        $setOnInsert: {
          projectId: timeline.projectId,
          seq: timeline.version,
          timeline,
        },
      },
      { upsert: true, session },
    );
  }
  async nameVersion(ownerId: string, id: string, name: string) {
    await this.ready();
    return this.client.withSession((session) =>
      session.withTransaction(async () => {
        const { timeline, seq } = await this.load(
          ownerId,
          id,
          undefined,
          session,
        );
        assertValid(timeline);
        await this.snapshot(timeline, session);
        const version: VersionRow = {
          _id: randomUUID(),
          id: randomUUID(),
          projectId: id,
          name,
          seq,
          createdAt: new Date().toISOString(),
        };
        await this.db
          .collection<VersionRow>('versions')
          .insertOne(version, { session });
        return { id: version.id, name, seq, createdAt: version.createdAt };
      }),
    );
  }
  async versions(ownerId: string, id: string) {
    await this.project(ownerId, id);
    return this.db
      .collection<VersionRow>('versions')
      .find({ projectId: id }, { projection: withoutId })
      .sort({ createdAt: -1 })
      .toArray();
  }
}
