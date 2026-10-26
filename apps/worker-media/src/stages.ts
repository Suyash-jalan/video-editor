import { join } from 'node:path';
import type { Db } from 'mongodb';
import { type Asset, type IngestStage, type Transcript } from '@cutline/schema';
import { Storage } from '@cutline/storage';
import { ffmpeg, run } from './process';
import { indexVision } from './vision';
import {
  localEmbedding,
  silenceRanges,
  summaries,
  ticks,
  transcribe,
  TPS,
} from './analysis';
interface Probe {
  format: { duration?: string };
  streams: {
    codec_type: string;
    width?: number;
    height?: number;
    avg_frame_rate?: string;
    r_frame_rate?: string;
    tags?: Record<string, string>;
    side_data_list?: { rotation?: number }[];
  }[];
}
export async function executeStage(
  stage: IngestStage,
  asset: Asset,
  directory: string,
  db: Db,
  storage: Storage,
): Promise<Record<string, unknown>> {
  const original = join(directory, 'original'),
    prefix = `${asset.storageKey}/derived/v1`,
    video = asset.kind === 'video' || asset.kind === 'image',
    audio = asset.hasAudio;
  const put = async (name: string, type: string) =>
    storage.putFile(`${prefix}/${name}`, join(directory, name), type);
  switch (stage) {
    case 'probe': {
      const result = await run(process.env.FFPROBE_PATH ?? 'ffprobe', [
        '-v',
        'error',
        '-show_format',
        '-show_streams',
        '-of',
        'json',
        original,
      ]);
      const probe = JSON.parse(result.stdout.toString()) as Probe;
      const picture = probe.streams.find((s) => s.codec_type === 'video'),
        sound = probe.streams.find((s) => s.codec_type === 'audio');
      if (!picture && !sound)
        throw new Error('Unsupported media: no audio or video streams');
      const duration = Number(probe.format.duration),
        isImage = !!picture && !Number.isFinite(duration);
      const rate = (picture?.avg_frame_rate ?? '30/1').split('/').map(Number),
        numerator = rate[0] || 30,
        denominator = rate[1] || 1;
      const kind: Asset['kind'] = picture
        ? isImage
          ? 'image'
          : 'video'
        : 'audio';
      const rotation = Number(
          picture?.side_data_list?.find((side) => side.rotation !== undefined)
            ?.rotation ??
            picture?.tags?.rotate ??
            0,
        ),
        rotated = Math.abs(rotation) % 180 === 90;
      const props = {
        kind,
        durationTicks: ticks(isImage ? 5 : duration),
        hasAudio: !!sound,
        ...(picture
          ? {
              width: rotated ? picture.height : picture.width,
              height: rotated ? picture.width : picture.height,
              fps: { numerator, denominator },
            }
          : {}),
      };
      if (!props.durationTicks)
        throw new Error('Media has no positive duration');
      await db
        .collection<Asset>('assets')
        .updateOne({ id: asset.id }, { $set: props });
      return {
        probe,
        variableFrameRate: picture?.avg_frame_rate !== picture?.r_frame_rate,
      };
    }
    case 'proxy': {
      const args =
        asset.kind === 'image'
          ? ['-loop', '1', '-i', original, '-t', '5']
          : ['-i', original];
      if (video)
        args.push(
          '-vf',
          'scale=960:540:force_original_aspect_ratio=decrease,pad=960:540:(ow-iw)/2:(oh-ih)/2',
          '-r',
          '30',
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-pix_fmt',
          'yuv420p',
          '-g',
          '30',
          '-keyint_min',
          '30',
          '-sc_threshold',
          '0',
        );
      args.push(
        '-c:a',
        'aac',
        '-movflags',
        '+faststart',
        join(directory, 'proxy.mp4'),
      );
      await ffmpeg(args);
      const proxyKey = await put('proxy.mp4', 'video/mp4');
      await db
        .collection<Asset>('assets')
        .updateOne({ id: asset.id }, { $set: { proxyKey } });
      return { proxyKey };
    }
    case 'audio': {
      if (!audio) return { note: 'No source audio' };
      await ffmpeg([
        '-i',
        original,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-c:a',
        'pcm_s16le',
        join(directory, 'asr.wav'),
      ]);
      await ffmpeg([
        '-i',
        original,
        '-vn',
        '-af',
        'loudnorm=I=-16:TP=-1.5:LRA=11',
        '-ac',
        '2',
        '-ar',
        '48000',
        '-c:a',
        'aac',
        join(directory, 'playback.m4a'),
      ]);
      return {
        asrKey: await put('asr.wav', 'audio/wav'),
        playbackKey: await put('playback.m4a', 'audio/mp4'),
      };
    }
    case 'waveform': {
      const result: Record<string, unknown> = {};
      if (audio) {
        // FFmpeg reduces samples before transport; bounded memory even for long media.
        const pcm = await run(process.env.FFMPEG_PATH ?? 'ffmpeg', [
          '-v',
          'error',
          '-i',
          original,
          '-vn',
          '-af',
          'asetnsamples=n=4800:p=1,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.Peak_level:file=-',
          '-f',
          'null',
          '-',
        ]);
        const peaks = [
          ...pcm.stdout.toString().matchAll(/Peak_level=(-?[\d.]+|-inf)/g),
        ].map((m) => (m[1] === '-inf' ? 0 : 10 ** (Number(m[1]) / 20)));
        const levels = [1, 10, 100].map((stride) => ({
          stride,
          peaks: Array.from(
            { length: Math.ceil(peaks.length / stride) },
            (_, i) => Math.max(0, ...peaks.slice(i * stride, (i + 1) * stride)),
          ),
        }));
        result.waveformKey = await storage.put(
          `${prefix}/waveform.json`,
          JSON.stringify({ intervalMs: 100, levels }),
          'application/json',
        );
      }
      if (video) {
        await ffmpeg([
          '-i',
          original,
          '-vf',
          'fps=1/2,scale=160:-1,tile=10x10',
          '-frames:v',
          '1',
          join(directory, 'thumbs.jpg'),
        ]);
        result.thumbnailKey = await put('thumbs.jpg', 'image/jpeg');
      }
      return result;
    }
    case 'transcript': {
      if (audio)
        await storage.download(`${prefix}/asr.wav`, join(directory, 'asr.wav'));
      const transcript: Transcript = audio
        ? await transcribe(
            join(directory, 'asr.wav'),
            asset.id,
            asset.projectId,
          )
        : {
            assetId: asset.id,
            projectId: asset.projectId,
            provider: 'mock',
            words: [],
            language: 'und',
            note: 'Source contains no audio',
          };
      await db
        .collection('transcripts')
        .updateOne(
          { assetId: asset.id },
          { $set: transcript },
          { upsert: true },
        );
      return {
        provider: transcript.provider,
        wordCount: transcript.words.length,
      };
    }
    case 'diarization': {
      await db.collection('transcripts').updateOne(
        { assetId: asset.id },
        {
          $set: {
            diarization: {
              provider: 'single-speaker',
              note: 'Single-speaker fallback; no speaker separation performed',
            },
          },
        },
      );
      return { provider: 'single-speaker' };
    }
    case 'scenes': {
      let boundaries: number[] = [0, asset.durationTicks];
      if (video && asset.kind !== 'image') {
        const log = await ffmpeg([
          '-i',
          original,
          '-an',
          '-vf',
          "select='gt(scene,0.3)',showinfo",
          '-f',
          'null',
          '-',
        ]);
        boundaries = [
          0,
          ...[...log.stderr.matchAll(/pts_time:([\d.]+)/g)]
            .map((m) => ticks(Number(m[1])))
            .filter((t) => t > 0 && t < asset.durationTicks),
          asset.durationTicks,
        ];
      }
      const scenes = boundaries.slice(0, -1).map((start, i) => ({
        id: `${asset.id}-${i}`,
        assetId: asset.id,
        projectId: asset.projectId,
        startTicks: start,
        endTicks: boundaries[i + 1]!,
        thumbnailKey: video ? `${prefix}/thumbs.jpg` : '',
        description: '',
        provider: 'local',
      }));
      for (const scene of scenes)
        await db
          .collection('scenes')
          .updateOne({ id: scene.id }, { $set: scene }, { upsert: true });
      return { sceneCount: scenes.length };
    }
    case 'vision': {
      return video
        ? indexVision(asset, original, db)
        : { provider: 'none', frames: 0, note: 'No video stream' };
    }
    case 'silences': {
      const ranges = audio
        ? silenceRanges(
            (
              await ffmpeg([
                '-i',
                original,
                '-vn',
                '-af',
                'silencedetect=noise=-35dB:d=0.4',
                '-f',
                'null',
                '-',
              ])
            ).stderr,
          )
        : [];
      const transcript = await db
        .collection<Transcript>('transcripts')
        .findOne({ assetId: asset.id });
      const fillers =
        transcript?.words.filter((w) =>
          /^(um|uh|erm|hmm)[,.!?]?$/i.test(w.text),
        ) ?? [];
      await db.collection('analysis').updateOne(
        { assetId: asset.id },
        {
          $set: {
            assetId: asset.id,
            projectId: asset.projectId,
            silences: ranges,
            fillers,
          },
        },
        { upsert: true },
      );
      return { silenceCount: ranges.length, fillerCount: fillers.length };
    }
    case 'embeddings': {
      const transcript = await db
        .collection<Transcript>('transcripts')
        .findOne({ assetId: asset.id });
      const chunks = summaries(transcript?.words ?? []).chunks;
      const url = process.env.QDRANT_URL ?? 'http://localhost:6333';
      const creation = await fetch(`${url}/collections/cutline`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ vectors: { size: 128, distance: 'Cosine' } }),
        signal: AbortSignal.timeout(10000),
      });
      if (!creation.ok && creation.status !== 409)
        throw new Error(`Vector collection failed ${creation.status}`);
      const points = chunks.map((chunk, i) => ({
        id: Number.parseInt(asset.id.replaceAll('-', '').slice(0, 10), 16) + i,
        vector: localEmbedding(chunk.text),
        payload: {
          assetId: asset.id,
          projectId: asset.projectId,
          ...chunk,
          kind: 'transcript',
          provider: 'local-hash',
        },
      }));
      if (points.length) {
        const result = await fetch(
          `${url}/collections/cutline/points?wait=true`,
          {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ points }),
            signal: AbortSignal.timeout(10000),
          },
        );
        if (!result.ok)
          throw new Error(`Embedding upsert failed ${result.status}`);
      }
      return { provider: 'local-hash', count: points.length };
    }
    case 'summaries': {
      const transcript = await db
        .collection<Transcript>('transcripts')
        .findOne({ assetId: asset.id });
      const summary = summaries(transcript?.words ?? []);
      await db
        .collection('analysis')
        .updateOne(
          { assetId: asset.id },
          { $set: { summary, durationSec: asset.durationTicks / TPS } },
        );
      return { provider: summary.provider, chunks: summary.chunks.length };
    }
  }
}
