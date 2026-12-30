import { Global, Inject, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Pool } from 'pg';
import { ENV, type Env } from '../config/env.js';
import { createPool, createRawDb, PG_POOL, RAW_DB } from './client.js';
import { DbService } from './db.service.js';
import { GlobalDbService } from './global-db.service.js';

const logger = new Logger('Database');

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      inject: [ENV],
      useFactory: (env: Env) => {
        const pool = createPool(env.DATABASE_URL);
        // Without a listener, a dropped idle connection would crash the process.
        pool.on('error', (error) => logger.error(`Idle connection failed: ${error.message}`));
        return pool;
      },
    },
    { provide: RAW_DB, inject: [PG_POOL], useFactory: createRawDb },
    DbService,
    GlobalDbService,
  ],
  // The pool and the raw client are deliberately not exported.
  exports: [DbService, GlobalDbService],
})
export class DbModule implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Runs after the last request has been answered, unlike onModuleDestroy. */
  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
