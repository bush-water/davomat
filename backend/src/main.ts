import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.disable('x-powered-by');
  // Frontend (Next) so'rovlarni shu kompyuterdan uzatadi: mijozning haqiqiy IP si X-Forwarded-For da keladi.
  // Faqat lokal proxy ga ishoniladi — so'rovlar cheklovi har bir mijoz uchun alohida ishlaydi
  app.set('trust proxy', 'loopback');
  app.use((_req: unknown, res: { setHeader: (k: string, v: string) => void }, next: () => void) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, stopAtFirstError: true }));
  const port = Number(process.env.PORT) || 4200;
  // Faqat shu kompyuterdan ochiladi: brauzer backendga frontend orqali murojaat qiladi
  const host = process.env.HOST || '127.0.0.1';
  await app.listen(port, host);
  console.log(`Davomat backendi ishga tushdi: http://${host}:${port}`);
}
bootstrap();
