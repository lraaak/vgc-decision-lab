import fs from 'fs';
import path from 'path';
import { EntityNNUE, SerializedEntityNNUE } from './nnue.js';
import { EntityActionInput, SPARSE_ACTION_DIM, ACTION_FEATURE_DIM } from './entity-features.js';

export interface PolicyDecisionGroup {
  actions: EntityActionInput[];
  targetProbs: number[]; // sums to 1.0 (from PUCT visit counts or 1-hot human replay decision)
  weight?: number;
}

export interface PolicyTrainOptions {
  epochs?: number;
  batchSize?: number; // number of decision groups per batch
  learningRate?: number;
  weightDecay?: number;
  valSplit?: number;
  patience?: number;
  seed?: number;
  warmStart?: boolean;
  verbose?: boolean;
}

export interface PolicyTrainMetrics {
  bestEpoch: number;
  trainLoss: number;
  valLoss: number;
  valTop1Acc: number;
  valTop3Acc: number;
  trainGroups: number;
  valGroups: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function softmax(logits: number[], temperature = 1.0): number[] {
  if (logits.length === 0) return [];
  const invT = 1.0 / Math.max(0.05, temperature);
  let maxL = -Infinity;
  for (const l of logits) if (l * invT > maxL) maxL = l * invT;
  const exps = logits.map(l => Math.exp(l * invT - maxL));
  const sum = exps.reduce((a, b) => a + b, 0) || 1;
  return exps.map(e => e / sum);
}

/**
 * Listwise Softmax Cross-Entropy Entity Policy Network (AlphaZero policy loss):
 *   L(pi, z) = -sum_a pi(a) * log(softmax(z)_a)
 *   dL/dz_a  = softmax(z)_a - pi(a)
 * Used for both Action Policy (nnue_policy.json) and 6v6 Team Preview (nnue_preview.json).
 */
export class EntityPolicyNet {
  public core: EntityNNUE;

  constructor(
    name = 'vgc_entity_policy_regmc',
    sparseDim = SPARSE_ACTION_DIM,
    denseDim = ACTION_FEATURE_DIM,
    sparseEmbedDim = 64,
    denseHiddenDim = 32,
    hidden2Dim = 32,
    seed = 99
  ) {
    this.core = new EntityNNUE(
      name,
      sparseDim,
      denseDim,
      sparseEmbedDim,
      denseHiddenDim,
      hidden2Dim,
      'linear',
      seed
    );
  }

  public get metadata(): Record<string, any> {
    return this.core.metadata;
  }

  public set metadata(v: Record<string, any>) {
    this.core.metadata = v;
  }

  public scoreAction(action: EntityActionInput): number {
    return this.core.predict(action);
  }

  public scoreActions(actions: EntityActionInput[], temperature = 1.0): { logits: number[]; probs: number[] } {
    const logits = actions.map(a => this.core.predict(a));
    const probs = softmax(logits, temperature);
    return { logits, probs };
  }

  /**
   * Trains using exact Listwise Softmax Cross-Entropy over grouped candidate action sets.
   */
  public trainGroups(
    groups: PolicyDecisionGroup[],
    options: PolicyTrainOptions = {}
  ): PolicyTrainMetrics {
    const validGroups = groups.filter(g => g.actions.length >= 2 && g.actions.length === g.targetProbs.length);
    const n = validGroups.length;
    if (n === 0) {
      return { bestEpoch: 0, trainLoss: 0, valLoss: 0, valTop1Acc: 0, valTop3Acc: 0, trainGroups: 0, valGroups: 0 };
    }

    const epochs = options.epochs ?? 30;
    const batchSize = options.batchSize ?? 32;
    const lr = options.learningRate ?? 0.0025;
    const wd = options.weightDecay ?? 1e-3;
    const valSplit = options.valSplit ?? 0.15;
    const patience = options.patience ?? 7;
    const rng = mulberry32(options.seed ?? 2026);

    const indices = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }

