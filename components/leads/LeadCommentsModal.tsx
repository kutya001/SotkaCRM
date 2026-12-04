'use client';

import * as React from 'react';
import { History, Loader2, MessageSquareText, Send } from 'lucide-react';
import { Modal, ModalCallout } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Textarea } from '@/components/ui/Field';
import { EmployeeColorDot } from '@/components/ui/EmployeeBadge';
import { useToast } from '@/components/ui/Toast';
import { useUser } from '@/components/auth/AuthProvider';
import { api, type LeadCommentDto, type LeadHistoryDto } from '@/lib/api/client';
import { describeLeadEvent, type LeadEventDto } from '@/lib/leads/history';
import { formatDateTime } from '@/lib/utils/format';
import { cn } from '@/lib/utils/cn';

export interface LeadCommentsTarget {
  lead_id: string;
  client_name?: string | null;
  /** С какой ленты открыть: «Комментарий» в карточке — сразу комментарии и поле ввода */
  filter?: 'all' | 'comments' | 'events';
}

interface LeadCommentsModalProps {
  target: LeadCommentsTarget | null;
  onClose: () => void;
  /** Комментарий добавлен: страница обновляет «последний комментарий» лида */
  onAdded?: (leadId: string, comment: LeadCommentDto) => void;
}

const MAX_LENGTH = 4000;

type FeedFilter = 'all' | 'comments' | 'events';
const FILTERS: { id: FeedFilter; label: string }[] = [
  { id: 'all', label: 'Всё' },
  { id: 'comments', label: 'Комментарии' },
  { id: 'events', label: 'Изменения' },
];

type FeedItem = { kind: 'comment'; at: string; comment: LeadCommentDto } | { kind: 'event'; at: string; event: LeadEventDto };

/**
 * История лида: комментарии (кто и когда писал) и журнал изменений (057: что было → что стало, кто и когда)
 * одной лентой от старых к новым, фильтр «Всё / Комментарии / Изменения» и поле нового комментария.
 * Открывается кнопкой «Комментарий» в карточке лида и пунктом «История и комментарии» в меню строки.
 */
