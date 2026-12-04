'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { isRedirectError } from 'next/dist/client/components/redirect-error';
import { createClient } from '@/lib/supabase/server';
import { checkRateLimit, LOGIN_ATTEMPTS_POLICY, loginRateLimitKey } from '@/lib/api/rate-limit';

export interface AuthState {
  error?: string;
  success?: boolean;
}

/**
 * Аутентификация сотрудника по логину и паролю.
 * Внутренний email инкапсулирован через синтетический домен @internal.sotka.kg.
 */
export async function login(prevState: AuthState, formData: FormData): Promise<AuthState> {
  const loginInput = (formData.get('login') || formData.get('identifier') || formData.get('email')) as string;
  const password = formData.get('password') as string;

  if (!loginInput || !password) {
    return { error: 'Пожалуйста, заполните логин и пароль.' };
  }

  const cleanLogin = loginInput.trim().toLowerCase().replace(/^@/, '').replace(/@internal\.sotka\.kg$/, '');
  let shouldRedirect = false;

  // Лимит попыток на логин (общий с POST /api/v1/auth/login)
  const limit = await checkRateLimit(loginRateLimitKey('login', cleanLogin), LOGIN_ATTEMPTS_POLICY);
  if (!limit.success) {
    return { error: `Слишком много попыток входа. Повторите через ${Math.ceil(limit.retryAfter / 60)} мин.` };
  }

  try {
    const supabase = await createClient();

    // 1. Формирование синтетического email для Supabase Auth
    const syntheticEmail = `${cleanLogin}@internal.sotka.kg`;

    // 2. Аутентификация через Supabase Auth
    const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
      email: syntheticEmail,
      password,
    });

    if (authError || !authData.user) {
      if (authError?.message?.toLowerCase().includes('api key')) {
        return {
          error: 'Ошибка конфигурации: недействительный API-ключ Supabase (NEXT_PUBLIC_SUPABASE_ANON_KEY). Проверьте Environment Variables на Vercel.',
        };
      }

      // Заблокированные сотрудники забанены в GoTrue (миграция 029)
      if (authError?.message?.toLowerCase().includes('banned')) {
        return { error: 'Учетная запись отключена или заблокирована администратором.' };
      }

      // Единое сообщение: не раскрываем, существует ли логин
      return { error: 'Неверный логин или пароль.' };
    }

    // 3. Извлечение профиля сотрудника
    const { data: userProfile, error: profileError } = await supabase
      .from('users')
      .select('user_id, auth_id, login, full_name, role, is_active')
      .eq('auth_id', authData.user.id)
      .single();

    if (profileError || !userProfile) {
      await supabase.auth.signOut();
      return { error: 'Профиль сотрудника не найден в системе CRM.' };
    }

    // 4. Проверка флага активности
    if (!userProfile.is_active) {
      await supabase.auth.signOut();
      return { error: 'Учетная запись отключена или заблокирована администратором.' };
    }

    const cookieStore = await cookies();
    cookieStore.set('crm_role', userProfile.role, { path: '/', httpOnly: false, sameSite: 'lax', maxAge: 60 * 60 * 24 * 30 });
    cookieStore.set('crm_active', userProfile.is_active ? 'true' : 'false', { path: '/', httpOnly: false, sameSite: 'lax', maxAge: 60 * 60 * 24 * 30 });
    cookieStore.set('crm_user_name', encodeURIComponent(userProfile.full_name || 'Сотрудник CRM'), { path: '/', httpOnly: false, sameSite: 'lax', maxAge: 60 * 60 * 24 * 30 });
    cookieStore.set('crm_user_login', userProfile.login, { path: '/', httpOnly: false, sameSite: 'lax', maxAge: 60 * 60 * 24 * 30 });
    cookieStore.set('crm_user_id', userProfile.user_id, { path: '/', httpOnly: false, sameSite: 'lax', maxAge: 60 * 60 * 24 * 30 });

    shouldRedirect = true;
  } catch (err: unknown) {
    if (isRedirectError(err)) {
      throw err;
    }
    console.error('Ошибка аутентификации:', err);
    return { error: 'Ошибка сервера при авторизации. Попробуйте еще раз.' };
  }

  if (shouldRedirect) {
    revalidatePath('/', 'layout');
    redirect('/');
  }

  return {};
}

/**
 * Выход из системы
 */
export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  const cookieStore = await cookies();
  cookieStore.delete('crm_role');
  cookieStore.delete('crm_active');
  cookieStore.delete('crm_user_name');
  cookieStore.delete('crm_user_login');
  cookieStore.delete('crm_user_id');
  revalidatePath('/', 'layout');
  redirect('/login');
}
