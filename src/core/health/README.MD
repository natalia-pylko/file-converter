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

To add custom health indicators, modify `health.service.ts`:

```typescript
import { Injectable } from '@nestjs/common';
import {
  HealthCheckService,
  HttpHealthIndicator,
  MemoryHealthIndicator,
} from '@nestjs/terminus';

@Injectable()
export class HealthService {
  constructor(
    private readonly healthCheckService: HealthCheckService,
    private readonly http: HttpHealthIndicator,
    private readonly memory: MemoryHealthIndicator,
  ) {}

  checkHealth() {
    return this.healthCheckService.check([
      // Check external service
      () => this.http.pingCheck('api', 'https://api.example.com'),
      // Check memory heap
      () => this.memory.checkHeap('memory_heap', 150 * 1024 * 1024),
    ]);
  }
}
```

For the full list of available health indicators and custom indicator creation, see the official NestJS documentation:
**[https://docs.nestjs.com/recipes/terminus](https://docs.nestjs.com/recipes/terminus)**
