import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';

// Davomat o'zining admin kirishi (ombor bilan bog'liq emas): login va parol davomat backendining .env faylida
// (ADMIN_LOGIN, ADMIN_PASSWORD). "Robot emasman" — brauzer sha256 topshirig'ini yechadi (RobotCheck)
const DIFFICULTY = 4; // sha256(salt + nonce) boshida nechta "0" (16^4 ≈ 65 ming urinish)
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

const sha256 = (s: string) => createHash('sha256').update(s).digest();
const sameText = (a: string, b: string) => timingSafeEqual(sha256(a), sha256(b));

@Injectable()
export class LoginService {
  // Ishlatilgan topshiriqlar (bitta yechim ikki marta ishlatilmasin): topshiriq -> tugash vaqti
  private readonly used = new Map<string, number>();

  constructor(private readonly config: ConfigService) {}

  private sign(text: string) {
    return createHmac('sha256', String(this.config.get('SESSION_SECRET'))).update(`davomat-challenge.${text}`).digest('hex');
  }

  // Topshiriq imzolangan ("<tugash>.<salt>.<imzo>"): serverda saqlash shart emas
  challenge() {
    const exp = Date.now() + CHALLENGE_TTL_MS;
    const salt = randomBytes(16).toString('hex');
    return { challenge: `${exp}.${salt}.${this.sign(`${exp}.${salt}`)}`, salt, difficulty: DIFFICULTY };
  }

  private checkRobot(challenge: string, nonce: string) {
    const [exp, salt, sig] = challenge.split('.');
    const fail = () => new BadRequestException("Robot tekshiruvi eskirdi, qaytadan urinib ko'ring");
    if (!exp || !salt || !sig || !(Number(exp) > Date.now()) || !sameText(sig, this.sign(`${exp}.${salt}`))) throw fail();
    if (!/^\d{1,12}$/.test(nonce) || !sha256(salt + nonce).toString('hex').startsWith('0'.repeat(DIFFICULTY))) throw fail();
    const now = Date.now();
    for (const [k, t] of this.used) if (t < now) this.used.delete(k);
    if (this.used.has(challenge)) throw fail();
    this.used.set(challenge, Number(exp));
  }

  login(dto: { login: string; password: string; challenge: string; nonce: string }) {
    this.checkRobot(dto.challenge, dto.nonce);
    const okLogin = sameText(dto.login.trim(), String(this.config.get('ADMIN_LOGIN')).trim());
    const okPass = sameText(dto.password, String(this.config.get('ADMIN_PASSWORD')));
    if (!okLogin || !okPass) throw new UnauthorizedException("Login yoki parol noto'g'ri");
    return { login: dto.login.trim() };
  }
}
