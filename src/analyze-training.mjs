// Summarise data/training-log.jsonl into a learning curve.
import fs from 'node:fs';
import path from 'node:path';

const DATA = path.resolve(import.meta.dirname, '../data');
const lines = fs.readFileSync(path.join(DATA, 'training-log.jsonl'), 'utf8').trim().split('\n').filter(Boolean);
const rows = lines.map((l) => JSON.parse(l));
const blockSize = Number(process.argv[2] || 5);

console.log('block | games | wins | win% | avg guesses | learned');
let wins = 0;
for (let i = 0; i < rows.length; i += blockSize) {
  const block = rows.slice(i, i + blockSize);
  const w = block.filter((r) => r.won).length;
  wins += w;
  const avg = (block.reduce((s, r) => s + r.guesses, 0) / block.length).toFixed(1);
  console.log(
    `${String(i + 1).padStart(3)}-${String(i + block.length).padStart(3)} | ${String(block.length).padStart(5)} | ${String(w).padStart(4)} | ` +
    `${String(Math.round((w / block.length) * 100)).padStart(3)}% | ${avg.padStart(11)} | ${block.at(-1).learned}`
  );
}
console.log(`\ntotal: ${wins}/${rows.length} (${Math.round((wins / rows.length) * 100)}%), learned ${rows.at(-1)?.learned ?? 0}`);
