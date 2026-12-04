'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Search, X, Menu, User } from 'lucide-react';
import { ThemeToggle } from '@/components/theme/ThemeToggle';
import { MobileMenuDrawer } from '@/components/layout/MobileMenuDrawer';
import { useUser } from '@/components/auth/AuthProvider';
import { HelpButton } from '@/components/layout/HelpModal';
import { moduleTitle, NAV_ITEMS } from '@/lib/navigation';
import { useBottomBarItems } from '@/components/layout/MobileBottomBar';
import { useTodayCounters } from '@/components/dashboard/TodayCountersProvider';

interface MobileHeaderProps {
  onOpenFilter?: () => void;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  searchPlaceholder?: string;
}

export function MobileHeader({
  searchQuery = '',
  onSearchChange,
  searchPlaceholder = 'Поиск по номеру, имени...',
}: MobileHeaderProps) {
  const pathname = usePathname();
  const user = useUser();
  const userInitials = user.userName ? user.userName.slice(0, 2).toUpperCase() : null;
  const [isSearchOpen, setIsSearchOpen] = React.useState(false);
  const [isMenuDrawerOpen, setIsMenuDrawerOpen] = React.useState(false);
  const searchInputRef = React.useRef<HTMLInputElement>(null);

  const currentTitle = moduleTitle(pathname);

  // Точка на кнопке «Все разделы», если в разделах вне нижней панели есть дела
  const bottomBarItems = useBottomBarItems();
  const { badges } = useTodayCounters();
  const drawerHasWork = React.useMemo(() => {
    const inBar = new Set(bottomBarItems.map((i) => i.href));
    return NAV_ITEMS.some((item) => !inBar.has(item.href) && user.can(item.permission) && (badges[item.href] || 0) > 0);
  }, [bottomBarItems, badges, user]);

  const handleToggleSearch = () => {
    setIsSearchOpen((prev) => {
      const next = !prev;
      if (next) {
        setTimeout(() => searchInputRef.current?.focus(), 100);
      } else {
        onSearchChange?.('');
      }
      return next;
    });
  };

  // Закрытие поиска и меню при смене маршрута
  React.useEffect(() => {
    setIsSearchOpen(false);
    setIsMenuDrawerOpen(false);
  }, [pathname]);

  return (
    <>
      <MobileMenuDrawer
        isOpen={isMenuDrawerOpen}
        onClose={() => setIsMenuDrawerOpen(false)}
      />

      <header className="lg:hidden fixed top-3 left-3 right-3 z-40 h-14 rounded-2xl island-glass px-2 flex items-center justify-between shadow-md">
        {!isSearchOpen ? (
          <>
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={() => setIsMenuDrawerOpen(true)}
                data-tour="menu"
                className="relative w-10 h-10 rounded-xl flex items-center justify-center text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/60 dark:hover:bg-zinc-800/60 transition-colors active:scale-95 flex-shrink-0"
                title={drawerHasWork ? 'Все разделы: есть дела' : 'Все разделы'}
                aria-label={drawerHasWork ? 'Все разделы: есть дела' : 'Все разделы'}
              >
                <Menu className="w-5 h-5" strokeWidth={1.75} />
                {drawerHasWork && (
                  <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white dark:ring-zinc-900" aria-hidden="true" />
                )}
              </button>
              <h1 className="text-sm font-bold text-zinc-900 dark:text-zinc-100 tracking-tight truncate max-w-[150px] sm:max-w-xs">
                {currentTitle}
              </h1>
            </div>

            <div className="flex items-center gap-1">
              {onSearchChange && (
                <button
                  type="button"
                  onClick={handleToggleSearch}
                  data-tour="search"
                  className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-800/60 transition-colors island-interactive active:scale-95"
                  title="Поиск"
                  aria-label="Поиск"
                >
                  <Search className="w-5 h-5" strokeWidth={1.75} />
                </button>
              )}

              <HelpButton
                className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-800/60 transition-colors island-interactive active:scale-95"
                iconClassName="w-5 h-5"
              />

              <div className="flex items-center justify-center min-w-[40px] min-h-[40px]">
                <ThemeToggle />
              </div>

              <Link
                href="/profile"
                aria-label="Профиль"
                className="tap-target relative flex items-center justify-center w-8 h-8 rounded-full border border-zinc-200/60 dark:border-zinc-700/60 bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 font-semibold text-xs shrink-0 ml-1 active:scale-95 transition-transform"
                title={`Профиль: ${user.userName || 'Пользователь'}`}
              >
                {userInitials || <User className="w-4 h-4" strokeWidth={1.75} />}
              </Link>
            </div>
          </>
        ) : (
          <div className="w-full flex items-center gap-2 px-1">
            <Search className="w-4 h-4 text-zinc-500 dark:text-zinc-400 flex-shrink-0" strokeWidth={1.75} />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange?.(e.target.value)}
              placeholder={searchPlaceholder}
              className="flex-1 h-10 bg-transparent text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange?.('')}
                className="tap-target relative w-8 h-8 rounded-lg flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                aria-label="Очистить"
              >
                <X className="w-3.5 h-3.5" strokeWidth={2} />
              </button>
            )}
            <button
              type="button"
              onClick={handleToggleSearch}
              className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 island-interactive active:scale-95"
              aria-label="Закрыть поиск"
            >
              <X className="w-5 h-5" strokeWidth={1.75} />
            </button>
          </div>
        )}
      </header>

    </>
  );
}
