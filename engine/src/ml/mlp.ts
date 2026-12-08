import fs from 'fs';
import path from 'path';

export interface LayerWeights {
  inDim: number;
  outDim: number;
  activation: 'relu' | 'tanh' | 'linear';
  weights: number[]; // row-major: outDim * inDim
  biases: number[]; // outDim
}

export interface SerializedMLP {
  version: number;
  name: string;
  inputDim: number;
  mean: number[];
  std: number[];
  layers: LayerWeights[];
  metadata?: Record<string, any>;
}

export interface TrainOptions {
  epochs?: number;
  batchSize?: number;
  learningRate?: number;
  l2Reg?: number;
  valSplit?: number;
  patience?: number;
  loss?: 'mse' | 'huber';
  seed?: number;
  warmStart?: boolean;
  verbose?: boolean;
}

export interface TrainMetrics {
  bestEpoch: number;
  trainLoss: number;
  valLoss: number;
  valSignAccuracy: number;
  trainSamples: number;
  valSamples: number;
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

/**
 * Compact, zero-dependency Feedforward MLP with Adam optimizer, L2 regularization,
 * input standardization, validation early stopping, and <0.05ms JSON inference.
 */
export class FeedforwardMLP {
  public name: string;
  public inputDim: number;
  public mean: number[];
  public std: number[];
  public layers: LayerWeights[];
  public metadata: Record<string, any>;

  constructor(
    name: string,
    inputDim: number,
    hiddenDims: number[],
    outputActivation: 'tanh' | 'linear' = 'tanh',
    seed = 42
  ) {
    this.name = name;
    this.inputDim = inputDim;
    this.mean = new Array(inputDim).fill(0);
    this.std = new Array(inputDim).fill(1);
    this.layers = [];
    this.metadata = {};

    const rng = mulberry32(seed);
    let prevDim = inputDim;

    for (const hDim of hiddenDims) {
      this.layers.push(this.initLayer(prevDim, hDim, 'relu', rng));
      prevDim = hDim;
    }
    this.layers.push(this.initLayer(prevDim, 1, outputActivation, rng));
  }

  private initLayer(
    inDim: number,
    outDim: number,
    activation: 'relu' | 'tanh' | 'linear',
    rng: () => number
  ): LayerWeights {
    // He initialization for ReLU, Xavier for tanh/linear
    const scale = activation === 'relu'
      ? Math.sqrt(2.0 / Math.max(1, inDim))
      : Math.sqrt(1.0 / Math.max(1, inDim));

    const weights = new Array<number>(outDim * inDim);
    for (let i = 0; i < weights.length; i++) {
      // Approximate normal via Box-Muller
      const u1 = Math.max(1e-7, rng());
      const u2 = rng();
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      weights[i] = z * scale;
    }
    const biases = new Array<number>(outDim).fill(0);
    return { inDim, outDim, activation, weights, biases };
  }

  /**
   * Fits feature standardization (mean & std) on training inputs.
   */
  public fitNormalizer(xs: number[][]): void {
    const n = xs.length;
    if (n === 0) return;

    const mean = new Array(this.inputDim).fill(0);
    for (let i = 0; i < n; i++) {
      const row = xs[i];
      for (let d = 0; d < this.inputDim; d++) {
        mean[d] += row[d] || 0;
      }
    }
    for (let d = 0; d < this.inputDim; d++) mean[d] /= n;

    const variance = new Array(this.inputDim).fill(0);
    for (let i = 0; i < n; i++) {
      const row = xs[i];
      for (let d = 0; d < this.inputDim; d++) {
        const diff = (row[d] || 0) - mean[d];
        variance[d] += diff * diff;
      }
    }

    const std = new Array(this.inputDim).fill(1);
    for (let d = 0; d < this.inputDim; d++) {
      const s = Math.sqrt(variance[d] / Math.max(1, n));
      // Floor std at 0.25 so sparse/rare features (e.g. Tailwind/Trick Room) are never exploded 20x
      std[d] = Math.max(0.25, s);
    }

    this.mean = mean;
    this.std = std;
  }

  private normalize(x: number[]): number[] {
    const out = new Array<number>(this.inputDim);
    for (let d = 0; d < this.inputDim; d++) {
      const v = (x[d] || 0) - this.mean[d];
      out[d] = Math.max(-4, Math.min(4, v / this.std[d]));
    }
    return out;
  }