    const valCount = n >= 12 ? Math.max(1, Math.floor(n * valSplit)) : 0;
    const trainCount = n - valCount;
    const trainIdx = indices.slice(0, trainCount);
    const valIdx = indices.slice(trainCount);

    if (!options.warmStart) {
      const flatInputs: EntityActionInput[] = [];
      for (const idx of trainIdx) {
        for (const a of validGroups[idx].actions) flatInputs.push(a);
      }
      this.core.fitNormalizer(flatInputs);
    }

    const E = this.core.sparseEmbedDim;
    const D = this.core.denseHiddenDim;
    const H1 = E + D;
    const H2 = this.core.hidden2Dim;

    const mEmbW = new Float64Array(this.core.embW.length);
    const vEmbW = new Float64Array(this.core.embW.length);
    const mEmbB = new Float64Array(E);
    const vEmbB = new Float64Array(E);
    const mDenseW = new Float64Array(this.core.denseW.length);
    const vDenseW = new Float64Array(this.core.denseW.length);
    const mDenseB = new Float64Array(D);
    const vDenseB = new Float64Array(D);
    const mH2W = new Float64Array(this.core.h2W.length);
    const vH2W = new Float64Array(this.core.h2W.length);
    const mH2B = new Float64Array(H2);
    const vH2B = new Float64Array(H2);
    const mOutW = new Float64Array(H2);
    const vOutW = new Float64Array(H2);
    let mOutB = 0;
    let vOutB = 0;
    const embRowStep = new Int32Array(this.core.sparseDim);

    const beta1 = 0.9;
    const beta2 = 0.999;
    const eps = 1e-8;
    let step = 0;

    const evalSplit = (splitIdx: number[]): { loss: number; top1: number; top3: number } => {
      if (splitIdx.length === 0) return { loss: 0, top1: 0, top3: 0 };
      let lossSum = 0;
      let wSum = 0;
      let top1Hits = 0;
      let top3Hits = 0;

      for (const idx of splitIdx) {
        const g = validGroups[idx];
        const w = g.weight ?? 1.0;
        const { probs } = this.scoreActions(g.actions);

        let ce = 0;
        let bestTargetIdx = 0;
        for (let k = 0; k < g.targetProbs.length; k++) {
          if (g.targetProbs[k] > g.targetProbs[bestTargetIdx]) bestTargetIdx = k;
          if (g.targetProbs[k] > 1e-8) {
            ce -= g.targetProbs[k] * Math.log(Math.max(1e-9, probs[k]));
          }
        }
        lossSum += ce * w;
        wSum += w;

        const ranked = probs
          .map((p, k) => ({ p, k }))
          .sort((a, b) => b.p - a.p)
          .map(x => x.k);
        if (ranked[0] === bestTargetIdx) top1Hits++;
        if (ranked.slice(0, 3).includes(bestTargetIdx)) top3Hits++;
      }

      return {
        loss: lossSum / Math.max(1e-8, wSum),
        top1: top1Hits / splitIdx.length,
        top3: top3Hits / splitIdx.length
      };
    };

    const snapshot = () => ({
      embW: [...this.core.embW],
      embB: [...this.core.embB],
      denseW: [...this.core.denseW],
      denseB: [...this.core.denseB],
      h2W: [...this.core.h2W],
      h2B: [...this.core.h2B],
      outW: [...this.core.outW],
      outB: this.core.outB
    });

    const restore = (s: ReturnType<typeof snapshot>) => {
      this.core.embW = s.embW;
      this.core.embB = s.embB;
      this.core.denseW = s.denseW;
      this.core.denseB = s.denseB;
      this.core.h2W = s.h2W;
      this.core.h2B = s.h2B;
      this.core.outW = s.outW;
      this.core.outB = s.outB;
    };

    let bestValLoss = Infinity;
    let bestEpoch = 0;
    let staleEpochs = 0;
    let bestSnap = snapshot();

    if (options.warmStart && valIdx.length > 0) {
      const initVal = evalSplit(valIdx);
      bestValLoss = initVal.loss;
      if (options.verbose) {
        console.log(`  [WarmStart] initial valCE=${initVal.loss.toFixed(4)} | top1=${(initVal.top1 * 100).toFixed(1)}%`);
      }
    }

