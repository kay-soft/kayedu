# 15. Backups and restore

- **For:** Kayyali. Written on 25 December 2026 (GO4).
- **What it is for:** if the database is lost, damaged or deleted, KayEdu must come back with every student, payment and login.
- **Nobody has run a restore yet.** The commands were checked one by one on a local database, up to the restore itself. Sections 4 and 5 are the rehearsal, and `docs/16-go-live.md` step 15 asks for it **before the first real center**. A backup that was never restored is only a hope.

## 1. What Supabase keeps for us

Read on 25 December 2026 from Supabase's own pages (section 8). Prices and plans change: look again before paying.

| Plan | Automatic backups | Kept for |
| --- | --- | --- |
| Free | **None** | Nothing. The project is also paused after a week without use |
| Pro, from $25 a month | Every day | 7 days |
| Team, from $599 a month | Every day | 14 days |
| Enterprise | Every day | Up to 30 days |

**Point-in-Time Recovery** is an extra on the paid plans, about $100 a month for each 7 days kept. It can go back to almost any moment, and loses at most about 2 minutes of work. With daily backups only, a bad day can lose up to 24 hours of attendance and payments.

**Recommendation:** Pro before the first real center, plus our own copy every week (section 3). Look at Point-in-Time Recovery when a lost day would cost more than $100.

**What these backups do not cover:**

- **Deleting the Supabase project deletes its backups too, for good.** Our own copy is the only protection.
- **Pictures and student cards.** They are at Cloudinary, not in the database. The database only remembers where each one is.
- Files in Supabase Storage. We use it only when Cloudinary is not connected.
- Settings: the sign-in settings and email sender in Supabase, and the variables in Vercel. Keep the values in a password manager.

## 2. Which way to restore

| What happened | Do this |
| --- | --- |
| Someone deleted or changed the wrong thing, an hour ago | First ask whether it can be corrected in the app. A restore takes **every** branch back in time |
| The data is damaged, and Supabase works | Supabase dashboard → Database → Backups → **Restore to a new project** (paid plans). It copies the database and the logins. Compare it (section 5), then move the app to it (section 6) |
| The project is deleted, or the account is blocked, or Supabase has no backup | Our own copy into a new empty project (section 4) |

**Prefer a new project to restoring over the old one.** The old one stays as it is, so a mistake costs nothing. Restoring in place stops the app while it runs, and what was there is gone.

"Restore to a new project" does **not** copy the sign-in settings, the email sender, the API keys or stored files.

## 3. Take our own copy

**When:** every week, before every migration on production, and before anything risky. **How long:** a few minutes. Do it when the desks are closed.

You need the PostgreSQL command-line tools (postgresql.org → Download), the **same major version as the Supabase project or newer**. `select version();` in Supabase's SQL Editor shows the project's version.

In PowerShell, from the project folder, on the commit that is live on Vercel:

```powershell
# Supabase → Connect → Session pooler (port 5432). Never the 6543 one.
$env:PGHOST = "aws-0-eu-central-1.pooler.supabase.com"
$env:PGPORT = "5432"
$env:PGUSER = "postgres.<project ref>"
$env:PGDATABASE = "postgres"
$env:PGSSLMODE = "require"
$env:PGPASSWORD = Read-Host "Database password"          # typed, so it stays out of the history
$env:BACKUP_SOURCE_URL = Read-Host "Session pooler address, with its password"

$folder = "D:\kayedu-backups\$(Get-Date -Format yyyy-MM-dd)"
New-Item -ItemType Directory $folder

# 1. The figures: how many rows, how much money.
npm run backup:compare -- --save "$folder\counts.json"

# 2. The data, and the logins with their (unreadable) passwords.
pg_dump --data-only --schema=public --exclude-table=public._prisma_migrations --no-owner --no-privileges -f "$folder\data.sql"
pg_dump --data-only --table=auth.users --table=auth.identities --no-owner --no-privileges -f "$folder\logins.sql"

# 3. The figures again. If the two files differ, somebody was working: start again.
npm run backup:compare -- --save "$folder\counts-after.json"
Compare-Object (Get-Content "$folder\counts.json") (Get-Content "$folder\counts-after.json")

# 4. Which version of KayEdu this data belongs to.
git rev-parse HEAD > "$folder\commit.txt"
```

- `Compare-Object` must print **nothing**.
- `pg_dump` warns about "circular foreign-key constraints" on `Session`. That is expected: section 4 handles it.
- The table structure is not in the copy, because it is in the code: `prisma/migrations`, at the commit in `commit.txt`. **Keep that commit on GitHub.**

