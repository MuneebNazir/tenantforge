import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp } from './configure-app.js';
import { ENV, type Env } from './config/env.js';
import { AppLogger } from './logging/app-logger.js';
import { UsageFlusher } from './usage/usage-flusher.js';

const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: new AppLogger() });
configureApp(app);
app.enableShutdownHooks();
app.get(UsageFlusher).start();
await app.listen(app.get<Env>(ENV).API_PORT);
