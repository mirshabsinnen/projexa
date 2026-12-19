import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { TaskController } from './task.controller.js';
import { TaskService } from './task.service.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { NotificationModule } from '../notification/notification.module.js';

@Module({ imports: [PrismaModule, AuthModule, RealtimeModule, NotificationModule], controllers: [TaskController], providers: [TaskService] })
export class TaskModule {}
