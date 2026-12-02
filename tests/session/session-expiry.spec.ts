import { ApplicationsApi } from "@/api/applications.api";
import { expectApiError, expectJson } from "@/api/assertions";
import { ApplicationsEndpoint } from "@/api/endpoints/applications.endpoint";
import { AuthEndpoint, bearer } from "@/api/endpoints/auth.endpoint";
import { applicationListResponse, sessionResponse } from "@/api/schemas";
import { env } from "@/config/env";
import { buildApplication } from "@/data/application.factory";
import { expect, test } from "@/fixtures/test";

// Access tokens expire an hour after sign-in. Past that, a client holding only the token must be
// refused, while a browser keeps working: its session cookie holds what renews the token.
const PAST_EXPIRY_MS = 90_000;

test("an hour after sign-in the token is refused and the browser session renews", async ({
  page,
  playwright,
  baseURL,
  applicationsPage,
  homePage,
}) => {
  // One sign-in gives both: the bearer token in the body and the session cookie in this browser.
  const login = await new AuthEndpoint(page.request).login(env.userEmail, env.userPassword);
  const { accessToken, expiresAt } = (await expectJson(login, 200, sessionResponse)).data.session;
  const tokenOnly = await playwright.request.newContext({ baseURL, extraHTTPHeaders: bearer(accessToken) });
  const applicationsApi = new ApplicationsApi(page.request);

  try {
    await expectJson(await new ApplicationsEndpoint(tokenOnly).list(), 200, applicationListResponse);
    await applicationsPage.goto();
    await applicationsPage.expectLoaded();

    const wait = expiresAt * 1000 + PAST_EXPIRY_MS - Date.now();
    expect(wait, "the token lasts about an hour").toBeGreaterThan(50 * 60_000);

    await test.step(`leave the tab open for ${Math.round(wait / 60_000)} minutes`, async () => {
      await new Promise((resolve) => setTimeout(resolve, wait));
    });

    await test.step("the expired token is refused", async () => {
      await expectApiError(await new ApplicationsEndpoint(tokenOnly).list(), 401, "UNAUTHORIZED");
    });

    await test.step("the tab left open still saves", async () => {
      const application = buildApplication();
      const dialog = await applicationsPage.openAddDialog();
      await dialog.fill(application);
      await dialog.submit();
      await expect(applicationsPage.details.title).toHaveText(application.title);
      applicationsApi.track(applicationsPage.openApplicationId());
    });

    await test.step("loading a page keeps the user signed in", async () => {
      await homePage.goto();
      await homePage.expectLoaded();
    });
  } finally {
    await applicationsApi.deleteTracked();
    await tokenOnly.dispose();
  }
});
