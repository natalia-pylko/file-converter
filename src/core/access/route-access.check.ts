import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';

import { readRouteAccess } from './read-route-access';
import type { RouteAccess, RouteAccessIssue, RouteHandler } from './route-access.types';

@Injectable()
export class RouteAccessCheck implements OnApplicationBootstrap {
  private readonly logger = new Logger('RouteAccess');
  private issues: readonly RouteAccessIssue[] = [];

  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector,
  ) {}

  onApplicationBootstrap(): void {
    this.issues = this.scan();
    for (const issue of this.issues) {
      this.logger.error({
        message: `Route without a valid access declaration: ${issue.operation} (${issue.problem})`,
        event: 'route_access_invalid',
        ...issue,
      });
    }
  }

  problems(): readonly RouteAccessIssue[] {
    return this.issues;
  }

  /** `Controller.handler` of every route a request without a session may enter by a header. */
  replayRoutes(): string[] {
    return this.routes()
      .filter(({ access }) => access.kind === 'protected' && access.requirement.replayHeader)
      .map(({ operation }) => operation);
  }

  private scan(): RouteAccessIssue[] {
    return this.routes().flatMap(({ operation, access }) =>
      access.kind === 'invalid' ? [{ operation, problem: access.problem }] : [],
    );
  }

  private routes(): { operation: string; access: RouteAccess }[] {
    const routes: { operation: string; access: RouteAccess }[] = [];
    for (const { metatype } of this.discovery.getControllers()) {
      if (typeof metatype !== 'function') {
        continue;
      }
      const prototype = metatype.prototype as Record<string, unknown>;
      for (const name of this.scanner.getAllMethodNames(prototype)) {
        const handler = prototype[name] as RouteHandler | undefined;
        if (typeof handler !== 'function' || !isRouteHandler(handler)) {
          continue;
        }
        routes.push({
          operation: `${metatype.name}.${name}`,
          access: readRouteAccess(this.reflector, handler),
        });
      }
    }
    return routes;
  }
}

// @Get/@Post set both keys on the method; helpers of the controller have neither.
const isRouteHandler = (handler: RouteHandler): boolean =>
  Reflect.hasMetadata(PATH_METADATA, handler) && Reflect.hasMetadata(METHOD_METADATA, handler);
