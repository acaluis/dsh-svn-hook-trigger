# dsh-svn-hook-trigger

Receive SVN `post-commit` HTTP requests, inject `repo_url`, `revision`, `author`
and changed file lists into `dsh-workflow-orchestrator` task prompts, then
trigger the specified workflow.

The two plugins must be loaded in the same DSH host process. This plugin injects
the `workflowOrchestrator` Cordis service and calls it in process, so it does not
need a DSH browser cookie, an internal base URL, or a DSH API token.

## Endpoints

- `GET  /svn-hook/health`
- `POST /svn-hook/trigger`

## Authentication

`/svn-hook/health` is an anonymous liveness probe and returns only the plugin
name and version.

`/svn-hook/trigger` requires one of:

- `x-svn-hook-token: <SVN_HOOK_TOKEN>`
- `Authorization: Bearer <SVN_HOOK_TOKEN>`

`SVN_HOOK_TOKEN` must be non-empty. When it is unset, the plugin logs a warning
at startup and `/svn-hook/trigger` rejects every request with `503`; the route
never falls back to anonymous writes.

The route itself is registered with `auth: 'anonymous'` at the DSH WebServer
layer because an SVN server cannot hold a DSH browser session. The dedicated
`SVN_HOOK_TOKEN` check above is the authentication boundary for this endpoint.

## Environment variables

| Variable | Description |
| --- | --- |
| `SVN_HOOK_TOKEN` | Token expected from SVN hook requests |
| `DSH_WORKFLOW_ID` | Default workflow ID when request body omits `workflowId` |

These are referenced in `cordis.patch.yml` via `!!js process.env.*` and passed
into `apply(ctx, config)`.

## Request body

```json
{
  "workflowId": "wf-7e7cb822",
  "repo_url": "svn://svn-host/myrepo",
  "revision": "12345",
  "author": "ciengine",
  "changed": {
    "added": ["trunk/new.c"],
    "updated": ["trunk/main.c"],
    "deleted": ["trunk/old.c"]
  }
}