    const adamStepVec = (
      params: number[],
      grads: Float64Array,
      m: Float64Array,
      v: Float64Array,
      invW: number,
      lrNow: number,
      bc1: number,
      bc2: number,
      decay: number
    ) => {
      for (let k = 0; k < params.length; k++) {
        const g = Math.max(-1, Math.min(1, grads[k] * invW));
        m[k] = beta1 * m[k] + (1 - beta1) * g;
        v[k] = beta2 * v[k] + (1 - beta2) * g * g;
        const mHat = m[k] / bc1;
        const vHat = v[k] / bc2;
        params[k] -= lrNow * (mHat / (Math.sqrt(vHat) + eps) + decay * params[k]);
      }
    };

    for (let ep = 1; ep <= epochs; ep++) {
      const cosineScale = 0.1 + 0.9 * 0.5 * (1 + Math.cos((Math.PI * (ep - 1)) / Math.max(1, epochs)));
      const warmupScale = options.warmStart && ep <= 3 ? (0.15 + 0.85 * (ep / 3)) : 1.0;
      const lrEpoch = lr * cosineScale * warmupScale;

      for (let i = trainIdx.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [trainIdx[i], trainIdx[j]] = [trainIdx[j], trainIdx[i]];
      }

      for (let bStart = 0; bStart < trainIdx.length; bStart += batchSize) {
        const bEnd = Math.min(trainIdx.length, bStart + batchSize);
        const gOutW = new Float64Array(H2);
        let gOutB = 0;
        const gH2W = new Float64Array(H2 * H1);
        const gH2B = new Float64Array(H2);
        const gDenseW = new Float64Array(D * this.core.denseDim);
        const gDenseB = new Float64Array(D);
        const gEmbB = new Float64Array(E);
        const gEmbRows = new Map<number, Float64Array>();
        let wTotal = 0;

        for (let bi = bStart; bi < bEnd; bi++) {
          const g = validGroups[trainIdx[bi]];
          const w = g.weight ?? 1.0;
          wTotal += w;

          const { probs } = this.scoreActions(g.actions);
          for (let k = 0; k < g.actions.length; k++) {
            const dLogit = (probs[k] - g.targetProbs[k]) * w;
            if (Math.abs(dLogit) < 1e-9) continue;

            const grads = this.core.computeGradients(g.actions[k], dLogit);
            gOutB += grads.dOutB;
            for (let o = 0; o < H2; o++) {
              gOutW[o] += grads.dOutW[o];
              gH2B[o] += grads.dH2B[o];
            }
            for (let o = 0; o < gH2W.length; o++) gH2W[o] += grads.dH2W[o];
            for (let o = 0; o < D; o++) gDenseB[o] += grads.dDenseB[o];
            for (let o = 0; o < gDenseW.length; o++) gDenseW[o] += grads.dDenseW[o];
            for (let o = 0; o < E; o++) gEmbB[o] += grads.dEmbB[o];

            for (const [rIdx, rGrad] of grads.dEmbRows.entries()) {
              let acc = gEmbRows.get(rIdx);
              if (!acc) {
                acc = new Float64Array(E);
                gEmbRows.set(rIdx, acc);
              }
              for (let e = 0; e < E; e++) acc[e] += rGrad[e];
            }
          }
        }

        const invW = 1.0 / Math.max(1e-8, wTotal);
        step++;
        const bc1 = 1 - Math.pow(beta1, step);
        const bc2 = 1 - Math.pow(beta2, step);

        adamStepVec(this.core.outW, gOutW, mOutW, vOutW, invW, lrEpoch, bc1, bc2, wd);
        const gOb = Math.max(-1, Math.min(1, gOutB * invW));
        mOutB = beta1 * mOutB + (1 - beta1) * gOb;
        vOutB = beta2 * vOutB + (1 - beta2) * gOb * gOb;
        this.core.outB -= lrEpoch * ((mOutB / bc1) / (Math.sqrt(vOutB / bc2) + eps));

        adamStepVec(this.core.h2W, gH2W, mH2W, vH2W, invW, lrEpoch, bc1, bc2, wd);
        adamStepVec(this.core.h2B, gH2B, mH2B, vH2B, invW, lrEpoch, bc1, bc2, 0);
        adamStepVec(this.core.denseW, gDenseW, mDenseW, vDenseW, invW, lrEpoch, bc1, bc2, wd);
        adamStepVec(this.core.denseB, gDenseB, mDenseB, vDenseB, invW, lrEpoch, bc1, bc2, 0);
        adamStepVec(this.core.embB, gEmbB, mEmbB, vEmbB, invW, lrEpoch, bc1, bc2, 0);

        for (const [rIdx, rGrad] of gEmbRows.entries()) {
          embRowStep[rIdx]++;
          const rBc1 = 1 - Math.pow(beta1, embRowStep[rIdx]);
          const rBc2 = 1 - Math.pow(beta2, embRowStep[rIdx]);
          const base = rIdx * E;
          for (let e = 0; e < E; e++) {
            const idx = base + e;
            const g = Math.max(-1, Math.min(1, rGrad[e] * invW));
            mEmbW[idx] = beta1 * mEmbW[idx] + (1 - beta1) * g;
            vEmbW[idx] = beta2 * vEmbW[idx] + (1 - beta2) * g * g;
            const mHat = mEmbW[idx] / rBc1;
            const vHat = vEmbW[idx] / rBc2;
            this.core.embW[idx] -= lrEpoch * (mHat / (Math.sqrt(vHat) + eps) + wd * 1.5 * this.core.embW[idx]);
          }
        }
      }

      const trainEval = evalSplit(trainIdx);
      const valEval = valIdx.length > 0 ? evalSplit(valIdx) : trainEval;

      if (valEval.loss < bestValLoss - 1e-5) {
        bestValLoss = valEval.loss;
        bestEpoch = ep;
        bestSnap = snapshot();
        staleEpochs = 0;
      } else {
        staleEpochs++;
      }

      if (options.verbose && (ep === 1 || ep % 5 === 0 || ep === epochs)) {
        console.log(
          `  [Epoch ${String(ep).padStart(2)}/${epochs}] trainCE=${trainEval.loss.toFixed(4)} | valCE=${valEval.loss.toFixed(4)} | top1=${(valEval.top1 * 100).toFixed(1)}% | top3=${(valEval.top3 * 100).toFixed(1)}%`
        );
      }

      if (staleEpochs >= patience) {
        if (options.verbose) console.log(`  Early stopping at epoch ${ep} (best epoch: ${bestEpoch})`);
        break;
      }
    }