  /**
   * Fast scalar forward pass (<0.05 ms).
   */
  public predict(x: number[]): number {
    let cur = this.normalize(x);

    for (let l = 0; l < this.layers.length; l++) {
      const layer = this.layers[l];
      const { inDim, outDim, weights, biases, activation } = layer;
      const next = new Array<number>(outDim);

      for (let o = 0; o < outDim; o++) {
        let sum = biases[o];
        const rowOffset = o * inDim;
        for (let i = 0; i < inDim; i++) {
          sum += weights[rowOffset + i] * cur[i];
        }
        if (activation === 'relu') {
          next[o] = sum > 0 ? sum : 0;
        } else if (activation === 'tanh') {
          next[o] = Math.tanh(sum);
        } else {
          next[o] = sum;
        }
      }
      cur = next;
    }

    return cur[0] ?? 0;
  }

  /**
   * Forward pass returning cached pre-activations and activations for backprop.
   */
  private forwardCache(xNorm: number[]): { zs: number[][]; as: number[][] } {
    const zs: number[][] = [];
    const as: number[][] = [xNorm];
    let cur = xNorm;

    for (let l = 0; l < this.layers.length; l++) {
      const { inDim, outDim, weights, biases, activation } = this.layers[l];
      const z = new Array<number>(outDim);
      const a = new Array<number>(outDim);

      for (let o = 0; o < outDim; o++) {
        let sum = biases[o];
        const rowOffset = o * inDim;
        for (let i = 0; i < inDim; i++) {
          sum += weights[rowOffset + i] * cur[i];
        }
        z[o] = sum;
        if (activation === 'relu') a[o] = sum > 0 ? sum : 0;
        else if (activation === 'tanh') a[o] = Math.tanh(sum);
        else a[o] = sum;
      }

      zs.push(z);
      as.push(a);
      cur = a;
    }

    return { zs, as };
  }

  /**
   * Computes single-sample gradients dLoss/dW and dLoss/db for scalar loss given dLoss/dy.
   */
  public computeGradients(
    x: number[],
    dLossDy: number
  ): { dW: number[][]; dB: number[][]; yPred: number } {
    const xNorm = this.normalize(x);
    const { zs, as } = this.forwardCache(xNorm);
    const numLayers = this.layers.length;
    const dW: number[][] = this.layers.map(l => new Array(l.weights.length).fill(0));
    const dB: number[][] = this.layers.map(l => new Array(l.biases.length).fill(0));

    let delta = [dLossDy];

    for (let l = numLayers - 1; l >= 0; l--) {
      const layer = this.layers[l];
      const { inDim, outDim, weights, activation } = layer;
      const z = zs[l];
      const a = as[l + 1];
      const prevA = as[l];

      const dZ = new Array<number>(outDim);
      for (let o = 0; o < outDim; o++) {
        let actDeriv = 1.0;
        if (activation === 'relu') actDeriv = z[o] > 0 ? 1.0 : 0.0;
        else if (activation === 'tanh') actDeriv = 1.0 - a[o] * a[o];
        dZ[o] = delta[o] * actDeriv;
        dB[l][o] = dZ[o];

        const rowOffset = o * inDim;
        for (let i = 0; i < inDim; i++) {
          dW[l][rowOffset + i] = dZ[o] * prevA[i];
        }
      }

      if (l > 0) {
        const nextDelta = new Array<number>(inDim).fill(0);
        for (let o = 0; o < outDim; o++) {
          const rowOffset = o * inDim;
          const dzo = dZ[o];
          for (let i = 0; i < inDim; i++) {
            nextDelta[i] += weights[rowOffset + i] * dzo;
          }
        }
        delta = nextDelta;
      }
    }

    return { dW, dB, yPred: as[numLayers][0] };
  }

  /**
   * Trains the MLP using mini-batch Adam optimizer with L2 regularization and early stopping.
   */
  public train(
    xs: number[][],
    ys: number[],
    sampleWeights?: number[],
    options: TrainOptions = {}
  ): TrainMetrics {
    const n = xs.length;
    if (n === 0) {
      return { bestEpoch: 0, trainLoss: 0, valLoss: 0, valSignAccuracy: 0, trainSamples: 0, valSamples: 0 };
    }

    const epochs = options.epochs ?? 40;
    const batchSize = options.batchSize ?? 64;
    const lr = options.learningRate ?? 0.003;
    const l2Reg = options.l2Reg ?? 1e-4;
    const valSplit = options.valSplit ?? 0.15;
    const patience = options.patience ?? 8;
    const lossType = options.loss ?? 'mse';
    const rng = mulberry32(options.seed ?? 1337);

    // Deterministic shuffled indices
    const indices = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }

