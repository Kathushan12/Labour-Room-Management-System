# LRMS API specification

`openapi.json` is an OpenAPI 3.1 description of every REST route the API serves (SRS DEP-5),
including the ward settings (`PATCH /api/v1/wards/{id}`) and bed status changes
(`PATCH /api/v1/beds/{id}/maintenance`, `POST /api/v1/beds/{id}/cleaning/start|complete`).

- **Postman:** Import → File → `openapi.json`. Postman builds a collection from it. Set the
  collection's base URL to your API (for example `http://localhost:4000`), sign in with
  `POST /api/v1/auth/login`, then use the `accessToken` as a Bearer token. POST, PATCH and DELETE
  also need the `X-CSRF-Token` header (the `csrfToken` from the sign-in reply) and the `lrms_csrf`
  cookie.
- **Swagger UI or Redoc:** open `openapi.json` in any OpenAPI viewer.
- **Socket.IO events** (`alert:new`, `alert:state`, `bed:updated`, `alert:receipt`) are not REST
  and are described in [API_REFERENCE.md](../../API_REFERENCE.md).

## Keeping it up to date

The file is generated from the code: paths and methods from the running Express router; summaries,
roles and permissions from the route files; request bodies from the zod schemas the controllers
(or the services they call) validate with.

```powershell
pnpm --filter @lrms/shared build
pnpm --filter @lrms/api docs:openapi
npx prettier --write documentation/api/openapi.json
```

`apps/api/tests/unit/openapi-spec.test.ts` fails when a route is added, removed or renamed without
regenerating the file, and when the ward settings or bed status request bodies no longer match the
code.
