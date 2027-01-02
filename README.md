# KayEdu

KayEdu is a web app that runs private education centers in Egypt: students, classes, sessions, attendance, payments, teacher pay, expenses and analytics. Teachers, students and parents have their own portals. It works in Arabic and English, on a phone and on a computer.

One center can have many branches, and each branch's records are kept apart from every other's.

**Built with** Next.js (App Router) and TypeScript, PostgreSQL on Supabase with Prisma, Tailwind and shadcn/ui, and next-intl. It is hosted on Vercel.

## Run it on your computer

You need Node 24 and the values for a `.env` file. Ask the team for them.

```bash
npm install
cp .env.example .env    # then fill it in
npm run dev             # http://localhost:3000
```

The demo accounts are in [docs/dev-accounts.md](docs/dev-accounts.md).

> **`.env` points at a database the team shares.** What you save there, everybody sees. Never reset it, and never run `prisma migrate dev` or `prisma db push`.

## Before you hand over a change

```bash
npx tsc --noEmit
npx eslint .
npm run build
```

There is also a check for each area, such as `npm run check:design`. The ones that write to a database run only on staging or on a local one: see [docs/staging.md](docs/staging.md).

Work on `dev`. A merge to `main` goes live on Vercel. Database migrations are a separate step, and run first.

## Where to read more

| To know | Read |
|---|---|
| The rules of this project, in short. **Start here** | [CLAUDE.md](CLAUDE.md) |
| What the app does, and what was decided | [docs/00-master-product-spec.md](docs/00-master-product-spec.md) |
| The data, and how the code is organized | [docs/01-data-model.md](docs/01-data-model.md), [docs/02-architecture.md](docs/02-architecture.md) |
| Colors, components, phone and Arabic layouts | [docs/04-design-system.md](docs/04-design-system.md) |
| What is planned for later | [docs/05-phase-2-backlog.md](docs/05-phase-2-backlog.md) |
| How to deploy, and the list before the first real center | [docs/deploy-vercel.md](docs/deploy-vercel.md), [docs/16-go-live.md](docs/16-go-live.md) |
