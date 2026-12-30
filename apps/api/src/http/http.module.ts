import { BadRequestException, Module, StandardSchemaValidationPipe } from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { ErrorFilter } from './error.filter.js';

/**
 * What every route shares: the error shape, and validation of parameters declared with a zod
 * schema, as in @Body({ schema: loginSchema }).
 */
@Module({
  providers: [
    { provide: APP_FILTER, useClass: ErrorFilter },
    {
      provide: APP_PIPE,
      useValue: new StandardSchemaValidationPipe({
        exceptionFactory: (issues) =>
          new BadRequestException(
            issues.map(({ path, message }) =>
              path?.length ? `${path.map(segmentName).join('.')}: ${message}` : message,
            ),
            { errorCode: 'VALIDATION_FAILED' },
          ),
      }),
    },
  ],
})
export class HttpModule {}

function segmentName(segment: PropertyKey | { readonly key: PropertyKey }): string {
  return String(typeof segment === 'object' ? segment.key : segment);
}
