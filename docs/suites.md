# Test suites

## Smoke suite

Happy paths only. Negative and edge cases are in the API suite below.

| Spec | Covers |
| --- | --- |
| `api/health.spec.ts` | Health endpoint reports the service and database as ok |
| `ui/public.spec.ts` | Landing page, links to the login form and the privacy page |
| `ui/auth.spec.ts` | Log in, log out; after logout, Back stays on the login page and a copy of the old session cookie opens neither the app nor the API; a crafted login link cannot redirect to another site |
| `ui/navigation.spec.ts` | Home loads, primary navigation reaches every section |
| `ui/applications.spec.ts` | Board and list views, add an application, open its details |

## UI flows

Full user journeys beyond the happy paths, each on its own records. Every flow checks what the user sees and, where it matters, what reached the API.

| Spec | Covers |
| --- | --- |
| `ui/application-lifecycle.spec.ts` | Edit details, record that you applied, archive and reopen from Closed, delete after confirming. The Add form names missing fields and sends nothing; closing it with unsaved input asks first, and declining keeps the draft even on a second Escape. A second submit while the first save is still in flight adds nothing: the button reads Saving… and is disabled, and exactly one application is saved. Markup in a title or notes is shown as text and never runs (stored XSS) |
| `ui/find-applications.spec.ts` | Search narrows the board, lives in the URL and survives a reload; the priority filter combines with search; a search with `_` shows only the card that contains it; a link opens an application's details, and a link to a missing one says so |
| `ui/settings.spec.ts` | A new display name is saved and Home greets the user by it (restored afterwards); display name and password rules are enforced before anything is sent; Download JSON and Download CSV contain the user's applications |
| `ui/failure-states.spec.ts` | A save that fails (server error, a non-JSON proxy page, or a dropped connection) keeps the draft, says why, and saves on the next click once the connection is back. A board whose data fails to load says so in each stage instead of showing it empty, and Retry loads it |
| `ui/concurrent-edits.spec.ts` | An edit form opened in one tab and saved after another tab changed the same application keeps that change |
| `ui/dates-time-zones.spec.ts` | Applied and follow-up dates picked in a browser at UTC+14 or UTC-11 show the same days when reopened there; the same days show in the other zone and the API holds them as those days |
| `ui/add-form-phone.spec.ts` | On a 390 x 844 touch screen, the Add form fits without sideways scrolling, every control is on screen and at least 24 x 24 pixels, and a tapped-in application saves. Field text is at least 16px, so Safari on iPhone does not zoom in on focus |

## Session expiry

An access token expires an hour after sign-in. `session/session-expiry.spec.ts` signs in once through the API, which returns a bearer token and sets the browser's session cookie, opens the applications page and leaves it open until 90 seconds past the token's expiry. Then:

- the expired token alone is refused with `401 UNAUTHORIZED`;
- the tab that stayed open still adds an application, with no new sign-in;
- loading another page keeps the user signed in.

A run takes just over an hour, so it is not part of `pnpm test`. It runs weekly and on demand (`.github/workflows/session-expiry.yml`, `pnpm test:session-expiry` locally), never at the same time as the nightly, and without retries.

## Account lifecycle

`account/account-lifecycle.spec.ts` follows a throwaway account from sign-up to deletion, through the API:

- sign-up signs the account in at once; it starts with no applications, is not a demo, and saves one;
- a wrong current password is a `400` field error, not a `401`, and the session keeps working;
- a password change ends the old token and returns a new one; afterwards only the new password signs in;
- password changes and deletion share 5 password checks per 15 minutes: the sixth is refused with `429`, even with the right password;
- deletion needs `DELETE` typed out; once deleted, the token is refused and the login no longer works.

The test spends the password-check budget, so it waits out the window before deleting the account (about 15 minutes in all). If it fails earlier, it still deletes the account. It is not part of `pnpm test`: it runs weekly and on demand (`.github/workflows/account-lifecycle.yml`, `pnpm test:account-lifecycle` locally), without retries, since a retry would sign up again.

## Rate limits

Sign-in allows 10 wrong passwords per email and 20 requests per IP, each per 15 minutes. `limits/rate-limits.spec.ts` uses no account, only random emails that were never registered:

- ten wrong passwords for one email answer `401 INVALID_CREDENTIALS`, the eleventh `429 RATE_LIMITED` with a `Retry-After` inside the window;
- the same email in capitals is refused too, while another email still gets `401`;
- requests that each claim a different client IP in `X-Forwarded-For` still reach the per-IP limit, so the header cannot be used to get around it.

Reaching the limits blocks sign-in from that machine for up to 15 minutes, so it is not part of `pnpm test`. It runs weekly and on demand on its own runner (`.github/workflows/rate-limits.yml`, `pnpm test:rate-limits` locally), without retries.

## API suite

