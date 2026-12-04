/**
 * Текст клиента API для проверок по исходникам: точка входа `lib/api/client.ts`,
 * ядро `lib/api/http.ts`, типы `lib/api/types.ts` и методы разделов `lib/api/modules/*.ts`.
 */
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

export function readApiClientSource() {
  const modules = readdirSync(new URL('lib/api/modules/', root))
    .filter((name) => name.endsWith('.ts'))
    .sort()
    .map((name) => read(`lib/api/modules/${name}`));
  return [read('lib/api/client.ts'), read('lib/api/http.ts'), read('lib/api/types.ts'), ...modules].join('\n');
}
