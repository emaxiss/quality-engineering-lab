import { randomUUID } from "node:crypto";
import type { APIRequestContext, PlaywrightWorkerArgs } from "@playwright/test";
import { bodyForMessage, expectApiError, expectJson, expectRateLimited } from "@/api/assertions";
import { AccountEndpoint } from "@/api/endpoints/account.endpoint";
import { ApplicationsEndpoint } from "@/api/endpoints/applications.endpoint";
import { AuthEndpoint, bearer } from "@/api/endpoints/auth.endpoint";
import {
  accountResponse,
  applicationResponse,
  passwordChangeResponse,
  sessionResponse,
  sessionSchema,
  signupResponse,
} from "@/api/schemas";
import { buildApplication } from "@/data/application.factory";
import { expect, test } from "@/fixtures/test";

// A throwaway account from sign-up to deletion. Password changes and account deletion share a
// budget of 5 password checks per 15 minutes, and the test spends it, so a run waits out the
// window before deleting the account.
const PASSWORD_CHECKS = 5;
const WINDOW_SECONDS = 15 * 60;
const WRONG_PASSWORD = "not-the-password-1";

type Playwright = PlaywrightWorkerArgs["playwright"];
interface Throwaway {
  email: string;
  password: string;
  deleted: boolean;
}

const newPassword = () => `pw-${randomUUID()}`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Deletes the account if the test did not get that far, so a failed run leaves nothing behind. */
async function removeLeftover(playwright: Playwright, baseURL: string | undefined, account: Throwaway): Promise<void> {
  if (account.deleted) return;
  const anonymous = await playwright.request.newContext({ baseURL });
  try {
    const login = await new AuthEndpoint(anonymous).login(account.email, account.password);
    if (login.status() === 401) return; // never created
    const { data } = sessionResponse.parse(await login.json());
    const owner = new AccountEndpoint(anonymous);
    const body = { confirm: "DELETE", password: account.password };
    let response = await owner.delete(body);
    if (response.status() === 429) {
      await sleep((Number(response.headers()["retry-after"]) + 2) * 1000);
      response = await owner.delete(body);
    }
    if (response.status() !== 204) {
      throw new Error(`Leftover test account ${data.user.id} not deleted: ${await bodyForMessage(response)}`);
    }
  } finally {
    await anonymous.dispose();
  }
}

test("a new account signs up, changes its password and deletes itself", async ({ playwright, baseURL }) => {
  const contexts: APIRequestContext[] = [];
  const newContext = async (headers?: Record<string, string>) => {
    const context = await playwright.request.newContext({ baseURL, extraHTTPHeaders: headers });
    contexts.push(context);
    return context;
  };
  const auth = new AuthEndpoint(await newContext());
  const account: Throwaway = { email: `qe-${randomUUID()}@example.com`, password: newPassword(), deleted: false };

  try {
    const firstToken = await test.step("sign-up signs the new account in at once", async () => {
      const { data } = await expectJson(await auth.signup(account.email, account.password), 201, signupResponse);
      expect(data.requiresEmailConfirmation).toBe(false);
      expect(data.user.email).toBe(account.email);
      return sessionSchema.shape.session.parse(data.session).accessToken;
    });

    const firstSession = await newContext(bearer(firstToken));
    const firstAccount = new AccountEndpoint(firstSession);

    await test.step("the account starts empty, is not a demo, and saves", async () => {
      const { data } = await expectJson(await firstAccount.get(), 200, accountResponse);
      expect(data).toMatchObject({ email: account.email, applicationCount: 0, isDemo: false, demoExpiresAt: null });
      await expectJson(
        await new ApplicationsEndpoint(firstSession).create(buildApplication()),
        201,
        applicationResponse,
      );
      expect((await expectJson(await firstAccount.get(), 200, accountResponse)).data.applicationCount).toBe(1);
    });

    await test.step("a wrong current password is a field error and keeps the session", async () => {
      const change = { currentPassword: WRONG_PASSWORD, newPassword: newPassword() };
      const error = await expectApiError(await firstAccount.changePassword(change), 400, "VALIDATION_ERROR");
      expect(error.details).toEqual([{ path: "currentPassword", message: "Current password is incorrect" }]);
      await expectJson(await firstAccount.get(), 200, accountResponse);
    });

    const oldPassword = account.password;

    const renewedToken = await test.step("a password change ends the old token and returns a new one", async () => {
      const change = { currentPassword: account.password, newPassword: newPassword() };
      const { data } = await expectJson(await firstAccount.changePassword(change), 200, passwordChangeResponse);
      account.password = change.newPassword;
      await expectApiError(await firstAccount.get(), 401, "UNAUTHORIZED");
      return sessionSchema.shape.session.parse(data.session).accessToken;
    });

    const owner = new AccountEndpoint(await newContext(bearer(renewedToken)));

    await test.step("only the new password signs in", async () => {
      await expectJson(await owner.get(), 200, accountResponse);
      await expectApiError(await auth.login(account.email, oldPassword), 401, "INVALID_CREDENTIALS");
      await expectJson(await auth.login(account.email, account.password), 200, sessionResponse);
    });

    const retryAfter =
      await test.step("a sixth password check in the window is refused, even a correct one", async () => {
        // The two password changes above spent the first two checks.
        for (let check = 3; check <= PASSWORD_CHECKS; check++) {
          const response = await owner.delete({ confirm: "DELETE", password: WRONG_PASSWORD });
          const error = await expectApiError(response, 400, "VALIDATION_ERROR");
          expect(error.details).toEqual([{ path: "password", message: "Password is incorrect" }]);
        }
        return expectRateLimited(await owner.delete({ confirm: "DELETE", password: account.password }), WINDOW_SECONDS);
      });

    await test.step(`wait ${Math.ceil(retryAfter / 60)} minutes for the window to end`, async () => {
      await sleep((retryAfter + 2) * 1000);
    });

    await test.step("deleting needs DELETE typed out, then ends the token and the login", async () => {
      const unconfirmed = await owner.delete({ confirm: "delete", password: account.password });
      const error = await expectApiError(unconfirmed, 400, "VALIDATION_ERROR");
      expect(error.details).toEqual([{ path: "confirm", message: "Type DELETE to confirm" }]);

      expect((await owner.delete({ confirm: "DELETE", password: account.password })).status()).toBe(204);
      account.deleted = true;
      await expectApiError(await owner.get(), 401, "UNAUTHORIZED");
      await expectApiError(await auth.login(account.email, account.password), 401, "INVALID_CREDENTIALS");
    });
  } finally {
    await removeLeftover(playwright, baseURL, account);
    await Promise.all(contexts.map((context) => context.dispose()));
  }
});