    restore(bestSnap);
    const finalTrain = evalSplit(trainIdx);
    const finalVal = valIdx.length > 0 ? evalSplit(valIdx) : finalTrain;

    return {
      bestEpoch,
      trainLoss: Number(finalTrain.loss.toFixed(5)),
      valLoss: Number(finalVal.loss.toFixed(5)),
      valTop1Acc: Number(finalVal.top1.toFixed(4)),
      valTop3Acc: Number(finalVal.top3.toFixed(4)),
      trainGroups: trainCount,
      valGroups: valCount
    };
  }

  public toJSON(): SerializedEntityNNUE {
    return this.core.toJSON();
  }

  public saveToFile(filePath: string): void {
    this.core.saveToFile(filePath);
  }

  public static fromJSON(data: SerializedEntityNNUE): EntityPolicyNet {
    const net = new EntityPolicyNet(
      data.name,
      data.sparseDim,
      data.denseDim,
      data.sparseEmbedDim,
      data.denseHiddenDim,
      data.hidden2Dim
    );
    net.core = EntityNNUE.fromJSON(data);
    return net;
  }

  public static loadFromFile(filePath: string): EntityPolicyNet | null {
    if (!fs.existsSync(filePath)) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as SerializedEntityNNUE;
      return EntityPolicyNet.fromJSON(raw);
    } catch {
      return null;
    }
  }
}
