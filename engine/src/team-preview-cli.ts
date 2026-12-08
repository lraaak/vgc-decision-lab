import fs from 'fs';
import path from 'path';
import { Teams } from 'pokemon-showdown';
import { loadAndPackTeam } from './pokepaste.js';
import { recommendTeamPreview } from './ml/preview-net.js';
import { getMLModelSummary } from './ml/model-loader.js';

function findProjectRoot(): string {
  const candidates = [
    process.argv[1] ? path.resolve(path.dirname(process.argv[1]), '../..') : '',
    process.cwd(),
    path.resolve(process.cwd(), '..')
  ].filter(Boolean);

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'data/teams/team1.txt'))) {
      return dir;
    }
  }
  return process.cwd();
}

export interface TeamPreviewRequest {
  p1TeamPath?: string;
  p2TeamPath?: string;
  p1RawTeam?: string;
  p2RawTeam?: string;
  topK?: number;
}

export async function runTeamPreviewRecommendation(req: TeamPreviewRequest) {
  const startMs = Date.now();
  const root = findProjectRoot();

  let p1Packed = '';
  let p2Packed = '';

  if (req.p1RawTeam) {
    p1Packed = Teams.pack(Teams.import(req.p1RawTeam));
  } else {
    const p1Path = path.resolve(root, req.p1TeamPath || 'data/teams/team1.txt');
    p1Packed = (await loadAndPackTeam(p1Path)).packed;
  }

  if (req.p2RawTeam) {
    p2Packed = Teams.pack(Teams.import(req.p2RawTeam));
  } else {
    const p2Path = path.resolve(root, req.p2TeamPath || 'data/teams/team2.txt');
    p2Packed = (await loadAndPackTeam(p2Path)).packed;
  }

  const advice = recommendTeamPreview(p1Packed, p2Packed, req.topK || 3);
  return {
    ...advice,
    computeMs: Date.now() - startMs,
    mlEngine: getMLModelSummary()
  };
}

if (process.argv[1] && process.argv[1].includes('team-preview-cli')) {
  let req: TeamPreviewRequest = {};
  const arg = process.argv[2];
  if (arg && arg.startsWith('{')) {
    try {
      req = JSON.parse(arg);
    } catch {}
  }

  runTeamPreviewRecommendation(req)
    .then(res => console.log(JSON.stringify(res)))
    .catch(err => {
      console.error('Team preview recommendation failed:', err);
      process.exit(1);
    });
}
