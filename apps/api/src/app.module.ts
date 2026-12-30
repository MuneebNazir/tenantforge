import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module.js';
import { DbModule } from './db/index.js';

@Module({ imports: [ConfigModule, DbModule] })
export class AppModule {}
