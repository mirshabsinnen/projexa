import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { CommentController } from './comment.controller.js';
import { CommentService } from './comment.service.js';
import { NotificationModule } from '../notification/notification.module.js';

@Module({ imports: [AuthModule, PrismaModule, RealtimeModule, NotificationModule], controllers: [CommentController], providers: [CommentService] })
export class CommentModule {}
