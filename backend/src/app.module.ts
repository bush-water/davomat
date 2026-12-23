import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AdminAuth, AdminGuard } from './admin-auth';
import { ApiController } from './api.controller';
import { BotService } from './bot.service';
import { DbService } from './db.service';
import { LoginService } from './login.service';

// .env tekshiriladi: baza, admin login/paroli yoki maxfiy kalit berilmagan bo'lsa server ishga tushmaydi
function validateEnv(config: Record<string, unknown>) {
  const errors: string[] = [];
  if (!String(config.DATABASE_URL ?? '').trim()) errors.push('DATABASE_URL berilmagan (davomatning alohida bazasi)');
  if (!String(config.ADMIN_LOGIN ?? '').trim()) errors.push('ADMIN_LOGIN berilmagan');
  if (String(config.ADMIN_PASSWORD ?? '').length < 8) errors.push("ADMIN_PASSWORD kamida 8 belgi bo'lishi kerak");
  if (String(config.SESSION_SECRET ?? '').trim().length < 32) errors.push("SESSION_SECRET kamida 32 belgi bo'lishi kerak");
  if (errors.length) throw new Error('.env da xatolik:\n  - ' + errors.join('\n  - '));
  return config;
}

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 120 }],
      errorMessage: "Juda ko'p so'rov. Birozdan keyin qayta urinib ko'ring",
    }),
  ],
  controllers: [ApiController],
  providers: [DbService, BotService, LoginService, AdminAuth, AdminGuard, { provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