export function LeadCommentsModal({ target, onClose, onAdded }: LeadCommentsModalProps) {
  const { showToast } = useToast();
  const user = useUser();
  const myId = user.profile?.user_id;

  const [comments, setComments] = React.useState<LeadCommentDto[]>([]);
  const [history, setHistory] = React.useState<LeadHistoryDto | null>(null);
  const [filter, setFilter] = React.useState<FeedFilter>('all');
  const [historyAvailable, setHistoryAvailable] = React.useState(true);
  const [canComment, setCanComment] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  // Ошибка загрузки ленты — показывается в окне, а не как «пусто»
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [historyFailed, setHistoryFailed] = React.useState(false);
  const [reloadKey, setReloadKey] = React.useState(0);
  // Для какого лида уже выставлены фильтр и черновик: «Повторить» их не сбрасывает
  const initializedForRef = React.useRef<string | null>(null);
  const [draft, setDraft] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const listEndRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLTextAreaElement | null>(null);

  const leadId = target?.lead_id;

  React.useEffect(() => {
    if (!leadId) {
      initializedForRef.current = null;
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setHistoryFailed(false);
    setComments([]);
    setHistory(null);
    if (initializedForRef.current !== leadId) {
      initializedForRef.current = leadId;
      setFilter(target?.filter ?? 'all');
      setDraft('');
    }
    // Журнал изменений грузится рядом с комментариями; его ошибка не мешает ленте комментариев
    const historyLoad = api.leads.getHistory(leadId).catch(() => null);
    api.leads
      .getComments(leadId)
      .then(async (res) => {
        if (cancelled) return;
        setComments(res.comments);
        setHistoryAvailable(res.history_available);
        setCanComment(res.can_comment);
        const events = await historyLoad;
        if (cancelled) return;
        setHistory(events);
        setHistoryFailed(events === null);
      })
      .catch((err: any) => {
        if (!cancelled) setLoadError(err?.message || 'Не удалось загрузить комментарии');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // target?.filter читается только при открытии окна
  }, [leadId, reloadKey]);

  // Новые комментарии внизу: после загрузки и отправки лента прокручивается к последнему
  React.useEffect(() => {
    if (!loading) listEndRef.current?.scrollIntoView({ block: 'end' });
  }, [loading, comments.length, filter]);

  // Поле ввода в фокусе сразу — кнопка «Комментарий» ведет к быстрому добавлению
  React.useEffect(() => {
    if (!loading && canComment) inputRef.current?.focus({ preventScroll: true });
  }, [loading, canComment]);

  const feed = React.useMemo<FeedItem[]>(() => {
    const items: FeedItem[] = [];
    if (filter !== 'events') for (const c of comments) items.push({ kind: 'comment', at: c.created_at || '', comment: c });
    if (filter !== 'comments') for (const e of history?.events || []) items.push({ kind: 'event', at: e.created_at, event: e });
    return items.sort((a, b) => Date.parse(a.at || '0') - Date.parse(b.at || '0'));
  }, [comments, history, filter]);

  const lookups = React.useMemo(
    () => ({
      userName: (id: string) => history?.users[id],
      planName: (id: string) => history?.plans[id],
    }),
    [history]
  );

  if (!target || !leadId) return null;

  const handleSend = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      const res = await api.leads.addComment(leadId, text);
      setComments((prev) => (res.history_available ? [...prev, res.comment] : [res.comment]));
      setHistoryAvailable(res.history_available);
      setDraft('');
      onAdded?.(leadId, res.comment);
      showToast('Комментарий добавлен', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Не удалось добавить комментарий', 'error');
    } finally {
      setSending(false);
    }
  };

  const footer = canComment ? (
    <div className="w-full flex items-end gap-2">
      <Textarea
        ref={inputRef}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void handleSend();
          }
        }}
        rows={2}
        maxLength={MAX_LENGTH}
        placeholder="Новый комментарий: итог звонка, договоренности, следующий шаг..."
        aria-label="Новый комментарий"
        className="flex-1 min-h-[44px] text-sm"
      />
      <Button
        onClick={() => void handleSend()}
        loading={sending}
        disabled={!draft.trim()}
        size="icon"
        className="h-11 w-11 flex-shrink-0"
        title="Отправить (Ctrl+Enter)"
        aria-label="Отправить комментарий"
      >
        {!sending && <Send className="w-4 h-4" strokeWidth={1.75} />}
      </Button>
    </div>
  ) : loadError || loading ? undefined : (
    <p className="w-full text-[11px] text-zinc-500">
      Комментировать лид может ответственный, создатель лида и сотрудники с правом видеть все лиды — при праве на комментарий.
    </p>
  );

  return (
    <Modal
      open
      onClose={onClose}
      level={2}
      size="lg"
      tone="info"
      icon={MessageSquareText}
      title="История и комментарии"
      guardUnsaved
      subtitle={target.client_name || 'Лид'}
      footer={footer}
      bodyClassName="min-h-[40vh]"
      headerExtra={
        <div className="flex items-center gap-1.5" role="tablist" aria-label="Что показывать">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                'px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors',
                filter === f.id
                  ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 border-transparent'
                  : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      }
    >
      <div className="space-y-3" data-tour="lead-comments-list">
        {!historyAvailable && (
          <ModalCallout tone="warning">
            История комментариев включится после применения миграции 048 к базе. Пока новый комментарий заменяет текущий.
          </ModalCallout>
        )}

        {!loading && !loadError && historyFailed && filter !== 'comments' && (
          <ModalCallout tone="warning">Не удалось загрузить журнал изменений, показаны только комментарии.</ModalCallout>
        )}

        {loading ? (
          <div className="py-10 flex justify-center text-zinc-500 dark:text-zinc-400">
            <Loader2 className="w-5 h-5 animate-spin" strokeWidth={1.75} />
          </div>
        ) : loadError ? (
          <ModalCallout tone="danger" className="flex items-center justify-between gap-3">
            <span>{loadError}</span>
            <Button variant="secondary" size="sm" onClick={() => setReloadKey((k) => k + 1)}>
              Повторить
            </Button>
          </ModalCallout>
        ) : feed.length === 0 ? (
          <p className="py-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
            {filter === 'events'
              ? history?.history_available === false
                ? 'Журнал изменений включится после обновления базы (миграция 057)'
                : 'Изменений пока нет — журнал ведется с момента его включения'
              : filter === 'comments'
              ? 'Комментариев пока нет'
              : 'Пока пусто'}
          </p>
        ) : (
          feed.map((item) => {
            if (item.kind === 'event') {
              const e = item.event;
              const view = describeLeadEvent(e, lookups);
              const mineEvent = Boolean(myId && e.actor?.user_id === myId);
              return (
                <div
                  key={e.event_id}
                  className="rounded-2xl border border-dashed border-zinc-200 dark:border-zinc-700 px-3.5 py-2.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="flex items-center gap-1.5 min-w-0 text-zinc-500 dark:text-zinc-400">
                      <History className="w-3.5 h-3.5 flex-shrink-0" strokeWidth={1.75} />
                      <span className="font-semibold text-zinc-700 dark:text-zinc-200">{view.title}</span>
                      <span className="truncate">
                        · {e.actor ? (mineEvent ? 'Вы' : e.actor.name) : 'Система'}
                      </span>
                    </span>
                    <span className="tabular-nums text-zinc-500 dark:text-zinc-400 flex-shrink-0">{formatDateTime(e.created_at)}</span>
                  </div>
                  {view.lines.length > 0 && (
                    <ul className="space-y-0.5 text-xs text-zinc-600 dark:text-zinc-300">
                      {view.lines.map((l) => (
                        <li key={l.field} className="break-words">
                          <span className="text-zinc-500 dark:text-zinc-400">{l.label}: </span>
                          {e.event_type === 'updated' && (
                            <>
                              <span className="line-through decoration-zinc-400/70 text-zinc-500 dark:text-zinc-400">{l.from}</span>
                              <span className="text-zinc-500 dark:text-zinc-400"> → </span>
                            </>
                          )}
                          <span className="font-semibold text-zinc-800 dark:text-zinc-100">{l.to}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            }
            const c = item.comment;
            const mine = Boolean(myId && c.author?.user_id === myId);
            return (
              <div
                key={c.comment_id}
                className={cn(
                  'rounded-2xl border px-3.5 py-2.5 space-y-1',
                  mine
                    ? 'bg-blue-500/10 border-blue-500/20 ml-6'
                    : 'bg-zinc-100/70 dark:bg-zinc-800/50 border-zinc-200/60 dark:border-zinc-700/60 mr-6'
                )}
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="flex items-center gap-1.5 min-w-0 font-semibold text-zinc-700 dark:text-zinc-200">
                    {c.author ? <EmployeeColorDot color={c.author.color} size="xs" /> : null}
                    <span className="truncate">
                      {c.author ? (mine ? 'Вы' : c.author.short_name || c.author.full_name) : c.is_legacy ? 'Прежний комментарий' : 'Сотрудник удален'}
                    </span>
                  </span>
                  {c.created_at && (
                    <span className="tabular-nums text-zinc-500 dark:text-zinc-400 flex-shrink-0">{formatDateTime(c.created_at)}</span>
                  )}
                </div>
                <p className="text-sm leading-relaxed text-zinc-800 dark:text-zinc-100 whitespace-pre-wrap break-words">{c.body}</p>
              </div>
            );
          })
        )}
        <div ref={listEndRef} />
      </div>
    </Modal>
  );
}
