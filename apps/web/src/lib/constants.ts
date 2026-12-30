/** The access token's cookie. It outlives the token, so having it says nothing about its validity. */
export const SESSION_COOKIE = 'tf_access';

/** Carries the address of the page from src/proxy.ts to the server components. */
export const PATH_HEADER = 'x-tf-path';

/** From the seed data, for the "Use demo account" button. */
export const DEMO_ACCOUNT = { email: 'owner@acme.test', password: 'Password123!' };
