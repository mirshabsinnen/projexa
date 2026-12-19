import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ProjectController } from './project.controller.js';
import { ProjectService } from './project.service.js';
import { RealtimeModule } from '../realtime/realtime.module.js';

@Module({ imports: [PrismaModule, AuthModule, RealtimeModule], controllers: [ProjectController], providers: [ProjectService] })
export class ProjectModule {}
