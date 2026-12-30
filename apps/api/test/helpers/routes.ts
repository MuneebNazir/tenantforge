import { RequestMethod, type Type } from '@nestjs/common';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { z } from 'zod';
import { ACCESS, type Access } from '../../src/context/access.js';
import type { TestApp } from './app.js';

export interface Route {
  /** Such as "GET /projects/:id". */
  name: string;
  access: Access | undefined;
  /** What the handler takes from the request. */
  inputs: Input[];
}

interface Input {
  /** "body", "query", "param" or another part of the request, such as "headers". */
  from: string;
  /** The one field it takes, as in @Param('id'). */
  field?: string;
  schema?: z.ZodType;
}

/** By Nest's RouteParamtypes, which it does not export. 1 and 2 are the response and next(). */
const SOURCES: Record<string, string> = { 0: 'request', 3: 'body', 4: 'query', 5: 'param', 6: 'headers' };

/** Every route of the running app. Start it with DiscoveryModule as an extra module. */
export function routesOf(t: TestApp): Route[] {
  const reflector = t.app.get(Reflector);
  const scanner = new MetadataScanner();
  return t.app
    .get(DiscoveryService)
    .getControllers()
    .flatMap(({ metatype }) => {
      const controller = metatype as Type;
      const prefix = Reflect.getMetadata('path', controller) as string;
      const prototype = controller.prototype as Record<string, () => unknown>;
      return scanner.getAllMethodNames(prototype).flatMap((method) => {
        const handler = prototype[method]!;
        const verb = Reflect.getMetadata('method', handler) as RequestMethod | undefined;
        if (verb === undefined) return [];
        const path = Reflect.getMetadata('path', handler) as string;
        const url = [prefix, path].filter((part) => part !== '/').join('/');
        return {
          name: `${RequestMethod[verb]} /${url}`,
          access: reflector.getAllAndOverride<Access | undefined>(ACCESS, [handler, controller]),
          inputs: inputsOf(controller, method),
        };
      });
    });
}

function inputsOf(controller: Type, method: string): Input[] {
  const args = (Reflect.getMetadata('__routeArguments__', controller, method) ?? {}) as Record<
    string,
    { data?: unknown; schema?: z.ZodType }
  >;
  return Object.entries(args).flatMap(([key, { data, schema }]) => {
    const type = key.split(':')[0]!;
    if (type === '1' || type === '2') return [];
    return {
      from: SOURCES[type] ?? `unknown source ${type}`,
      ...(typeof data === 'string' && { field: data }),
      ...(schema && { schema }),
    };
  });
}

/** The routes Express answers, however they were added. */
export function expressRoutes(t: TestApp): string[] {
  const express = t.app.getHttpAdapter().getInstance() as {
    router: { stack: { route?: { path: string; methods: Record<string, boolean> } }[] };
  };
  return express.router.stack.flatMap(({ route }) =>
    route ? Object.keys(route.methods).map((verb) => `${verb.toUpperCase()} ${route.path}`) : [],
  );
}

const NAMES_A_TENANT = /tenant|workspace/i;

/**
 * Every place where a client could name a tenant, or send something that no schema checks. Schemas
 * drop the fields they do not know, so a handler never sees a tenant id that is not listed here.
 */
export function tenantInputs(routes: Route[]): string[] {
  return routes.flatMap(({ name, inputs }) => {
    const found = inputs.flatMap(({ from, field, schema }) => {
      const at = field ? `${from}.${field}` : from;
      if (NAMES_A_TENANT.test(at)) return [at];
      if (!['body', 'query', 'param'].includes(from)) return [at];
      if (!schema) return [`${at} (no schema)`];
      return suspicious(z.toJSONSchema(schema, { io: 'input' }), at);
    });
    // Such as /workspaces/:id, whatever the parameter is called.
    const inPath = /\/(?:tenants|workspaces)\/:\w+/.exec(name)?.[0];
    return [...found, ...(inPath ? [`path ${inPath}`] : [])].map((what) => `${name}: ${what}`);
  });
}

/** Walks a JSON schema: fields named after a tenant, and places that accept any field. */
function suspicious(schema: unknown, at: string): string[] {
  if (typeof schema !== 'object' || schema === null) return [];
  if (Array.isArray(schema)) return schema.flatMap((item) => suspicious(item, at));
  const { properties, additionalProperties, ...rest } = schema as {
    properties?: Record<string, unknown>;
    additionalProperties?: unknown;
  };
  return [
    ...(additionalProperties ? [`${at} (any field)`] : []),
    ...Object.entries(properties ?? {}).flatMap(([field, value]) => [
      ...(NAMES_A_TENANT.test(field) ? [`${at}.${field}`] : []),
      ...suspicious(value, `${at}.${field}`),
    ]),
    ...Object.values(rest).flatMap((value) => suspicious(value, at)),
  ];
}
