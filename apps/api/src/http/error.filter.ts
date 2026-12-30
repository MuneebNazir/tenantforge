import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { ErrorResponse } from '@tenantforge/shared';
import { DrizzleQueryError } from 'drizzle-orm';
import type { Response } from 'express';
import { RateLimitedException } from '../rate-limit/rate-limited.exception.js';

/**
 * Turns every failure into { error: { code, message } }. The code is the exception's errorCode, or
 * the name of its HTTP status. Anything that is not a deliberate HTTP error is logged and answered
 * with a 500 that says nothing about the cause.
 */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(ErrorFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const { status, code, message } = describe(exception);
    if (status >= 500) {
      this.logger.error(loggable(exception));
    }
    if (response.headersSent) {
      response.destroy();
      return;
    }
    if (exception instanceof RateLimitedException) {
      response.setHeader('Retry-After', exception.retryAfterSeconds);
    }
    response.status(status).json({ error: { code, message } } satisfies ErrorResponse);
  }
}

function describe(exception: unknown): { status: number; code: string; message: string } {
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    return { status, code: exception.errorCode ?? codeOf(status), message: messageOf(exception) };
  }
  // Errors from Express middleware, such as a body that is too large.
  if (isClientHttpError(exception)) {
    const status = exception.statusCode;
    return { status, code: codeOf(status), message: exception.message };
  }
  return { status: 500, code: codeOf(500), message: 'Something went wrong' };
}

/** HttpStatus is a numeric enum, so indexing it by value gives the name, such as NOT_FOUND. */
function codeOf(status: number): string {
  return HttpStatus[status] ?? 'ERROR';
}

/** The default body holds the message, which is an array for validation errors. */
function messageOf(exception: HttpException): string {
  const body = exception.getResponse();
  const message = typeof body === 'object' && 'message' in body ? body.message : body;
  if (Array.isArray(message)) {
    return message.join('; ');
  }
  return typeof message === 'string' ? message : exception.message;
}

function isClientHttpError(error: unknown): error is Error & { statusCode: number } {
  return (
    error instanceof Error &&
    'statusCode' in error &&
    typeof error.statusCode === 'number' &&
    error.statusCode >= 400 &&
    error.statusCode < 500
  );
}

/** A DrizzleQueryError's message and stack contain the query parameters: hashes, emails, names. */
function loggable(exception: unknown): string {
  if (exception instanceof DrizzleQueryError) {
    return `Query failed: ${exception.cause?.message ?? 'unknown cause'}\n${exception.query}`;
  }
  return exception instanceof Error ? (exception.stack ?? exception.message) : String(exception);
}
