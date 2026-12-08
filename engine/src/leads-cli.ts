import fs from 'fs';
import path from 'path';
import { performLeadsAnalysis } from './leads.js';

async function main() {
  console.log('=== VGC Team Preview & Leads Analysis Suite ===');
  const p1Path = process.argv[2] || 'data/teams/team1.txt';
  const p2Path = process.argv[3] || 'data/teams/team2.txt';

  console.log(`P1 Team: ${p1Path}`);
  console.log(`P2 Team: ${p2Path}\n`);

  const start = Date.now();
  const analysis = await performLeadsAnalysis(p1Path, p2Path, { topK: 3 });

  // Save to data/logs and web/public
  const outDir = path.resolve('data/logs');
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

  const webPublic = path.resolve('web/public');
  if (!fs.existsSync(webPublic)) fs.mkdirSync(webPublic, { recursive: true });

  const analysisJson = JSON.stringify(analysis, null, 2);
  fs.writeFileSync(path.join(outDir, 'leads_analysis.json'), analysisJson, 'utf-8');
  fs.writeFileSync(path.join(webPublic, 'leads_analysis.json'), analysisJson, 'utf-8');

  // Also save the primary top match as default match.json
  const defaultMatch = analysis.matches['0_0'];
  if (defaultMatch) {
    const matchJson = JSON.stringify(defaultMatch, null, 2);
    fs.writeFileSync(path.join(outDir, 'match.json'), matchJson, 'utf-8');
    fs.writeFileSync(path.join(webPublic, 'match.json'), matchJson, 'utf-8');
  }

  const elapsed = ((Date.now() - start) / 1000).toFixed(2);
  console.log(`\n✅ Leads Analysis completed in ${elapsed}s!`);
  console.log('Saved to data/logs/leads_analysis.json and web/public/leads_analysis.json.');
}

main().catch(err => {
  console.error('Lead analysis failed:', err);
  process.exit(1);
});
