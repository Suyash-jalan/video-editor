import {
  assetWarnings,
  ingestStageDefinitions,
  ingestStages,
  type AssetStageState,
  type IngestStage,
} from '@cutline/schema';

export type IngestStates = Partial<Record<IngestStage, AssetStageState>>;

export function ingestAssetStatus(states: IngestStates) {
  const required = ingestStages.filter(
    (stage) => ingestStageDefinitions[stage].criticality === 'required',
  );
  if (required.some((stage) => states[stage]?.status === 'failed'))
    return 'failed' as const;
  if (required.every((stage) => states[stage]?.status === 'done'))
    return 'ready' as const;
  return 'processing' as const;
}

export function ingestWarnings(states: IngestStates) {
  return assetWarnings(states);
}

export function requiredIngestStage(stage: IngestStage) {
  return ingestStageDefinitions[stage].criticality === 'required';
}
