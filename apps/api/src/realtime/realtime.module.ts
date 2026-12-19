import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { CollaborationGateway } from './collaboration.gateway.js';
import { RealtimeEventService } from './realtime-event.service.js';

@Module({ imports: [AuthModule, PrismaModule], providers: [RealtimeEventService, CollaborationGateway], exports: [RealtimeEventService] })
export class RealtimeModule {}
