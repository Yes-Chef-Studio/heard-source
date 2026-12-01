# Heard on Cloudflare

Live at **https://heard.yeschef-dev.fyi**.

| Piece | Where |
|---|---|
| Worker `heard` | Routes the domain to the containers (`src/index.ts`) |
| App container (`basic`) | API on port 3000 + dashboard on 3001 (`app.Dockerfile`, `start.sh`) |
| Renderer container (`standard-2`, one instance) | Playwright screenshots; only the API can reach it, at `http://renderer.internal` |
| Database | Neon Postgres, AWS us-east-1 |
| Files | R2 bucket `heard` (Eastern North America) |

Containers run in Eastern North America (`ENAM`) to sit next to the database. The App
container sleeps after 30 quiet minutes and wakes on the next request in a few seconds.

## The widget on client sites

`/widget.js` is a small loader served from Cloudflare's edge. It checks the site, shows the tab, and
downloads the rest (`/widget/app.<hash>.js`) when someone reaches for the tab. Neither file needs
the App container. A visitor may keep the loader for five minutes after a deploy or a rollback.

The site check is cached at the edge for ten minutes (`src/site-check-cache.ts`). After changing a
key's allowed sites, load the page once, wait two minutes, then load it again. Submissions always use the
current list.

The App also remembers the answers itself (`src/site-answers.ts`), so visitors of client sites don't
wake it or wait on it. Changing a project in the dashboard clears them. After changing a key directly in the
database, a site can keep its old answer for up to a day.

## If it freezes

Every minute a cron asks both programs in the App container for an answer. After two failed checks in a row the
container is killed and started anew: about three minutes in all (`src/app-health.ts`). With the
GitHub secret `ALERT_WEBHOOK_URL` set (a Slack incoming webhook), Heard also says so there.

`GET /api/health` answers 200 or 503 from the last check, without waking the container, for an outside
uptime monitor. Don't point one at `/login`: that would keep the container awake all month.

To restart by hand: GitHub, Actions tab, "Deploy to Cloudflare", Run workflow (about 12 minutes).

## Deploying

Merging to `main` deploys automatically: the **Heard** checks run, then **Deploy to Cloudflare**
migrates the database, builds both images and deploys. To redeploy by hand: GitHub, Actions tab,
"Deploy to Cloudflare", Run workflow.

## Secrets (GitHub repository secrets)

| Name | What |
|---|---|
| `CLOUDFLARE_API_TOKEN` | Token `heard-deploy`. **Expires 2027-11-18**: make a new one before then |
| `CLOUDFLARE_ACCOUNT_ID` | Yes Chef's Cloudflare account |
| `DATABASE_URL` | Neon connection string (pooling off) |
| `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY` | R2 API token for the `heard` bucket |
| `ALERT_WEBHOOK_URL` | Optional. Slack incoming webhook told when Heard goes down or comes back |
| `BETTER_AUTH_SECRET`, `CAPTURE_SUBMIT_TOKEN_SECRET`, `RENDERER_SECRET` | Random; changing `BETTER_AUTH_SECRET` signs everyone out |

The deploy copies these into the Worker as secrets; the Worker passes them to the containers.

## Accounts

Sign-up is off. Add people from a machine with the repo, pointing at the production database:

    cd app/apps/server
    DATABASE_URL='<neon string>' BETTER_AUTH_SECRET='<same as production>' \
      BETTER_AUTH_URL=https://heard.yeschef-dev.fyi CORS_ORIGINS=https://heard.yeschef-dev.fyi \
      bun scripts/users.ts add someone@yeschef.studio "Their Name"

## Checking locally

    npm ci && npm test && npm run check     # type-check and a dry-run deploy (no Docker needed)
