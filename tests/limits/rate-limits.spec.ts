import { randomUUID } from "node:crypto";
import { expectApiError, expectRateLimited } from "@/api/assertions";
import { AuthEndpoint } from "@/api/endpoints/auth.endpoint";
import { expect, test } from "@/fixtures/test";

// Sign-in limits: 10 wrong passwords per email and 20 requests per IP, each per 15 minutes.
// No account is used: the emails are random and never registered. These requests spend this
// machine's sign-in budget for the next 15 minutes, so the project runs alone.
const EMAIL_LIMIT = 10;
const IP_LIMIT = 20;
const WINDOW_SECONDS = 15 * 60;
const WRONG_PASSWORD = "not-the-password-1";

const unregisteredEmail = () => `nobody-${randomUUID()}@example.com`;
// Addresses reserved for documentation (TEST-NET-3), one per request.
const fakeIp = (n: number) => `203.0.113.${n}`;

test.describe("sign-in rate limits", () => {
  // The second test counts on the first having spent part of this IP's budget.
  test.describe.configure({ mode: "serial" });

  test("ten wrong passwords lock that email in any letter case, and no other", async ({ request }) => {
    const auth = new AuthEndpoint(request);
    const email = unregisteredEmail();

    for (let attempt = 1; attempt <= EMAIL_LIMIT; attempt++) {
      await expectApiError(await auth.login(email, WRONG_PASSWORD), 401, "INVALID_CREDENTIALS");
    }
    await expectRateLimited(await auth.login(email, WRONG_PASSWORD), WINDOW_SECONDS);
    await expectRateLimited(await auth.login(email.toUpperCase(), WRONG_PASSWORD), WINDOW_SECONDS);
    await expectApiError(await auth.login(unregisteredEmail(), WRONG_PASSWORD), 401, "INVALID_CREDENTIALS");
  });

  test("a faked X-Forwarded-For does not get around the per-IP limit", async ({ request }) => {
    // Invalid bodies: they count per IP but never reach the sign-in service.
    const statuses: number[] = [];
    for (let n = 1; n <= IP_LIMIT + 1; n++) {
      const response = await request.post("/api/v1/auth/login", {
        data: {},
        headers: { "X-Forwarded-For": fakeIp(n) },
      });
      statuses.push(response.status());
    }

    // This IP already spent part of its budget, so the refusals start before the last request.
    const firstRefused = statuses.indexOf(429);
    expect(firstRefused, "the limit is reached despite a new X-Forwarded-For on every request").toBeGreaterThanOrEqual(
      0,
    );
    expect(statuses).toEqual([
      ...Array<number>(firstRefused).fill(400),
      ...Array<number>(statuses.length - firstRefused).fill(429),
    ]);
    await expectRateLimited(
      await request.post("/api/v1/auth/login", { data: {}, headers: { "X-Forwarded-For": fakeIp(IP_LIMIT + 2) } }),
      WINDOW_SECONDS,
    );
  });
});
