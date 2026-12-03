import { NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import { apiSuccess, handleApiError } from '@/lib/api/handler';

/** Служебные cookies профиля, которые ставит вход (роль, имя, логин) */
const PROFILE_COOKIES = ['crm_role', 'crm_active', 'crm_user_name', 'crm_user_login', 'crm_user_id'];

/** Завершение сессии: выход в Supabase Auth и удаление служебных cookies профиля */
export async function POST(_req: NextRequest) {
  try {
    const supabase = await createClient();
    await supabase.auth.signOut();
    const cookieStore = await cookies();
    for (const name of PROFILE_COOKIES) cookieStore.delete(name);
    return apiSuccess({ success: true, message: 'Сессия успешно завершена' });
  } catch (err) {
    return handleApiError(err);
  }
}
