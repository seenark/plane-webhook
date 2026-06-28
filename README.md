# plane-webhook

This project was created with [Better-T-Stack](https://github.com/AmanVarshney01/create-better-t-stack), a modern TypeScript stack that combines React, TanStack Router, Elysia, and more.

## Features

- **TypeScript** - For type safety and improved developer experience
- **TanStack Router** - File-based routing with full type safety
- **TailwindCSS** - Utility-first CSS for rapid UI development
- **Shared UI package** - shadcn/ui primitives live in `packages/ui`
- **Elysia** - Type-safe, high-performance framework
- **Bun** - Runtime environment
- **Prisma** - TypeScript-first ORM
- **PostgreSQL** - Database engine
- **Turborepo** - Optimized monorepo build system

## Getting Started

First, install the dependencies:

```bash
bun install
```

## Database Setup

This project uses PostgreSQL with Prisma.

1. Make sure you have a PostgreSQL database set up.
2. Update your `apps/server/.env` file with your PostgreSQL connection details.

3. Apply the schema to your database:

```bash
bun run db:push
```

Then, run the development server:

```bash
bun run dev
```

Open [http://localhost:5173](http://localhost:5173) in your browser to see the web application.
The API is running at [http://localhost:3000](http://localhost:3000).

## Plane Webhook Receiver

Create `apps/plane-webhook/.env` with:

```bash
PLANE_WEBHOOK_SECRET=<secret copied from Plane webhook settings>
PLANE_WEBHOOK_HOST=127.0.0.1
PLANE_WEBHOOK_PORT=3001
PLANE_WEBHOOK_LOG_PAYLOADS=false

# Optional: enables OMP's generic Plane /api/v1 tool
PLANE_API_BASE_URL=https://plane.codesook.dev
PLANE_API_KEY=<Plane API key>

# Optional: enables OMP project-page tools; also enables automatic page logging only when PLANE_WEBHOOK_READ_PROJECT_PAGES=true
PLANE_POSTGRES_DATABASE_URL=<Plane Postgres connection string>
```

`PLANE_WEBHOOK_HOST`, `PLANE_WEBHOOK_PORT`, and `PLANE_WEBHOOK_LOG_PAYLOADS` are optional; the defaults are `127.0.0.1`, `3001`, and `false`.

Start the receiver locally with:

```bash
bun run dev:plane-webhook
```

Point Cloudflare Tunnel at `http://127.0.0.1:3001` unless you override the host or port.

In Plane workspace settings, create a webhook URL at `https://<your-cloudflare-host>/webhooks/plane`, copy the generated secret into `PLANE_WEBHOOK_SECRET`, and choose the events to send.

Current receiver behavior stops at acknowledgement plus structured logging only. Downstream automation will be added once the business behavior is defined.

## UI Customization

React web apps in this stack share shadcn/ui primitives through `packages/ui`.

- Change design tokens and global styles in `packages/ui/src/styles/globals.css`
- Update shared primitives in `packages/ui/src/components/*`
- Adjust shadcn aliases or style config in `packages/ui/components.json` and `apps/web/components.json`

### Add more shared components

Run this from the project root to add more primitives to the shared UI package:

```bash
npx shadcn@latest add accordion dialog popover sheet table -c packages/ui
```

Import shared components like this:

```tsx
import { Button } from "@plane-webhook/ui/components/button";
```

### Add app-specific blocks

If you want to add app-specific blocks instead of shared primitives, run the shadcn CLI from `apps/web`.

## Project Structure

```
plane-webhook/
├── apps/
│   ├── web/         # Frontend application (React + TanStack Router)
│   └── server/      # Backend API (Elysia)
├── packages/
│   ├── ui/          # Shared shadcn/ui components and styles
│   └── db/          # Database schema & queries
```

## Available Scripts

- `bun run dev`: Start all applications in development mode
- `bun run build`: Build all applications
- `bun run dev:web`: Start only the web application
- `bun run dev:server`: Start only the server
- `bun run check-types`: Check TypeScript types across all apps
- `bun run db:push`: Push schema changes to database
- `bun run db:generate`: Generate database client/types
- `bun run db:migrate`: Run database migrations
- `bun run db:studio`: Open database studio UI
