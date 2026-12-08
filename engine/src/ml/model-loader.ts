import fs from 'fs';
import path from 'path';
import { FeedforwardMLP } from './mlp.js';
import { EntityNNUE } from './nnue.js';
import { EntityPolicyNet } from './policy-net.js';

export interface MetaPriors {
  version: number;
  generatedAt: string;
  replaysParsed: number;
  formats: string[];
  speciesLeadCounts: Record<string, number>;
  pairLeadCounts: Record<string, number>; // "MonA+MonB" (sorted) -> count
  backGivenLead: Record<string, Record<string, number>>; // "MonA+MonB" -> { BackMon: count }
  speciesMoveCounts: Record<string, Record<string, number>>; // Species -> { MoveId: count }
}

export type EvaluatorMode = 'auto' | 'heuristic' | 'learned' | 'nnue';

function resolveModelsDir(): string {
  const candidates = [
    path.resolve(process.cwd(), 'data/models'),
    path.resolve(process.cwd(), '../data/models'),
    process.argv[1] ? path.resolve(path.dirname(process.argv[1]), '../../data/models') : '',
    process.argv[1] ? path.resolve(path.dirname(process.argv[1]), '../../../data/models') : ''
  ].filter(Boolean);

  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return path.resolve(process.cwd(), 'data/models');
}

// Stage 3 legacy MLP caches
let cachedValueModel: FeedforwardMLP | null | undefined = undefined;
let cachedPolicyModel: FeedforwardMLP | null | undefined = undefined;
// Stage 4 Entity-NNUE caches
let cachedNNUEValue: EntityNNUE | null | undefined = undefined;
let cachedNNUEPolicy: EntityPolicyNet | null | undefined = undefined;
let cachedNNUEPreview: EntityPolicyNet | null | undefined = undefined;

let cachedMetaPriors: MetaPriors | null | undefined = undefined;
let activeEvaluatorMode: EvaluatorMode = 'auto';
let activePolicyEnabled = true;

// Runtime A/B Arena overrides
let activeValueOverride: FeedforwardMLP | null | undefined = undefined;
let activePolicyOverride: FeedforwardMLP | null | undefined = undefined;
let activeNNUEValueOverride: EntityNNUE | null | undefined = undefined;
let activeNNUEPolicyOverride: EntityPolicyNet | null | undefined = undefined;
let activeNNUEPreviewOverride: EntityPolicyNet | null | undefined = undefined;

export function setModelOverrides(
  valueModel?: FeedforwardMLP | null,
  policyModel?: FeedforwardMLP | null
): void {
  activeValueOverride = valueModel;
  activePolicyOverride = policyModel;
}

export function setNNUEModelOverrides(
  nnueValue?: EntityNNUE | null,
  nnuePolicy?: EntityPolicyNet | null,
  nnuePreview?: EntityPolicyNet | null
): void {
  activeNNUEValueOverride = nnueValue;
  activeNNUEPolicyOverride = nnuePolicy;
  activeNNUEPreviewOverride = nnuePreview;
}

export function clearModelOverrides(): void {
  activeValueOverride = undefined;
  activePolicyOverride = undefined;
  activeNNUEValueOverride = undefined;
  activeNNUEPolicyOverride = undefined;
  activeNNUEPreviewOverride = undefined;
}

export function setEvaluatorMode(mode: EvaluatorMode): void {
  activeEvaluatorMode = mode;
}

export function getEvaluatorMode(): EvaluatorMode {
  return activeEvaluatorMode;
}

export function setPolicyModelEnabled(enabled: boolean): void {
  activePolicyEnabled = enabled;
}

export function isPolicyModelEnabled(): boolean {
  return activePolicyEnabled;
}

export function clearModelCaches(): void {
  cachedValueModel = undefined;
  cachedPolicyModel = undefined;
  cachedNNUEValue = undefined;
  cachedNNUEPolicy = undefined;
  cachedNNUEPreview = undefined;
  cachedMetaPriors = undefined;
}

export function getValueModel(): FeedforwardMLP | null {
  if (activeEvaluatorMode === 'heuristic' || activeEvaluatorMode === 'nnue') return null;
  if (activeValueOverride !== undefined) return activeValueOverride;
  if (cachedValueModel !== undefined) return cachedValueModel;

  const filePath = path.join(resolveModelsDir(), 'value_model.json');
  cachedValueModel = FeedforwardMLP.loadFromFile(filePath);
  return cachedValueModel;
}

