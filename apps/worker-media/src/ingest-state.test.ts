import { describe, expect, it } from 'vitest';
import { assetCapabilities, assetWarnings } from '@cutline/schema';
import { ingestAssetStatus, ingestWarnings } from './ingest-state';

describe('ingest criticality and derived capabilities', () => {
  const coreDone = {
    probe: { status: 'done' as const },
    proxy: { status: 'done' as const },
    audio: { status: 'done' as const },
  };

  it('keeps a usable asset ready when optional vision analysis fails', () => {
    const stages = {
      ...coreDone,
      vision: { status: 'failed' as const, error: 'Vision provider HTTP 401' },
      transcript: { status: 'done' as const },
    };
    expect(ingestAssetStatus(stages)).toBe('ready');
    expect(ingestWarnings(stages)).toEqual([
      {
        stage: 'vision',
        code: 'provider_http_401',
        message: 'Vision provider HTTP 401',
        retryable: false,
      },
    ]);
    expect(
      assetCapabilities({ kind: 'video', proxyKey: 'proxy', meta: { stages } })
        .canCaption,
    ).toBe(true);
  });

  it('keeps manual editing available when transcript fails and disables transcript commands', () => {
    const stages = {
      ...coreDone,
      transcript: {
        status: 'failed' as const,
        error: 'Speech provider unavailable',
      },
    };
    const asset = { kind: 'video', proxyKey: 'proxy', meta: { stages } };
    expect(ingestAssetStatus(stages)).toBe('ready');
    expect(assetCapabilities(asset)).toMatchObject({
      canEdit: true,
      canCaption: false,
      canRemoveSilence: false,
    });
    expect(assetWarnings(stages)).toHaveLength(1);
  });

  it('fails the asset when required proxy generation fails', () => {
    const stages = {
      ...coreDone,
      proxy: { status: 'failed' as const, error: 'ffmpeg failed' },
    };
    expect(ingestAssetStatus(stages)).toBe('failed');
    expect(ingestWarnings(stages)).toMatchObject([
      { stage: 'proxy', code: 'stage_failed', retryable: true },
    ]);
  });
});
