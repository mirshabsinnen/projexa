import { createApplication } from './bootstrap.js';

async function bootstrap() {
  const app = await createApplication();
  await app.listen(process.env.PORT ?? 3001);
}
await bootstrap();
