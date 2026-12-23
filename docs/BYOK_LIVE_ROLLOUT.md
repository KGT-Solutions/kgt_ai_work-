# BYOK integrations: live server rollout

These are the steps to put the BYOK integration work (companies bring their own Zoho, HubSpot, Freshdesk/Zoho Desk, Google Sheets and email keys) on the live server. Run them on the server, in the repo folder.

## 1. Back up the env file and the database

```bash
cp -p .env.docker .env.docker.bak-before-byok
```

Take a database backup the usual way (see `infra/backup/`) before you upgrade.

## 2. Edit `.env.docker`

**Remove these lines.** The code no longer reads them; KGT holds no provider app any more:

```
ENABLE_ZOHO
ZOHO_CLIENT_ID  ZOHO_CLIENT_SECRET  ZOHO_REFRESH_TOKEN  ZOHO_SCOPE
ZOHO_API_DOMAIN  ZOHO_AUTH_DOMAIN  ZOHO_REDIRECT_URI
HUBSPOT_CLIENT_ID  HUBSPOT_CLIENT_SECRET  HUBSPOT_REDIRECT_URI  HUBSPOT_SCOPE  HUBSPOT_WEBHOOK_SECRET
GOOGLE_SHEETS_*  (for example GOOGLE_SHEETS_OAUTH_REDIRECT_URI)
GOOGLE_OAUTH_CLIENT_ID  GOOGLE_OAUTH_CLIENT_SECRET
MICROSOFT_OAUTH_CLIENT_ID  MICROSOFT_OAUTH_CLIENT_SECRET  (and any other MICROSOFT_OAUTH_*)
```

**Add the webhook secret.** Generate it on the server, so it never passes through chat or email:

```bash
printf '\nZOHO_WEBHOOK_SECRET=%s\n' "$(openssl rand -hex 32)" >> .env.docker
```

Without it, the Zoho and HubSpot status webhooks refuse every request with 503. The secret is used only to work out each company's own webhook token, and is never accepted as a token itself. If you change it later, every company's webhook address changes, and each company has to paste the new address into Zoho or HubSpot again.

`CRM_SYNC_ENABLED` can be left out; sync is on by default. Set it to `false` only to stop all CRM pushes.

## 3. Deploy

```bash
git pull
docker compose --env-file .env.docker up -d --build
```

The `migrate` service runs before the API starts, and applies the four new migrations:

- `20261222090000_byok_integrations`
- `20261222100000_sheets_account_label`
- `20261222110000_integration_events`
- `20261222120000_email_byok`

The `--build` also gives the new environment to the containers. A plain `docker restart` would keep the old one.

## 4. Check it worked

Use your API container name: `kgt-ai-hub-api` on a single-container setup, or `<project>-api-1` with replicas (`docker ps | grep api`).

```bash
docker exec kgt-ai-hub-api npx prisma migrate status          # "Database schema is up to date!"
docker exec kgt-ai-hub-api sh -c 'test -n "$ZOHO_WEBHOOK_SECRET" && echo set || echo EMPTY'
curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' -d '{}' \
  "https://<your-api-host>/api/v1/webhooks/zoho?tenant=nobody&token=wrong"   # expect 401, not 503
```

## 5. After the deploy

- Companies that had connected through the old KGT sign-in (authMode `oauth`) now show **Reconnect needed**. Their syncs are skipped until they paste their own key on the Integrations page.
- Email: a company that used the old KGT Google or Microsoft sign-in has to register its own app and connect again. Until then, mail goes out through SMTP.
- Change any provider secrets that were ever pasted into chat or tickets.