**Protect the folder.** It holds the names and phones of children, and everybody's money. Put it in an encrypted archive (7-Zip: AES-256, with "Encrypt file names" on), keep the password in the password manager, keep the archive somewhere other than the laptop, and then delete the plain folder. Delete archives older than three months, unless the lawyer says otherwise (`docs/13-legal-review.md`, question 10).

**Pictures.** Our copy does not hold them. Cloudinary has a backup setting of its own: check in its console whether our plan includes it, and turn it on. Without the pictures the app still works: people upload them again, and student cards are made again.

## 4. Restore our copy into a new empty project

**Never restore into a project that has data.** The first file below checks this and stops.

1. **Create a new Supabase project.** Same region (Frankfurt, `eu-central-1`), same Postgres version or newer. Name it with the date.
2. **Go to the code of the backup:** `git checkout <the commit in commit.txt>`, then `npm ci`.
3. **Build the tables with our migrations.** This also creates the private file buckets and closes the public API.
   ```powershell
   $env:DATABASE_URL = Read-Host "NEW project: session pooler address, with its password"
   $env:DIRECT_URL = $env:DATABASE_URL
   npx prisma migrate deploy
   npm run check:rls
   ```
   `check:rls` must end with **PASS**. The window now points at the new project, not at `.env`.
4. **Put the data in.** Set `PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE`, `PGSSLMODE` and `PGPASSWORD` as in section 3, but **for the new project**. Read `PGUSER` twice: it ends with the project's ref. Then:
   ```powershell
   psql --single-transaction --set ON_ERROR_STOP=1 `
     --file scripts/restore-prepare.sql `
     --file "$folder\logins.sql" `
     --file "$folder\data.sql"
   ```
   It is all or nothing: after any error, the new project is empty again. If it says **STOPPED: this database is not empty**, you are connected to the wrong project.
5. **Prove it** (section 5) before anybody opens the app on it.

`scripts/restore-prepare.sql` does three things: it refuses a database that has people in it, it removes the 13 rows the migrations add by themselves (the copy has its own), and it pauses the database's rules for this connection only, because the rows arrive in no particular order.

## 5. Prove that it worked

**The figures.** One command, and it only reads:

```powershell
$env:BACKUP_COPY_URL = $env:DATABASE_URL                  # the new project
npm run backup:compare -- --with "$folder\counts.json"
```

If the old project still answers, compare the two directly. Leave out `--with`, and keep `BACKUP_SOURCE_URL` on the old one.

It compares the rows of every table, the total of every number column, the money (collected, voided, refunded, each side's share, settlements, expenses, workbook sales), the logins, and the database's own rules. It must end with **"The copy holds the same … figures as the source."** Any difference is listed and the command fails. It prints totals only, never a name or a phone.

Run it **before** opening the app on the new project. The app itself writes small things, such as the day an account was last used.

**By hand,** on a Vercel preview that points at the new project:

1. Sign in as yourself, with your usual password. This proves the logins.
2. Open one branch: today's sessions, one student, one receipt.
3. Compare last month's Analytics with a file from Settings → Data export, taken before.
4. Open a student with a photo, or a branch with a logo. This proves Cloudinary.

Write the date and the result at the end of this page.

## 6. Move the app to the new project

1. Supabase, new project: repeat the sign-in settings (`docs/deploy-vercel.md` §3) and the email sender (`docs/16-go-live.md` step 4).
2. Vercel → Environment Variables → Production: `DATABASE_URL`, `DIRECT_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`. Leave the `CLOUDINARY_*` ones as they are.
3. **Redeploy.** Two of these are built into the pages, so changing them alone is not enough.
4. **Everybody has to sign in again.** Passwords are the same.
5. **Repeat what happened after the backup:** payments and attendance since then, from paper or receipts. If a family asked for something to be deleted after the backup, it is back: **delete it again.**
6. Tell the branches what was lost, from when to when.
7. Keep the old project for two weeks, then delete it.

## 7. The rehearsal

Do sections 3, 4 and 5 once before the first real center, then every three months. Use a new empty project, and delete it when you finish. Fill in a row each time.

| Date | Who | From | Time it took | Figures the same? | Signed in? | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| *not done yet* | | | | | | |

## 8. Where the facts come from

Supabase, read on 25 December 2026:

- [Database backups](https://supabase.com/docs/guides/platform/backups) and [pricing](https://supabase.com/pricing)
- [Restore to a new project](https://supabase.com/docs/guides/platform/clone-project)
- [Backup and restore with the command line](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore): the same idea of pausing the rules while the data goes in

The parts that only a real Supabase project can prove: copying `auth.users` with this login, and pausing the rules as the `postgres` user. Supabase's own guide does both.
