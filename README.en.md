# Industrial IoT Digital Twin · Containerized Full-Stack MVP

[![License](https://img.shields.io/badge/license-Apache%202.0-blue)](./LICENSE)
[![Node](https://img.shields.io/badge/node-20-brightgreen)](./backend/Dockerfile)
[![EMQX](https://img.shields.io/badge/EMQX-5.3-blue)](./docker-compose.yml)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-blue)](./docker-compose.yml)
[![Three.js](https://img.shields.io/badge/Three.js-r180-black)](./web/package.json)
[![Docker](https://img.shields.io/badge/docker-compose-2496ED?logo=docker)](./docker-compose.yml)

> [中文说明](./README.md)

An end-to-end digital-twin foundation for industrial sites: **EMQX MQTT broker + PostgreSQL storage + Express API + Three.js Web3D frontend**, started with a single Docker command. Built around a **multi-site asset tree / device registry / telemetry / alarm-workorder loop / bulk asset import**, targeting multi-plant, cloud-edge deployment.

## Preview

**Cockpit** (3D park entry + KPI/trend/alarm/workorder cards):

![Cockpit](docs/screenshots/cockpit.png)

**Twin 3D runtime** (native Three.js scene):

![Twin 3D](docs/screenshots/twin-3d.png)

**Business modules** (card workspaces backed by real APIs with offline fallback):

| Alarms | Workorders | Energy |
|---|---|---|
| ![Alarms](docs/screenshots/alarms.png) | ![Workorders](docs/screenshots/workorder.png) | ![Energy](docs/screenshots/energy.png) |

**Legacy single-file MVP** (`frontend/`, air-compressor LERP dashboard):

![Legacy MVP](docs/screenshots/legacy-mvp-3d.png)

## Quick Start (local demo, one command)

```bash
bash scripts/init-demo-env.sh   # generates .env (development mode + random secrets)
docker compose up -d --build
docker compose ps
```

Optional live telemetry simulation:

```bash
bash scripts/demo-telemetry.sh  # injects 600 simulated devices (2 parks) into the backend
```

Open http://localhost:3000. Initial accounts: `super` / `admin`, password `Twin@Demo2026!` (forced password change on first login).

## Architecture

```
Modbus devices ─▶ Node-RED (edge) ─MQTT▶ EMQX ─▶ backend ingestor ─▶ PostgreSQL
                                                │
                                   Express REST API + static hosting
                                                │
                        Browser Three.js frontend (WebSocket realtime)
```

## API (condensed)

| Method | Path | Description |
|---|---|---|
| GET | `/healthz` | health check (db / mqtt) |
| GET | `/api/readiness` | deploy readiness (`ready=true`) |
| GET | `/api/sites` · `/api/assets` · `/api/assets/tree` | sites / asset tree |
| GET | `/api/history?assetCode=&metricName=&limit=` | telemetry history |
| GET | `/api/latest?assetCode=` | latest values per point |
| GET/PATCH | `/api/alarms` · `/api/alarms/:id` | alarm list / ack-close |
| GET/POST/PATCH | `/api/workorders` | workorder lifecycle |
| POST | `/api/assets/import` · `/api/assets/import/csv` | bulk asset import |
| POST | `/api/auth/login` · `/api/auth/change-password` | auth (JWT + RBAC) |

See [README.md](./README.md) for the full table and RBAC roles.

## Production Deploy

```bash
cp .env.example .env              # fill all <MUST_SET_IN_PROD> placeholders
bash scripts/prod-deploy-check.sh # pre-flight: env safety / compose / TLS certs
docker compose -f docker-compose.prod.yml up -d --build
```

Minimal go-live loop: pre-flight passes → start → `/api/readiness` returns `ready=true` → login and change password → publish one MQTT telemetry message → verify ingestion and 3D linkage → firewall only `8443` (and `1883` limited to edge gateway IPs). Details in `DEPLOYMENT_READINESS.md`.

## Publishing the Image

Push a `v*` tag (or trigger the workflow manually) to build the self-contained backend image and publish it to **GHCR**:

```bash
export BACKEND_IMAGE=ghcr.io/<owner>/<repo>/iiot-backend:latest
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d
```

## License

[Apache License 2.0](./LICENSE)
