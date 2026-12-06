import cookieParser from 'cookie-parser';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule, ObserveInstrument } from './app.module.js';
import { isAllowedOrigin, loadAuthConfig } from './auth/auth.config.js';

type CorsOriginCallback = (error: Error | null, origin?: boolean | string) => void;

export async function createApplication() {
  const authConfig = loadAuthConfig();
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });

  app.use(cookieParser());
  app.enableCors({
    origin: (requestOrigin: string | undefined, callback: CorsOriginCallback) => {
      callback(null, isAllowedOrigin(requestOrigin, authConfig.webOrigin));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token'],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: false,
    }),
  );
  app.setGlobalPrefix('api/v1');
  return app;
}