| Spec | Covers |
| --- | --- |
| `api/auth.spec.ts` | Login returns a bearer token that authorizes requests and the same token altered is refused; the session cookie flags; logout with that token ends the session |
| `api/account.spec.ts` | Signed-in account, 401 without a session, JSON and CSV export; commas, quotes, line breaks, accents, emoji and CJK text come back from the CSV export exactly as saved |
| `api/isolation.spec.ts` | A second account cannot read, search for, export, update or delete another account's application: every attempt answers 404, and the owner's copy stays unchanged |
| `api/dashboard.spec.ts` | Summary counts an application in its stage, source and due follow-ups; 401 without a session |
| `api/applications.spec.ts` | Create with defaults, read, partial update, applied and closed dates on stage changes, delete |
| `api/applications-search.spec.ts` | A search with `%`, `_`, `\`, `'` or `"` finds only the applications that contain that character |
| `api/applications-list.spec.ts` | Search with pagination meta, stage filter, sort, empty page past the end; paging through rows that tie on the sort key returns each row once; page size 1 to 100, anything else refused |
| `api/security.spec.ts` | Server-owned fields refused on create and update, a prototype pollution payload, malformed and oversized bodies, forged and malformed bearer tokens, CSV formula injection, cross-site cookie writes, security headers and HSTS |
| `api/applications-fields.spec.ts` | Field limits on create and update: 200 characters for company, title and location (an emoji counts as one), 10 tags of up to 40 characters, one over each refused with its field path and a refused update changing nothing; blank company or title refused; surrounding spaces trimmed; blank and repeated tags dropped; a minimum salary above the maximum refused, also when an update sends only one side |
| `api/applications-errors.spec.ts` | Validation errors with field paths, malformed and unknown ids, 401 on every call without a session |
| `api/concurrent-edits.spec.ts` | Partial updates to different fields sent at the same moment all persist, none overwrites another |

### Known issues

Tests for known defects assert the correct behavior and are marked `test.fail()`, so the suite stays green while the defect exists and turns red once it is fixed, as a reminder to remove the marker.

None open. Fixed after these tests found them:

- **Lost update from an older edit form.** Edit details sent every field on save, so a form opened before a change made in another tab wrote the old value back. It now sends only the fields that changed. `ui/concurrent-edits.spec.ts`.
- **A picked date moved by a day in a distant time zone.** Dates were saved at noon in the browser's time zone: March 15 picked at UTC+14 showed as March 14 at UTC-11. They are now calendar days, the same everywhere. `ui/dates-time-zones.spec.ts`.
- **Search treated `%`, `_` and `\` as a pattern.** `%` matched any text, `_` any character, and `\` matched nothing. `api/applications-search.spec.ts`, `ui/find-applications.spec.ts`.
- **The Add form zoomed in on iPhone.** Its fields used 15px text. `ui/add-form-phone.spec.ts`.

## Visual regression

`tests/visual/pages.spec.ts` compares 12 screens with committed baselines: the landing, login and privacy pages; Home, the board, the list, an application's details, the Add form and Settings; and Home, the board and details at phone size.

- **Fixed data.** Signed-in pages are served from fictional applications through a stubbed API (`src/visual/`), validated against the same strict schemas as the real API, and the clock is frozen. A screenshot changes only when the interface does. The stub refuses writes.
- **No real account in an image.** The server renders the signed-in email in the sidebar, which the stub cannot replace, so it is swapped for the fictional account's email before every screenshot.
- **Exact match.** Any pixel that differs fails. A tolerance of 0.1% let a changed job title through, because a few letters of small text are fewer pixels than that.
- **One renderer.** Fonts render differently on each operating system, so baselines are made and compared only inside the pinned Playwright Linux image: `pnpm test:visual` locally, and a container job in the nightly. On a failure, the nightly uploads only the expected, actual and difference images.

## Contract tests (Pact)

Consumer-driven contract tests for the applications API, using Pact specification v4 and no broker.

1. **Consumer** (`contract-consumer`): `src/contracts/applications.client.ts` is a small typed client that serves as a reference consumer, the way a front end or integration would call the API. Its tests run it against Pact's mock server and write the contract to `pacts/`. The contract names only the fields the client reads, so the provider can add fields without breaking it.
2. **Provider** (`contract-provider`): replays every interaction against `BASE_URL`. State handlers create the records an interaction needs through the public API and inject their ids into the request path. A request filter swaps the contract's placeholder token for a real one. Every record the run creates is deleted after each interaction.

| Interaction | Provider state | Expected |
| --- | --- | --- |
| First page of applications | the user has applications | 200, list with pagination meta |
| Read one application | an application exists | 200 |
| Create an application | none | 201 |
| Mark an application as applied | an application exists | 200, `appliedAt` set |
| Delete an application | an application exists | 204 |
| Read an application that does not exist | none | 404 `NOT_FOUND` |
| Create without a company | none | 400 `VALIDATION_ERROR` |
| List without a token | none | 401 `UNAUTHORIZED` |

## Accessibility

`tests/a11y/pages.spec.ts` scans the landing, login and privacy pages signed out, and Home, the applications board and list, the add application dialog and settings signed in, with [axe](https://github.com/dequelabs/axe-core) against WCAG 2.2 A and AA.

- Scans wait for running animations to finish, so colors are measured as the user sees them once the page settles.
- Every violation, with the failing elements, is attached to the HTML report as `axe-violations.json`.
- Known issues (`src/a11y/known-issues.ts`) are matched by rule and the element's visible text, not by CSS classes, and show up as annotations on the test. A new violation fails the scan, and so does a known issue that no longer reproduces.

Automated rules cover only part of WCAG, so `tests/ui/keyboard.spec.ts` runs the main flows with the keyboard only: add an application, close the Add dialog with Escape, open a card with Enter and Space, move an application to another stage, and sort the list. Each step checks where focus is: inside a dialog when it opens, back on the control that opened it when it closes. Controls are reached with Tab, so one that drops out of the tab order fails the flow.

`tests/a11y/screen-reader.spec.ts` checks what a screen reader user navigates by and hears. axe runs only WCAG rules here, and landmark and heading order checks are best practices it leaves out.

- On the same six pages, there is one main landmark, its first heading is the page's only level 1 heading, and no heading skips a level. The outline is read from the accessibility tree, as a screen reader gets it.
- Moving between pages in the app announces the new page's title.
- A search announces how many applications match, in a polite live region.

Status messages after saving, archiving and updating the profile are found by their `status` role in the UI flows, so a message that stops being announced fails those tests.

