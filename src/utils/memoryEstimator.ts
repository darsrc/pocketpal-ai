import {Model, GGUFMetadata, ContextInitParams, CacheType} from './types';
import type {Tier} from '../services/deviceRules/types';

// Guards against corrupted metadata persisted by older app versions.
function isValidGGUFMetadata(metadata: GGUFMetadata): boolean {
  const requiredFields = [
    metadata.n_layers,
    metadata.n_embd,
    metadata.n_head,
    metadata.n_head_kv,
    metadata.n_vocab,
    metadata.n_embd_head_k,
    metadata.n_embd_head_v,
  ];

  return requiredFields.every(
    value => typeof value === 'number' && !isNaN(value) && value > 0,
  );
}

// Sizes mirror llama.cpp's cache types.
export function getKVCacheTypeBytes(cacheType: string): number {
  const typeMap: Record<string, number> = {
    f32: 4.0,
    f16: 2.0,
    bf16: 2.0,
    q8_0: 1.0625, // 34/32
    q4_0: 0.5625, // 18/32
    iq4_nl: 0.5625, // 18/32
    q4_1: 0.625, // 20/32
    q5_0: 0.6875, // 22/32
    q5_1: 0.75, // 24/32
  };
  return typeMap[cacheType.toLowerCase()] || 2.0; // Default to f16
}

function calculateKVCacheMemory(
  metadata: GGUFMetadata,
  contextSettings: ContextInitParams,
): number {
  const {n_ctx, cache_type_k, cache_type_v} = contextSettings;
  const {n_layers, n_head_kv, n_embd_head_k, n_embd_head_v} = metadata;

  const keyWidth = n_embd_head_k * n_head_kv;
  const valueWidth = n_embd_head_v * n_head_kv;
  const keyBytes = keyWidth * getKVCacheTypeBytes(cache_type_k || 'f16');
  const valueBytes = valueWidth * getKVCacheTypeBytes(cache_type_v || 'f16');

  const paddedContext = Math.ceil(n_ctx / 256) * 256;
  const localLayers = metadata.sliding_window_layers ?? 0;
  const localContext = metadata.sliding_window
    ? Math.min(
        paddedContext,
        Math.ceil(
          (metadata.sliding_window *
            (contextSettings.kv_unified === false
              ? 1
              : (contextSettings.n_parallel ?? 1)) +
            Math.min(
              contextSettings.n_batch,
              contextSettings.n_ubatch,
              n_ctx,
            )) /
            256,
        ) * 256,
      )
    : paddedContext;

  const stateBytes = metadata.recurrent_state_bytes_per_layer ?? 0;
  const recurrentLayers = stateBytes > 0 ? (metadata.recurrent_layers ?? 0) : 0;
  const globalLayers = n_layers - localLayers - recurrentLayers;
  return (
    (globalLayers * paddedContext + localLayers * localContext) *
      (keyBytes + valueBytes) +
    stateBytes * recurrentLayers * (contextSettings.n_parallel ?? 1)
  );
}

function calculateComputeBuffer(
  metadata: GGUFMetadata,
  contextSettings: ContextInitParams,
): number {
  // Defensive: Convert to numbers in case metadata was persisted as strings
  const n_vocab = Number(metadata.n_vocab);
  const n_embd = Number(metadata.n_embd);
  const {n_ubatch} = contextSettings;

  return (n_vocab + n_embd) * n_ubatch * 4;
}

export function stateCacheBudgetMb(tier: Tier | null): number {
  return tier === null || tier === 'low' ? 64 : 160;
}

export type MemoryEstimateSettings = ContextInitParams & {
  state_cache_budget_mb: number;
};

const RUNTIME_OVERHEAD = 1.1;
const RUNTIME_OVERHEAD_WITHOUT_METADATA = 1.2;

export function getModelMemoryRequirement(
  model: Model,
  projectionModel?: Model,
  contextSettings?: MemoryEstimateSettings,
  draftModel?: Model,
): number {
  const mmProjSize = projectionModel?.size || 0;
  const draftSize = draftModel?.size || 0;

  // A paired draft runs with its own KV cache, sized by the target's n_ctx —
  // there is no separate draft n_ctx.
  let draftKvCacheSize = 0;
  if (
    draftModel?.ggufMetadata &&
    contextSettings &&
    isValidGGUFMetadata(draftModel.ggufMetadata)
  ) {
    draftKvCacheSize = calculateKVCacheMemory(draftModel.ggufMetadata, {
      ...contextSettings,
      cache_type_k: (contextSettings.spec_draft_cache_type_k ||
        'f16') as CacheType,
      cache_type_v: (contextSettings.spec_draft_cache_type_v ||
        'f16') as CacheType,
    });
  }

  if (
    model.ggufMetadata &&
    contextSettings &&
    isValidGGUFMetadata(model.ggufMetadata)
  ) {
    const metadata = model.ggufMetadata;
    const weightsSize = model.size;
    const kvCacheSize = calculateKVCacheMemory(metadata, contextSettings);
    const computeBuffer = calculateComputeBuffer(metadata, contextSettings);

    const baseMemory = weightsSize + kvCacheSize + computeBuffer;
    const checkpointBytes =
      Number(metadata.sliding_window) > 0
        ? contextSettings.state_cache_budget_mb * 1024 * 1024
        : 0;
    const totalMemory =
      baseMemory * RUNTIME_OVERHEAD +
      mmProjSize * RUNTIME_OVERHEAD +
      (draftSize + draftKvCacheSize) * RUNTIME_OVERHEAD +
      checkpointBytes;

    return totalMemory;
  }

  const totalSize = model.size + mmProjSize + draftSize;
  const estimated = totalSize * RUNTIME_OVERHEAD_WITHOUT_METADATA;

  return estimated;
}
