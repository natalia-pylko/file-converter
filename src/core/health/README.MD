# Health Module

The Health module provides `GET /health/live` (process alive, no dependencies) and `GET /health/ready` (database, Redis, route declarations)

## Enable / Disable

The health check is controlled by the `HEALTH_CHECK_ENABLED` environment variable:

| Value   | Behavior                                         |
| ------- | ------------------------------------------------ |
| `true`  | Ready checks database, Redis and routes          |
| `false` | Ready checks only routes (default)               |

Add to your `.env` file:

```env
HEALTH_CHECK_ENABLED=true
```

**Note:** The flag turns off only the external pings. The `routes` indicator (every route has a valid access declaration) always runs: a misconfigured route makes ready 503 in any environment.

## Adding New Health Checks

To add a health indicator, add it to `checkHealth` in `health.service.ts`. Keep the `routes` indicator outside the `dependencies` branch: readiness must fail on a route without an access declaration in every environment.

```typescript
checkHealth({ dependencies }: { dependencies: boolean }): Promise<HealthCheckResult> {
  const external: HealthIndicatorFunction[] = dependencies
    ? [
        () => this.db.pingCheck('database'),
        () => this.redis.pingCheck('redis'),
        // a new external dependency goes here, e.g.:
        () => this.memory.checkHeap('memory_heap', 150 * 1024 * 1024),
      ]
    : [];
  return this.healthCheckService.check([...external, () => this.routes.check('routes')]);
}
```

For the full list of available health indicators and custom indicator creation, see the official NestJS documentation:
**[https://docs.nestjs.com/recipes/terminus](https://docs.nestjs.com/recipes/terminus)**
