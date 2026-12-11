import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';

import { readRouteAccess } from './read-route-access';
import type { RouteAccessProblem, RouteHandler } from './route-access.types';

export interface RouteAccessIssue {
  operation: string;
  problem: RouteAccessProblem;
}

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

  private scan(): RouteAccessIssue[] {
    const issues: RouteAccessIssue[] = [];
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
        const access = readRouteAccess(this.reflector, handler);
        if (access.kind === 'invalid') {
          issues.push({ operation: `${metatype.name}.${name}`, problem: access.problem });
        }
      }
    }
    return issues;
  }
}

// @Get/@Post set both keys on the method; helpers of the controller have neither.
const isRouteHandler = (handler: RouteHandler): boolean =>
  Reflect.hasMetadata(PATH_METADATA, handler) && Reflect.hasMetadata(METHOD_METADATA, handler);