    const valCount = n >= 20 ? Math.max(1, Math.floor(n * valSplit)) : 0;
    const trainCount = n - valCount;
    const trainIdx = indices.slice(0, trainCount);
    const valIdx = indices.slice(trainCount);

    // Fit normalizer on training split only when training fresh (keep existing normalizer on warmStart!)
    if (!options.warmStart) {
      this.fitNormalizer(trainIdx.map(i => xs[i]));
    }

    // Adam moment buffers
    const mW = this.layers.map(l => new Array(l.weights.length).fill(0));
    const vW = this.layers.map(l => new Array(l.weights.length).fill(0));
    const mB = this.layers.map(l => new Array(l.biases.length).fill(0));
    const vB = this.layers.map(l => new Array(l.biases.length).fill(0));
    const beta1 = 0.9;
    const beta2 = 0.999;
    const eps = 1e-8;
    let step = 0;

    let bestValLoss = Infinity;
    let bestEpoch = 0;
    let staleEpochs = 0;
    let bestLayersSnapshot: LayerWeights[] = this.cloneLayers();

    const evalSplit = (splitIdx: number[]): { loss: number; signAcc: number } => {
      if (splitIdx.length === 0) return { loss: 0, signAcc: 0 };
      let lossSum = 0;
      let wSum = 0;
      let signHits = 0;
      let signTotal = 0;

      for (const idx of splitIdx) {
        const pred = this.predict(xs[idx]);
        const target = ys[idx];
        const w = sampleWeights ? sampleWeights[idx] : 1.0;
        const err = pred - target;

        if (lossType === 'huber') {
          const absErr = Math.abs(err);
          const huber = absErr <= 0.5 ? 0.5 * err * err : 0.5 * (absErr - 0.25);
          lossSum += huber * w;
        } else {
          lossSum += err * err * w;
        }
        wSum += w;

        if (Math.abs(target) > 0.05) {
          signTotal++;
          if ((pred >= 0 && target >= 0) || (pred < 0 && target < 0)) signHits++;
        }
      }

      return {
        loss: lossSum / Math.max(1e-8, wSum),
        signAcc: signTotal > 0 ? signHits / signTotal : 0
      };
    };

    // If warm-starting from an existing Champion, anchor bestValLoss to its current performance so we never regress
    if (options.warmStart && valIdx.length > 0) {
      const initVal = evalSplit(valIdx);
      bestValLoss = initVal.loss;
      bestEpoch = 0;
      bestLayersSnapshot = this.cloneLayers();
      if (options.verbose) {
        console.log(`  [WarmStart] initial valLoss=${initVal.loss.toFixed(4)} | valSignAcc=${(initVal.signAcc * 100).toFixed(1)}%`);
      }
    }

