import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { getAppConfig } from './common/config.util';
import { redactMongoUrl } from './common/crypto.util';
import { AllExceptionsFilter } from './common/http-exception.filter';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const cfg = getAppConfig();
  const app = await NestFactory.create(AppModule);

  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableCors({
    origin: cfg.corsOrigin === '*' ? true : cfg.corsOrigin.split(','),
    credentials: true,
  });

  await app.listen(cfg.port);
  logger.log(`Proxy Manager v2 listening on port ${cfg.port}`);
  logger.log(`MongoDB target: ${redactMongoUrl(cfg.mongoUrl)}`);
}
bootstrap();
