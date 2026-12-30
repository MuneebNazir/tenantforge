import { z } from 'zod';

export const PLANS = ['FREE', 'PRO'] as const;
export const planSchema = z.enum(PLANS);
export type Plan = z.infer<typeof planSchema>;

export interface PlanLimits {
  /** Requests allowed per sliding 60-second window on /v1/*. */
  readonly requestsPerMinute: number;
}

export const PLAN_LIMITS: Readonly<Record<Plan, PlanLimits>> = {
  FREE: { requestsPerMinute: 20 },
  PRO: { requestsPerMinute: 100 },
};
