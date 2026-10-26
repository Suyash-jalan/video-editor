import { useEffect, useState } from 'react';
import type { Asset, Clip } from '@cutline/schema';
import { api } from './api';
interface Media {
  waveform?:
    | {
        intervalMs: number;
        levels: { stride: number; peaks: number[] }[];
      }
    | undefined;
  thumbnails: string | null;
}
const cache = new Map<string, Promise<Media>>();
function load(asset: Asset) {
  const key = `${asset.id}:${JSON.stringify(asset.meta.outputs ?? {})}`;
  let result = cache.get(key);
  if (!result) {
    result = api<{ waveform: string | null; thumbnails: string | null }>(
      `/assets/${asset.id}/derived-urls`,
    ).then(async (urls) => ({
      thumbnails: urls.thumbnails,
      ...(urls.waveform
        ? {
            waveform: await fetch(urls.waveform).then((r) => {
              if (!r.ok) throw new Error('Waveform unavailable');
              return r.json() as Promise<Media['waveform']>;
            }),
          }
        : {}),
    }));
    cache.set(key, result);
    if (cache.size > 32) cache.delete(cache.keys().next().value!);
    void result.catch(() => cache.delete(key));
  }
  return result;
}
export function ClipMedia({
  asset,
  clip,
}: {
  asset: Asset | undefined;
  clip: Clip;
}) {
  const [media, setMedia] = useState<Media>();
  useEffect(() => {
    let current = true;
    if (asset)
      void load(asset)
        .then((value) => {
          if (current) setMedia(value);
        })
        .catch(() => {
          /* Optional derived media never blocks timeline editing. */
        });
    return () => {
      current = false;
    };
  }, [asset?.id, JSON.stringify(asset?.meta.outputs ?? {})]);
  if (!media) return null;
  const level =
      media.waveform?.levels.find(
        (l) =>
          (clip.outTicks - clip.inTicks) /
            705600 /
            (media.waveform!.intervalMs * l.stride) <=
          256,
      ) ?? media.waveform?.levels.at(-1),
    interval = media.waveform
      ? media.waveform.intervalMs * (level?.stride ?? 1)
      : 100;
  const samples = Array.from(
      { length: 96 },
      (_, i) =>
        level?.peaks[
          Math.floor(
            (clip.inTicks + ((clip.outTicks - clip.inTicks) * i) / 96) /
              705600 /
              interval,
          )
        ] ?? 0,
    ),
    points = samples
      .map(
        (peak, i) =>
          `${(i / 95) * 100},${25 - Math.min(1, Math.max(0, peak)) * 22}`,
      )
      .join(' ');
  const frame = Math.min(99, Math.floor(clip.inTicks / 705600000 / 2));
  return (
    <div
      className="clip-media"
      aria-hidden="true"
      style={{
        position: 'absolute',
        inset: 0,
        opacity: 0.3,
        pointerEvents: 'none',
        ...(media.thumbnails
          ? {
              backgroundImage: `url("${media.thumbnails}")`,
              backgroundSize: '1000% 1000%',
              backgroundPosition: `${((frame % 10) / 9) * 100}% ${(Math.floor(frame / 10) / 9) * 100}%`,
            }
          : {}),
      }}
    >
      <svg
        viewBox="0 0 100 50"
        preserveAspectRatio="none"
        style={{ width: '100%', height: '100%' }}
      >
        <polyline points={points} fill="none" stroke="#fff" strokeWidth="1" />
        <polyline
          points={samples
            .map(
              (peak, i) =>
                `${(i / 95) * 100},${25 + Math.min(1, Math.max(0, peak)) * 22}`,
            )
            .join(' ')}
          fill="none"
          stroke="#fff"
          strokeWidth="1"
        />
      </svg>
    </div>
  );
}
