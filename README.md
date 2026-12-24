# Spend212

Spend212 is a self-hosted expense tracker. Sync card payments, income, and investments from Trading 212 or import CSV statements from other banks. See how much you spent by category, which subscriptions are coming up, and what you have left each month.

![Spend212 dashboard showing monthly spending by category, recent transactions, account balances, and a year of income and spending](assets/screenshots/dashboard.png)

All screenshots use fictional data. See also [Transactions](assets/screenshots/transactions.png) and [Subscriptions](assets/screenshots/subscriptions.png).

## Run with Docker

You need Docker Compose, Make, and OpenSSL. From the repository root, copy [`.env.example`](.env.example) to `.env` and set `APP_TURNSTILE_SITE_KEY` and `APP_TURNSTILE_SECRET_KEY` for your Cloudflare Turnstile widget.

```sh
make key
make docker-up
```

Open <http://127.0.0.1:8080> and create the owner account.

**Keep a copy of `.local/secrets/database.key` in a safe place, and [make backups](#back-up-and-restore).** Nobody can open the encrypted database or its backups without the original key. Run `make key` only on first setup.

## Reset a forgotten owner password

The owner can reset other users' passwords in the app. If the owner's own password is lost, set a new one from a terminal on the server.

1. Find the app container with `docker ps`.
2. Run the command below while the app is running. It asks for the new password twice and doesn't show what you type.

   ```sh
   docker exec -it CONTAINER /app/server reset-owner-password
   ```

3. Sign in with the email address that the command shows.

In Coolify, you can also run `/app/server reset-owner-password` in the **Terminal** tab of the app. Without Docker, run `./.build/server reset-owner-password` from the repository root with the same `APP_` settings as the app.

The reset signs the owner out on every device. After several failed sign-ins, the app can refuse even the new password for up to 5 minutes. Restart the app to skip that wait.

## Back up and restore

The backup command copies the database of every user while the app is running, then checks each copy. It never replaces an existing backup. Make one before each update.

1. Create the backup. The command prints its path, such as `/data/backups/20260131T180000Z`.

   ```sh
   docker exec CONTAINER /app/server backup
   ```

2. Copy it off the server, so that you don't lose it together with the volume.

   ```sh
   docker cp CONTAINER:/data/backups/20260131T180000Z ./spend212-backup
   ```

3. Delete old backups from `/data/backups` when you no longer need them. The app never deletes them.

The backup stays encrypted and doesn't contain the key. Store the key separately, because you need both to restore.

To restore, stop the app first and use the same key that the backup was made with. Replace `VOLUME` with the name of the data volume from `docker volume ls` and `IMAGE` with the app image, which is `spend212:local` for `make docker-up`.

1. Put the backup in the volume. The current data moves to a `before-restore` directory, and the command stops if that directory already exists.

   ```sh
   docker run --rm --user 0 -v VOLUME:/data -v "$PWD/spend212-backup:/backup:ro" --entrypoint sh IMAGE -ec '
     test -f /backup/budget.db
     mkdir -m 700 /data/before-restore
     for item in /data/budget.db /data/budget.db-wal /data/budget.db-shm /data/users; do
       if [ -e "$item" ]; then mv "$item" /data/before-restore/; fi
     done
     cp -R /backup/. /data/
     chown -R 10001:10001 /data
   '
   ```

2. Start the app and check your data. Passwords are again the ones from the time of the backup. Then delete `/data/before-restore`.

Without Docker, run `./.build/server backup` from the repository root with the same `APP_` settings as the app. To restore, stop the app, move `budget.db`, `budget.db-wal`, `budget.db-shm`, and `users` out of the data directory, then copy the contents of the backup there.

To get your transactions as a spreadsheet, open **Transactions** and select **Download CSV**. The file contains every transaction that matches the current filters.

## Connect Trading 212

1. [Create an API key](https://helpcentre.trading212.com/hc/en-us/articles/14584770928157-Trading-212-API-key) for your live or practice account. If you restrict access by IP, allow the server's public outbound IP.
2. Enable **Account data**. For full sync, also enable **History**, **History - Transactions**, **History - Dividends**, and **Pies - Read**. Leave trading and write permissions off.
3. In Spend212, open **Settings > Integrations > Trading 212**. Select the matching account type, enter the key and secret, choose what to sync, and select **Check and save**.

For other banks, open **Imports** and upload a CSV. Spend212 remembers your column mapping for future imports.

## Try the demo

The demo uses a separate database in `.local/demo` with a year of fictional transactions. Sign-in requires internet access for Cloudflare verification.

Install Node.js 24, pnpm 11.20.0, Go 1.26.12 or newer, sqlc 1.31.1, SQLCipher 4.19, a C compiler, Make, OpenSSL, and Python 3.9+. On macOS, Homebrew provides `go`, `sqlc`, and `sqlcipher`. For Linux or WSL 2, see the [SQLCipher build steps](Dockerfile).

```sh
make install
make demo
```

Sign in at <http://127.0.0.1:8088> with `demo@example.com` and `Demo-budget-2026!`. Press **Ctrl+C** to stop.

## Develop locally

Spend212 uses Next.js, Go, and SQLCipher. Install the demo dependencies and run `make install`. Run `make key` once if you don't already have a database key.

For local development only, export [Cloudflare's test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/) and start both servers.

```sh
export APP_TURNSTILE_SITE_KEY=1x00000000000000000000AA
export APP_TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA
make dev
```

Open <http://localhost:3000>. Run `make check` for tests, linting, and type checks. Use `make build` followed by `make run` to serve the production build on port 8080.

---

Spend212 is an independent project with no affiliation with or endorsement from Trading 212.
