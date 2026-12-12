# Contributing to Proxy Manager

Thank you for contributing!

## Development Workflow

1. Fork and create a feature branch from `master`.
2. Ensure all three components lint, build, and pass tests cleanly:
   ```bash
   pnpm install
   pnpm lint
   pnpm build:converter
   pnpm build
   pnpm test
   ```
3. Keep changes backward-compatible with existing `/api/sub/:pathname` subscription links and v1 MongoDB collections.
4. Never commit real credentials, domains, IPs, or personal proxy node configs.

## Code Conventions

- **Formatting & Linting**: Unified [Biome](./biome.json) config (`pnpm lint` / `pnpm format`).
- **Backend (`server/`)**: NestJS 11 + Mongoose 8 + TypeScript 5.8 modules under `server/src/modules/`, pure utilities under `server/src/common/`, unit tests with Vitest (`*.spec.ts`).
- **Frontend (`admin/`)**: React 19 + Vite 6 + TypeScript using the `Dark-Dashboard` CSS token system (`admin/src/styles/tokens.css`).
- **Converter (`tools/clash2singbox/`)**: Go 1.24 with unit tests in `main_test.go`.
