import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';

// Davomat o'zining alohida bazasida saqlanadi (ombor bazasi bilan bog'liq emas), jadvallar "davomat_" bilan boshlanadi.
// Jadvallar server ishga tushganda yo'q bo'lsa yaratiladi
// Ish bosqichlari oldindan berilmaydi: admin o'zi Sozlamalarda kiritadi (foydalanuvchi so'ragan)
export const DEFAULT_STAGES: string[] = [];
// Ishchining ko'rsatiladigan nomi: admin kiritgan ismi, bo'lmasa Telegramdagi nomi (SQL ifoda, w = davomat_workers).
// Familiya kerak emas (foydalanuvchi so'ragan)
export const WORKER_NAME = `COALESCE(NULLIF(trim(w.first_name), ''), w.name)`;
export const DEFAULT_WORK_START = '08:00';
export const DEFAULT_WORK_END = '18:00';
// Hisobot holati: pending — admin hali ko'rmagan, approved — hisobga qo'shiladi, rejected — rad etilgan
export type ReportStatus = 'pending' | 'approved' | 'rejected';

@Injectable()
export class DbService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Baza');
  readonly pool: Pool;

  constructor(config: ConfigService) {
    this.pool = new Pool({ connectionString: config.get<string>('DATABASE_URL'), max: 5 });
  }

  query<T extends object = Record<string, unknown>>(sql: string, params: unknown[] = []) {
    return this.pool.query<T>(sql, params);
  }

  async onModuleInit() {
    // Ishchi: Telegram foydalanuvchisi (botga birinchi yozganda o'zi qo'shiladi)
    await this.query(`CREATE TABLE IF NOT EXISTS davomat_workers (
      telegram_id bigint PRIMARY KEY,
      name text NOT NULL,
      username text,
      created_at timestamptz NOT NULL DEFAULT now()
    )`);
    // Ishchining haqiqiy ismi va familiyasi (admin saytdagi "Ishchilar" bo'limida kiritadi);
    // kiritilmaguncha Telegramdagi nomi ko'rsatiladi
    await this.query(`ALTER TABLE davomat_workers ADD COLUMN IF NOT EXISTS first_name text, ADD COLUMN IF NOT EXISTS last_name text`);
    // Ishchiga berilgan vazifa (bosqich, masalan "Svarka"): ish oxirida bot shu bilan so'raydi, ishchi faqat sonini yozadi
    await this.query(`ALTER TABLE davomat_workers ADD COLUMN IF NOT EXISTS stage text`);
    // Ishdan ketgan ishchi (admin o'chirgan): ro'yxatda ko'rinmaydi va bot uni qabul qilmaydi, lekin ishlagan kunlari
    // hisobotlarda va Excelda qoladi (oylik hisoblash uchun)
    await this.query(`ALTER TABLE davomat_workers ADD COLUMN IF NOT EXISTS left_at timestamptz`);
    // Telefon raqami ("+998901234567"): username'i yo'q ishchi botga raqamini yuborib qo'shilganda saqlanadi
    await this.query(`ALTER TABLE davomat_workers ADD COLUMN IF NOT EXISTS phone text`);
    // Davomat: ishga kelganda yuborilgan dumaloq video
    await this.query(`CREATE TABLE IF NOT EXISTS davomat_checkins (
      id serial PRIMARY KEY,
      worker_id bigint NOT NULL REFERENCES davomat_workers(telegram_id) ON DELETE CASCADE,
      at timestamptz NOT NULL DEFAULT now(),
      message_id bigint
    )`);
    // Dumaloq videoning Telegram fayli: admin saytda ko'radi
    await this.query(`ALTER TABLE davomat_checkins ADD COLUMN IF NOT EXISTS media_file_id text`);
    // Davomat qaysi kunga yoziladi: ish tugash vaqtidan (18:00) keyin yuborilgan video ertangi kunga (foydalanuvchi so'ragan).
    // Yuborilgan paytda hisoblanadi — keyin ish vaqti o'zgartirilsa, eski yozuvlar surilmaydi. Avvalgilari o'z kunida qoladi
    await this.query(`ALTER TABLE davomat_checkins ADD COLUMN IF NOT EXISTS work_date date`);
    await this.query(`UPDATE davomat_checkins SET work_date = (at AT TIME ZONE 'Asia/Tashkent')::date WHERE work_date IS NULL`);
    // Ish yozuvi: qaysi bosqichda nechta qilindi ("svarka 10"); size — eski yozuvlar uchun qoldirilgan
    await this.query(`CREATE TABLE IF NOT EXISTS davomat_reports (
      id serial PRIMARY KEY,
      worker_id bigint NOT NULL REFERENCES davomat_workers(telegram_id) ON DELETE CASCADE,
      at timestamptz NOT NULL DEFAULT now(),
      stage text NOT NULL,
      size text,
      qty integer NOT NULL CHECK (qty > 0),
      raw text NOT NULL,
      message_id bigint
    )`);
    // Isbot va tasdiqlash (foydalanuvchi so'ragan: ishchi sonni oshirib yozmasin). Hisobot rasm yoki video bilan keladi
    // (media_type: photo | video, media_file_id — Telegramdagi fayl) va admin tasdiqlamaguncha "pending" turadi:
    // jamilarga, oylikka va Excelga faqat "approved" qo'shiladi. Avvalgi yozuvlar tasdiqlangan hisoblanadi (DEFAULT).
    // orig_qty — ishchi yozgan son (admin tuzatsa ham saqlanadi)
    await this.query(`ALTER TABLE davomat_reports
      ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'approved',
      ADD COLUMN IF NOT EXISTS media_type text,
      ADD COLUMN IF NOT EXISTS media_file_id text,
      ADD COLUMN IF NOT EXISTS orig_qty integer,
      ADD COLUMN IF NOT EXISTS reviewed_at timestamptz`);
    // Son qaysi kunga yoziladi: ish tugash vaqtidan (18:00) keyin yozilgani ertangi kunga (foydalanuvchi so'ragan),
    // davomatdagi kabi yozilgan paytda hisoblanadi. Avvalgilari o'z kunida qoladi
    await this.query(`ALTER TABLE davomat_reports ADD COLUMN IF NOT EXISTS work_date date`);
    await this.query(`UPDATE davomat_reports SET work_date = (at AT TIME ZONE 'Asia/Tashkent')::date WHERE work_date IS NULL`);
    await this.query(`CREATE INDEX IF NOT EXISTS davomat_reports_pending ON davomat_reports (at) WHERE status = 'pending'`);
    await this.query(`CREATE TABLE IF NOT EXISTS davomat_settings (key text PRIMARY KEY, value text NOT NULL)`);
    // Admin qo'shgan, lekin botda hali /start bosmagan ishchilar: Telegram username (kichik harf, @ siz) bo'yicha.
    // Shu username bilan botga yozganda davomat_workers ga o'tadi. Ro'yxatda yo'q odamni bot qabul qilmaydi
    await this.query(`CREATE TABLE IF NOT EXISTS davomat_invites (
      username text PRIMARY KEY,
      first_name text,
      last_name text,
      stage text,
      created_at timestamptz NOT NULL DEFAULT now()
    )`);
    await this.query(`CREATE INDEX IF NOT EXISTS davomat_checkins_at ON davomat_checkins (at)`);
    await this.query(`CREATE INDEX IF NOT EXISTS davomat_checkins_work_date ON davomat_checkins (work_date)`);
    await this.query(`CREATE INDEX IF NOT EXISTS davomat_reports_at ON davomat_reports (at)`);
    await this.query(`CREATE INDEX IF NOT EXISTS davomat_reports_work_date ON davomat_reports (work_date)`);
    this.log.log('Davomat jadvallari tayyor');
  }

  async onModuleDestroy() {
    await this.pool.end();
  }

  async getSetting(key: string, fallback: string) {
    const r = await this.query<{ value: string }>(`SELECT value FROM davomat_settings WHERE key = $1`, [key]);
    return r.rows[0]?.value ?? fallback;
  }

  async setSetting(key: string, value: string) {
    await this.query(
      `INSERT INTO davomat_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [key, value],
    );
  }

  async stages() {
    const raw = await this.getSetting('stages', JSON.stringify(DEFAULT_STAGES));
    try {
      const list = JSON.parse(raw);
      return Array.isArray(list) ? (list as string[]) : DEFAULT_STAGES;
    } catch {
      return DEFAULT_STAGES;
    }
  }
}
