// Все проверки, которым не нужны база и сеть: параллельно, с итогом и ненулевым кодом при сбое.
// Запуск: npm run verify (так же запускает GitHub Actions — .github/workflows/ci.yml)
// Новый scripts/verify-*.mjs попадает сюда сам; исключения — в SKIPPED с причиной.
import { execFile } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';

const SKIPPED = {
  'verify-all.mjs': 'сам запуск',
  'verify-billing-payroll.mjs': 'ходит в живую базу',
  'verify-e2e.mjs': 'импортирует модули с алиасом @/ и next/server',
  'verify-wallet-bulk-isolation.mjs': 'импортирует модули с алиасом @/ и next/server',
  'verify-payouts-isolation.mjs': 'проверяет разметку старой нижней панели',
};

const dir = fileURLToPath(new URL('.', import.meta.url));
const queue = readdirSync(dir).filter((f) => /^verify-.*\.mjs$/.test(f) && !(f in SKIPPED)).sort();
const total = queue.length;
const failed = [];

const run = (file) =>
  new Promise((resolve) => {
    execFile(process.execPath, ['--experimental-strip-types', '--no-warnings', dir + file], { cwd: dir + '..' }, (err, out, errOut) => {
      console.log(`${err ? 'FAIL' : 'ok  '} ${file}`);
      if (err) {
        failed.push(file);
        console.log(`${out}${errOut}`.trim());
      }
      resolve();
    });
  });

const worker = async () => {
  for (let file = queue.shift(); file; file = queue.shift()) await run(file);
};
await Promise.all(Array.from({ length: Math.max(2, availableParallelism()) }, worker));

console.log(failed.length ? `\nНе прошли (${failed.length} из ${total}): ${failed.join(', ')}` : `\nВсе проверки прошли: ${total}`);
process.exit(failed.length ? 1 : 0);
