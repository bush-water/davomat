import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

// Hisobotni tasdiqlash: admin rasmga qarab sonni tuzatishi mumkin (berilmasa ishchi yozgani qoladi)
export class ReviewDto {
  @IsOptional()
  @IsInt({ message: 'Soni butun son bo\'lsin' })
  @Min(1, { message: 'Soni kamida 1 bo\'lsin' })
  @Max(99999)
  qty?: number;
}

// Kirish: davomatning o'z login va paroli (.env dagi ADMIN_LOGIN, ADMIN_PASSWORD)
export class LoginDto {
  @IsString()
  @IsNotEmpty({ message: 'Loginni kiriting' })
  @MaxLength(100)
  login: string;

  @IsString()
  @IsNotEmpty({ message: 'Parolni kiriting' })
  @MaxLength(200)
  password: string;

  // "Robot emasman" tekshiruvi: GET /challenge topshirig'i va brauzer topgan yechim (LoginService tekshiradi)
  @IsString({ message: 'Robot emasligingizni tasdiqlang' })
  @IsNotEmpty({ message: 'Robot emasligingizni tasdiqlang' })
  challenge: string;

  @MaxLength(20, { message: 'Robot emasligingizni tasdiqlang' })
  @IsString({ message: 'Robot emasligingizni tasdiqlang' })
  nonce: string;
}

// Sozlamalar: ish bosqichlari (tartibi bilan), ish boshlanish va tugash vaqti
export class SettingsDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(30, { each: true, message: "Bosqich nomi 30 belgidan oshmasin" })
  stages?: string[];

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: "Vaqt SS:DD ko'rinishida bo'lsin, masalan 08:00" })
  workStart?: string;

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: "Vaqt SS:DD ko'rinishida bo'lsin, masalan 18:00" })
  workEnd?: string;
}

// Admin ishchini qo'shadi: Telegram username, telefon raqami (+998...) yoki Telegram ID, ism, ishi.
// Ishchi botda /start bosganda (yoki telefon raqamini yuborganda) shular orqali taniladi.
// Raqamdagi bo'shliq, chiziqcha va qavslar olib tashlanadi ("+998 90 123-45-67")
export class InviteDto {
  @Transform(({ value }) => (typeof value === 'string' && /^[+\d\s()-]+$/.test(value.trim()) ? value.replace(/[\s()-]/g, '') : value))
  @IsString()
  @Matches(/^(@?[A-Za-z][A-Za-z0-9_]{4,31}|\+\d{9,15}|\d{5,15})$/, {
    message: "Username, telefon yoki ID noto'g'ri (masalan @ali_valiyev, +998901234567 yoki 123456789)",
  })
  username: string;

  @IsString()
  @IsNotEmpty({ message: 'Ismni kiriting' })
  @MaxLength(40, { message: 'Ism 40 belgidan oshmasin' })
  firstName: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  stage?: string;
}

// Ishchining ismi (bo'sh qoldirilsa Telegramdagi nomi ko'rsatiladi)
export class WorkerNameDto {
  @IsString()
  @MaxLength(40, { message: 'Ism 40 belgidan oshmasin' })
  firstName: string;

  // Ishchiga berilgan vazifa (bosqich nomi); bo'sh — vazifa berilmagan
  @IsOptional()
  @IsString()
  @MaxLength(30)
  stage?: string;
}
