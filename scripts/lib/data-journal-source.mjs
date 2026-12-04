/**
 * Текст журнала DataJournal для проверок по исходникам: `components/ui/DataJournal.tsx`
 * и его модули `components/ui/data-journal/*` (типы, константы, строки, карточки, меню, фильтры, сортировка).
 */
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

export function readDataJournalSource() {
  const parts = readdirSync(new URL('components/ui/data-journal/', root))
    .filter((name) => /\.(ts|tsx)$/.test(name))
    .sort()
    .map((name) => read(`components/ui/data-journal/${name}`));
  return [read('components/ui/DataJournal.tsx'), ...parts].join('\n');
}
