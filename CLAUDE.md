# CLAUDE.md

Architecture and development guide for **Proxy Manager v2**.

## Repository Structure

```text
proxy-manager/
├── pnpm-workspace.yaml     # pnpm 10 monorepo workspace (server + admin)
├── biome.json              # Unified Biome linter & formatter
├── server/                 # NestJS 11 + Mongoose 8 + Vitest 3 backend (port 3020)
│   └── src/
│       ├── common/         # crypto, config, clash-generator, layer-composer, route-matcher, http-exception.filter
│       ├── modules/
│       │   ├── auth/           # Multi-user RBAC (admin/operator/user), scrypt, tokenVersion, pm_ API tokens
│       │   ├── config-layers/  # Reusable base/dns/rules/patch layers & template compiler
│       │   ├── hosts/          # Direct sing-box/Clash API client, one-click VPS setup, agent UUID sync
│       │   └── telemetry/      # Fleet poller, push reporter, SSE stream, access logs
│       ├── controller/     # Legacy-compatible entity controllers (node, group, sub, plane, rule, config)
│       ├── provider/       # Mongoose providers
│       ├── schema/         # Core MongoDB schemas (v1-compatible collection names)
│       └── service/        # SubGenerationService, ValidateService (mihomo), SingboxConvertService
├── admin/                  # React 19 + Vite 6 Dark-Dashboard frontend (port 5544 dev)
├── tools/clash2singbox/    # Go 1.24 CLI converting Clash YAML -> sing-box 1.12+/1.14 JSON
├── deploy/kubernetes/      # Parameterized Kubernetes manifests
├── docs/                   # Deployment, Layered Config, Host Setup, API guides & Retina screenshots
├── Dockerfile              # Multi-stage multi-arch build (Go 1.24 + Node 22 + pnpm 10 + mihomo)
└── docker-compose.yml      # One-command private deployment with MongoDB 7
```

## Build, Lint & Test Commands

```bash
# Install workspace deps
pnpm install

# Lint & format check (Biome)
pnpm lint

# Build Go converter + NestJS 11 server + React 19 admin
pnpm build:converter
pnpm build

# Run all tests (Vitest + Go clash2singbox)
pnpm test
```

## Toolchain Notes

- **Biome + NestJS DI**: Keep `useImportType: "off"` in `biome.json` so TypeScript `emitDecoratorMetadata` preserves runtime class tokens for NestJS dependency injection.
- **Express 5 / ServeStaticModule**: Keep `exclude: ['/api/{*path}']` in `server/src/app.module.ts`.

## Compatibility Guarantees

- Keep all v1 MongoDB collection names (`nodes`, `groups`, `subs`, `templates`, `planes`, `rules`, `configs`) and `/api/sub/:path` + `?format=singbox` endpoints 100% backward compatible.
- Never log `MONGO_URL` credentials or secrets to stdout.
