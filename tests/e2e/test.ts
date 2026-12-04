import { test as base } from '@playwright/test';
import { visitorAddress } from './support';

/**
 * The journeys' `test`: each journey reaches the app from its own client address, as if from its
 * own phone, so a long run does not trip the per-address sign-in limit (60 in 10 minutes, see
 * lib/services/rate-limit.ts). The per-account limits still apply, and are tested.
 */
export const test = base.extend({
  extraHTTPHeaders: async ({ extraHTTPHeaders }, provide) => {
    await provide({ ...extraHTTPHeaders, 'x-forwarded-for': visitorAddress() });
  },
});
