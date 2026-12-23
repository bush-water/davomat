import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';
import { Request, Response } from 'express';

// Admin kirishi: login va parol davomatning o'z .env faylida (LoginService tekshiradi).
// To'g'ri bo'lsa, imzolangan cookie beriladi ("<tugash vaqti>.<login>.<imzo>").
// Cookie httpOnly — JavaScript o'qiy olmaydi; SameSite=Strict — begona sayt uning nomidan so'rov yubora olmaydi
export const COOKIE = 'davomat_admin';
const TTL_MS = 12 * 60 * 60 * 1000; // 12 soat

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

function readCookie(req: Request, name: string) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

@Injectable()
export class AdminAuth {
  constructor(private readonly config: ConfigService) {}

  private sign(exp: number, login: string) {
    return createHmac('sha256', String(this.config.get('SESSION_SECRET'))).update(`davomat-admin.${exp}.${login}`).digest('hex');
  }

  // Login va parol tekshirilgandan keyin chaqiriladi
  login(res: Response, login: string) {
    const exp = Date.now() + TTL_MS;
    const name = Buffer.from(login).toString('base64url');
    res.cookie(COOKIE, `${exp}.${name}.${this.sign(exp, login)}`, {
      httpOnly: true, sameSite: 'strict', path: '/', maxAge: TTL_MS,
      // https orqali ochilganda (Cloudflare va h.k.) cookie faqat https da yuboriladi
      secure: res.req.headers['x-forwarded-proto'] === 'https',
    });
  }

  logout(res: Response) {
    res.clearCookie(COOKIE, { path: '/' });
  }

  // Kirgan adminning logini yoki null
  currentLogin(req: Request) {
    const [exp, name, sig] = (readCookie(req, COOKIE) ?? '').split('.');
    if (!exp || !name || !sig || !(Number(exp) > Date.now())) return null;
    const login = Buffer.from(name, 'base64url').toString();
    return safeEqual(sig, this.sign(Number(exp), login)) ? login : null;
  }

  isLoggedIn(req: Request) {
    return this.currentLogin(req) !== null;
  }
}

const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly auth: AdminAuth) {}

  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<Request>();
    // Ma'lumot o'zgartiradigan so'rovlar faqat saytning o'z skriptidan (CSRF himoya)
    if (!SAFE_METHODS.includes(req.method) && req.headers['x-requested-with'] !== 'XMLHttpRequest') {
      throw new ForbiddenException("So'rov rad etildi");
    }
    if (!this.auth.isLoggedIn(req)) throw new UnauthorizedException('Qayta kiring');
    return true;
  }
}
