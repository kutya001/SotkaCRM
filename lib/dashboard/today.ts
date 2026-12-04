/**
 * «Мои дела на сегодня»: что ждет действия сотрудника — для блока на главной и счетчиков в меню.
 * Считает сервер (`GET /api/v1/dashboard/today`) по правам роли; здесь — тип ответа, пункты блока
 * со ссылками на нужные вкладки и числа для меню. Файл чистый: используется в браузере и в скриптах проверки.
 *
 * Ключа нет в ответе — пункт недоступен роли (не показывается). null — посчитать не удалось («—», а не 0).
 */

export interface PayrollToPay {
  /** Сотрудников с остатком к выплате */
  employees: number;
  /** Сумма остатков к выплате, сом */
  amount: number;
  /** Расчетный месяц ведомости «ГГГГ-ММ» */
  month: string;
}

export interface TodayCountersDto {
  /** Лиды вкладки «На сегодня»: встречи, звонки, отложенные и пробные со сроком сегодня или раньше */
  leads_due?: number | null;
  /** Новые лиды в статусе «Открыт» — для тех, кто назначает ответственного */
  leads_new?: number | null;
  /** Подключения, ожидающие подтверждения, — для тех, кто подтверждает */
  connections_pending?: number | null;
  /** Мои открытые задачи со сроком сегодня или раньше */
  tasks_due?: number | null;
  /** Остатки к выплате по ведомости текущего месяца — для того, кто проводит выплаты */
  payroll_to_pay?: PayrollToPay | null;
}

export type TodayItemKey = keyof TodayCountersDto;

export interface TodayItem {
  key: TodayItemKey;
  title: string;
  hint: string;
  /** Число дел; null — не удалось посчитать */
  count: number | null;
  /** Сумма (только «К выплате») */
  amount?: number | null;
  href: string;
  tone: 'blue' | 'amber' | 'emerald' | 'purple' | 'rose';
}

/** Ссылки «Моих дел» на вкладки модулей (страницы читают эти параметры адреса) */
export const TODAY_LINKS: Record<TodayItemKey, string> = {
  leads_due: '/leads?status=today',
  leads_new: `/leads?status=${encodeURIComponent('Открыт')}`,
  connections_pending: '/connections?tab=pending',
  tasks_due: '/tasks?tab=mine',
  payroll_to_pay: '/payouts?register=1',
};

const ORDER: TodayItemKey[] = ['leads_due', 'connections_pending', 'tasks_due', 'leads_new', 'payroll_to_pay'];

function countOf(value: unknown): number | null {
  const n = Number(value);
  return value === null || value === undefined || !Number.isFinite(n) || n < 0 ? null : Math.trunc(n);
}

/** Пункты блока «Мои дела на сегодня» в порядке важности (только доступные роли) */
export function todayItems(dto: TodayCountersDto | null | undefined): TodayItem[] {
  if (!dto) return [];
  const items: TodayItem[] = [];
  for (const key of ORDER) {
    if (!(key in dto)) continue;
    switch (key) {
      case 'leads_due':
        items.push({
          key,
          title: 'Лиды на сегодня',
          hint: 'Встречи, звонки, отложенные и пробные периоды, срок которых наступил',
          count: countOf(dto.leads_due),
          href: TODAY_LINKS[key],
          tone: 'blue',
        });
        break;
      case 'connections_pending':
        items.push({
          key,
          title: 'Ожидают подтверждения',
          hint: 'Подключения, которые нужно подтвердить или отклонить',
          count: countOf(dto.connections_pending),
          href: TODAY_LINKS[key],
          tone: 'emerald',
        });
        break;
      case 'tasks_due':
        items.push({
          key,
          title: 'Мои задачи на сегодня',
          hint: 'Срок сегодня или уже прошел',
          count: countOf(dto.tasks_due),
          href: TODAY_LINKS[key],
          tone: 'rose',
        });
        break;
      case 'leads_new':
        items.push({
          key,
          title: 'Новые лиды',
          hint: 'В статусе «Открыт»: обработайте и назначьте ответственного',
          count: countOf(dto.leads_new),
          href: TODAY_LINKS[key],
          tone: 'purple',
        });
        break;
      case 'payroll_to_pay': {
        const p = dto.payroll_to_pay;
        items.push({
          key,
          title: 'К выплате',
          hint: p ? `Остаток к выплате у ${p.employees} сотр. — ведомость за месяц` : 'Ведомость за месяц',
          count: p ? countOf(p.employees) : null,
          amount: p && Number.isFinite(Number(p.amount)) ? Number(p.amount) : null,
          href: TODAY_LINKS[key],
          tone: 'amber',
        });
        break;
      }
    }
  }
  return items;
}

/** Есть ли что делать: хотя бы один пункт с числом больше нуля */
export function hasTodayWork(items: readonly TodayItem[]): boolean {
  return items.some((i) => (i.count ?? 0) > 0);
}

/**
 * Числа в меню по разделам: «Лиды» — на сегодня и новые (множества не пересекаются: у «Открыт» нет срока),
 * «Подключения» — ожидают подтверждения, «Задачи» — мои на сегодня. Нулевые и неизвестные не показываются.
 */
export function navBadgeCounts(dto: TodayCountersDto | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  if (!dto) return out;
  const leads = (countOf(dto.leads_due) ?? 0) + (countOf(dto.leads_new) ?? 0);
  if (leads > 0) out['/leads'] = leads;
  const pending = countOf(dto.connections_pending) ?? 0;
  if (pending > 0) out['/connections'] = pending;
  const tasks = countOf(dto.tasks_due) ?? 0;
  if (tasks > 0) out['/tasks'] = tasks;
  return out;
}

/** Подпись числа в значке меню: больше 99 — «99+» */
export function badgeLabel(count: number): string {
  return count > 99 ? '99+' : String(count);
}

/** Пространства кэша API, после изменения которых меню перечитывает счетчики */
export const TODAY_NAMESPACES = ['leads', 'connections', 'tasks', 'payouts', 'dashboard'] as const;
