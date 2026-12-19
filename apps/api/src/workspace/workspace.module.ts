import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { WorkspaceController } from './workspace.controller.js';
import { WorkspaceService } from './workspace.service.js';
import { NotificationModule } from '../notification/notification.module.js';

@Module({ imports: [PrismaModule, AuthModule, NotificationModule], controllers: [WorkspaceController], providers: [WorkspaceService] })
export class WorkspaceModule {}