export function getPolicyModel(): FeedforwardMLP | null {
  if (!activePolicyEnabled) return null;
  if (activePolicyOverride !== undefined) return activePolicyOverride;
  if (cachedPolicyModel !== undefined) return cachedPolicyModel;

  const filePath = path.join(resolveModelsDir(), 'policy_model.json');
  cachedPolicyModel = FeedforwardMLP.loadFromFile(filePath);
  return cachedPolicyModel;
}

export function getNNUEValueModel(): EntityNNUE | null {
  if (activeEvaluatorMode === 'heuristic' || activeEvaluatorMode === 'learned') return null;
  if (activeNNUEValueOverride !== undefined) return activeNNUEValueOverride;
  if (cachedNNUEValue !== undefined) return cachedNNUEValue;

  const filePath = path.join(resolveModelsDir(), 'nnue_value.json');
  cachedNNUEValue = EntityNNUE.loadFromFile(filePath);
  return cachedNNUEValue;
}

export function getNNUEPolicyModel(): EntityPolicyNet | null {
  if (!activePolicyEnabled) return null;
  if (activeNNUEPolicyOverride !== undefined) return activeNNUEPolicyOverride;
  if (cachedNNUEPolicy !== undefined) return cachedNNUEPolicy;

  const filePath = path.join(resolveModelsDir(), 'nnue_policy.json');
  cachedNNUEPolicy = EntityPolicyNet.loadFromFile(filePath);
  return cachedNNUEPolicy;
}

export function getNNUEPreviewModel(): EntityPolicyNet | null {
  if (activeNNUEPreviewOverride !== undefined) return activeNNUEPreviewOverride;
  if (cachedNNUEPreview !== undefined) return cachedNNUEPreview;

  const filePath = path.join(resolveModelsDir(), 'nnue_preview.json');
  cachedNNUEPreview = EntityPolicyNet.loadFromFile(filePath);
  return cachedNNUEPreview;
}

export function getMetaPriors(): MetaPriors | null {
  if (cachedMetaPriors !== undefined) return cachedMetaPriors;

  const filePath = path.join(resolveModelsDir(), 'meta_priors.json');
  if (!fs.existsSync(filePath)) {
    cachedMetaPriors = null;
    return null;
  }
  try {
    cachedMetaPriors = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as MetaPriors;
  } catch {
    cachedMetaPriors = null;
  }
  return cachedMetaPriors;
}

/**
 * Scores a candidate opponent back-2 pair using scraped Meta Priors (conditional bring frequencies).
 */
export function scoreBackPairWithPriors(
  lead1: string,
  lead2: string,
  back1: string,
  back2: string
): number {
  const priors = getMetaPriors();
  if (!priors) return 1.0;

  const pairKey = [lead1, lead2].sort().join('+');
  const condMap = priors.backGivenLead[pairKey] || {};
  const c1 = condMap[back1] || 0;
  const c2 = condMap[back2] || 0;
  const global1 = priors.speciesLeadCounts[back1] || 0;
  const global2 = priors.speciesLeadCounts[back2] || 0;

  return 1.0 + (c1 + c2) * 0.5 + Math.log1p(global1 + global2) * 0.15;
}

export interface MLModelSummary {
  engineType: 'Entity-NNUE' | 'MLP' | 'Heuristic';
  valueActive: boolean;
  policyActive: boolean;
  previewActive: boolean;
  metaPriorsReplays: number;
  valueSamples: number;
  policySamples: number;
}

export function getMLModelSummary(): MLModelSummary {
  const nnueVal = getNNUEValueModel();
  const nnuePol = getNNUEPolicyModel();
  const nnuePrev = getNNUEPreviewModel();
  const vm = getValueModel();
  const pm = getPolicyModel();
  const mp = getMetaPriors();

  if (nnueVal) {
    return {
      engineType: 'Entity-NNUE',
      valueActive: true,
      policyActive: !!(nnuePol || pm),
      previewActive: !!nnuePrev,
      metaPriorsReplays: mp?.replaysParsed || 0,
      valueSamples: (nnueVal.metadata?.replaySamples || 0) + (nnueVal.metadata?.selfplaySamples || 0),
      policySamples: nnuePol?.metadata?.groups || pm?.metadata?.samples || 0
    };
  }

  const valueSamples = vm
    ? ((vm.metadata?.replaySamples || 0) + (vm.metadata?.selfplaySamples || 0))
    : 0;
  const policySamples = pm ? (pm.metadata?.samples || 0) : 0;
  return {
    engineType: vm ? 'MLP' : 'Heuristic',
    valueActive: !!vm,
    policyActive: !!pm,
    previewActive: !!nnuePrev,
    metaPriorsReplays: mp?.replaysParsed || 0,
    valueSamples,
    policySamples
  };
}
