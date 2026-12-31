# Two-minute walkthrough

Before recording:

- `pnpm bootstrap`, then set `RATE_LIMIT_WINDOW_MS=10000` in `.env` and run `pnpm dev`. The limit then recovers in 10
  seconds instead of 60, and the playground page shows that setting.
- A browser at http://localhost:3100, signed out. The README on GitHub in another tab, at the architecture diagram.
- A terminal in `apps/api` with a large font. The tests use their own database, so `pnpm dev` can keep running. They
  take about 40 seconds, so start them at 0:40 and show the result at 1:25.

| Time | On screen | Say |
| --- | --- | --- |
| 0:00 | Login page | "In a SaaS product all customers share one database, and one forgotten WHERE clause shows one customer the data of another. TenantForge is a core where that cannot happen by accident." |
| 0:15 | Sign in as the Acme owner. Open Projects, then switch to Globex in the workspace switcher: the list changes. Open Members | "One account, two workspaces. Switching gives me a new token, and the server checks that I am a member. My role is read from the database on every request. In Globex I am only a member, so there is no invite form and no page for API keys." |
| 0:40 | Switch back to Acme. Start `pnpm test isolation concurrency --reporters=default` in the terminal. API keys, create a key with both scopes, copy it | "A key is shown once. The database only has its SHA-256 hash. That is enough, because a key is 32 random bytes and nobody can guess it." |
| 1:00 | Playground: paste the key, burst of 120 with "wait and retry" on. Counters show 100 and 20, then the countdown, then the rest passes | "A hundred and twenty requests at once, on a plan that allows a hundred. Exactly a hundred pass and twenty get a 429. The page waits for Retry-After and then sends the rest. I shortened the window to ten seconds for this video. The count is one Lua script in Redis, so it is exact, also with several servers." |
| 1:25 | Terminal: the tests passing | "These tests use one customer's login against another customer's ids, on every route. And these make requests collide on purpose: two owners demoting each other, one key rotated five times at once. I took each lock out to see that its test fails." |
| 1:45 | README, architecture diagram | "Every request passes four guards, and Postgres checks the tenant again. One trade-off: if Redis is down, the API lets requests through instead of going down with it. Only login is refused, because there the limit stops password guessing." |
| 1:55 | README, top | "The README has the query plans, the test results and what is not covered. Thanks for watching." |