    for (let ep = 1; ep <= epochs; ep++) {
      // Smooth Cosine Learning Rate Decay (with 3-epoch linear warmup on warmStart so cold Adam moments never spike!)
      const cosineScale = 0.1 + 0.9 * 0.5 * (1 + Math.cos((Math.PI * (ep - 1)) / Math.max(1, epochs)));
      const warmupScale = options.warmStart && ep <= 3 ? (0.15 + 0.85 * (ep / 3)) : 1.0;
      const lrEpoch = lr * cosineScale * warmupScale;

      // Shuffle trainIdx each epoch
      for (let i = trainIdx.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [trainIdx[i], trainIdx[j]] = [trainIdx[j], trainIdx[i]];
      }

      for (let bStart = 0; bStart < trainIdx.length; bStart += batchSize) {
        const bEnd = Math.min(trainIdx.length, bStart + batchSize);
        const bLen = bEnd - bStart;
        const gradW = this.layers.map(l => new Array(l.weights.length).fill(0));
        const gradB = this.layers.map(l => new Array(l.biases.length).fill(0));

        let weightTotal = 0;
        for (let bi = bStart; bi < bEnd; bi++) {
          const idx = trainIdx[bi];
          const w = sampleWeights ? sampleWeights[idx] : 1.0;
          weightTotal += w;

          // Forward + compute dLoss/dy
          const pred = this.predict(xs[idx]);
          const err = pred - ys[idx];
          let dLossDy: number;
          if (lossType === 'huber') {
            dLossDy = Math.abs(err) <= 0.5 ? err : 0.5 * Math.sign(err);
          } else {
            dLossDy = 2 * err;
          }

          const { dW, dB } = this.computeGradients(xs[idx], dLossDy * w);
          for (let l = 0; l < this.layers.length; l++) {
            const gW = gradW[l];
            const dlW = dW[l];
            for (let k = 0; k < gW.length; k++) gW[k] += dlW[k];
            const gB = gradB[l];
            const dlB = dB[l];
            for (let k = 0; k < gB.length; k++) gB[k] += dlB[k];
          }
        }

        const invW = 1.0 / Math.max(1e-8, weightTotal || bLen);
        step++;
        const bc1 = 1 - Math.pow(beta1, step);
        const bc2 = 1 - Math.pow(beta2, step);

        for (let l = 0; l < this.layers.length; l++) {
          const layer = this.layers[l];
          for (let k = 0; k < layer.weights.length; k++) {
            const g = gradW[l][k] * invW + l2Reg * layer.weights[k];
            mW[l][k] = beta1 * mW[l][k] + (1 - beta1) * g;
            vW[l][k] = beta2 * vW[l][k] + (1 - beta2) * g * g;
            const mHat = mW[l][k] / bc1;
            const vHat = vW[l][k] / bc2;
            layer.weights[k] -= (lrEpoch * mHat) / (Math.sqrt(vHat) + eps);
          }
          for (let k = 0; k < layer.biases.length; k++) {
            const g = gradB[l][k] * invW;
            mB[l][k] = beta1 * mB[l][k] + (1 - beta1) * g;
            vB[l][k] = beta2 * vB[l][k] + (1 - beta2) * g * g;
            const mHat = mB[l][k] / bc1;
            const vHat = vB[l][k] / bc2;
            layer.biases[k] -= (lrEpoch * mHat) / (Math.sqrt(vHat) + eps);
          }
        }
      }

      const trainEval = evalSplit(trainIdx);
      const valEval = valIdx.length > 0 ? evalSplit(valIdx) : trainEval;

      if (valEval.loss < bestValLoss - 1e-5) {
        bestValLoss = valEval.loss;
        bestEpoch = ep;
        bestLayersSnapshot = this.cloneLayers();
        staleEpochs = 0;
      } else {
        staleEpochs++;
      }

      if (options.verbose && (ep === 1 || ep % 5 === 0 || ep === epochs)) {
        console.log(
          `  [Epoch ${String(ep).padStart(2)}/${epochs}] trainLoss=${trainEval.loss.toFixed(4)} | valLoss=${valEval.loss.toFixed(4)} | valSignAcc=${(valEval.signAcc * 100).toFixed(1)}%`
        );
      }

      if (staleEpochs >= patience) {
        if (options.verbose) {
          console.log(`  Early stopping at epoch ${ep} (best epoch: ${bestEpoch})`);
        }
        break;
      }
    }

    this.layers = bestLayersSnapshot;
    const finalTrain = evalSplit(trainIdx);
    const finalVal = valIdx.length > 0 ? evalSplit(valIdx) : finalTrain;

    return {
      bestEpoch,
      trainLoss: Number(finalTrain.loss.toFixed(5)),
      valLoss: Number(finalVal.loss.toFixed(5)),
      valSignAccuracy: Number(finalVal.signAcc.toFixed(4)),
      trainSamples: trainCount,
      valSamples: valCount
    };
  }

  private cloneLayers(): LayerWeights[] {
    return this.layers.map(l => ({
      inDim: l.inDim,
      outDim: l.outDim,
      activation: l.activation,
      weights: [...l.weights],
      biases: [...l.biases]
    }));
  }

  public toJSON(): SerializedMLP {
    return {
      version: 1,
      name: this.name,
      inputDim: this.inputDim,
      mean: this.mean,
      std: this.std,
      layers: this.layers,
      metadata: this.metadata
    };
  }

  public saveToFile(filePath: string): void {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    // Atomic write (tmp + rename) so the live web UI never reads a partially written model during background training
    const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.toJSON(), null, 2), 'utf-8');
    fs.renameSync(tmpPath, filePath);
  }

  public static fromJSON(data: SerializedMLP): FeedforwardMLP {
    const mlp = new FeedforwardMLP(data.name, data.inputDim, [], 'linear');
    mlp.mean = data.mean;
    mlp.std = data.std;
    mlp.layers = data.layers;
    mlp.metadata = data.metadata || {};
    return mlp;
  }

  public static loadFromFile(filePath: string): FeedforwardMLP | null {
    if (!fs.existsSync(filePath)) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as SerializedMLP;
      return FeedforwardMLP.fromJSON(raw);
    } catch {
      return null;
    }
  }
}
