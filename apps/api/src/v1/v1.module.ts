import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module.js';
import { V1PingController } from './v1-ping.controller.js';
import { V1ProjectsController } from './v1-projects.controller.js';

/** The public API. Every route here takes an API key and nothing else. */
@Module({ imports: [ProjectsModule], controllers: [V1PingController, V1ProjectsController] })
export class V1Module {}
