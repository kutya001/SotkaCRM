import { request } from '../http';
import type { OnboardingProgressDto, TrainingReportDto } from '../types';

/** Обучение по модулям: свой прогресс и отчет администратора */
export const onboardingApi = {
  getMine: () =>
    request<{ available: boolean; progress: OnboardingProgressDto[] }>('/api/v1/onboarding', {
      method: 'GET',
      bypassCache: true,
    }),
  save: (data: { tour_id: string; status: OnboardingProgressDto['status']; steps_seen: number; total_steps: number; tour_version?: number }) =>
    request<{ available: boolean }>('/api/v1/onboarding', { method: 'POST', body: JSON.stringify(data) }),
  getReport: () =>
    request<TrainingReportDto>('/api/v1/onboarding/report', { method: 'GET', bypassCache: true }),
};
