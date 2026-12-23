import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createWriteStream } from 'fs';
import { mkdir, readdir, rename, stat, unlink } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { DbService, DEFAULT_WORK_END, DEFAULT_WORK_START, WORKER_NAME } from './db.service';

// Ish bosqichlari olib tashlangan: hamma hisobot shu nom bilan yoziladi
const REPORT_STAGE = 'Ish';

interface TgUser { id: number; first_name?: string; last_name?: string; username?: string; is_bot?: boolean }
interface TgFile { file_id: string }
interface TgMessage {
  message_id: number;
  date: number;
  chat: { id: number; type: string; title?: string };
  from?: TgUser;
  text?: string;
  caption?: string;
  photo?: TgFile[];
  video?: TgFile;
  video_note?: TgFile;
  document?: TgFile & { mime_type?: string };
  contact?: { phone_number: string; user_id?: number };
  reply_to_message?: TgMessage;
}
interface TgUpdate { update_id: number; message?: TgMessage }
export interface Media { type: 'photo' | 'video'; fileId: string }

// Xabardagi rasm yoki video (hujjat qilib yuborilgani ham). Rasmning eng kattasi olinadi (ro'yxat oxirida)
function mediaOf(m?: TgMessage): Media | null {
  if (!m) return null;
  if (m.photo?.length) return { type: 'photo', fileId: m.photo[m.photo.length - 1].file_id };
  const video = m.video ?? m.video_note;
  if (video) return { type: 'video', fileId: video.file_id };
  const mime = m.document?.mime_type ?? '';
  if (m.document && mime.startsWith('video/')) return { type: 'video', fileId: m.document.file_id };
  if (m.document && mime.startsWith('image/')) return { type: 'photo', fileId: m.document.file_id };
  return null;
}

// Telefon raqami bitta ko'rinishda: "+" va raqamlar (Telegram ba'zan "+" siz yuboradi). Saytda ham shunday saqlanadi
export const normPhone = (p: string) => `+${p.replace(/\D/g, '')}`;

// Telegramdan yuklangan isbot fayllari shu yerda saqlanadi (bir fayl qayta-qayta yuklanmasin, video esa
// oldinga-orqaga surilsa ham ochilsin). 3 kundan eskilari o'chiriladi
const MEDIA_DIR = join(tmpdir(), 'davomat-media');
const MEDIA_KEEP_MS = 3 * 24 * 60 * 60 * 1000;

// Telegram bot: guruh yo'q, har bir ishchi botga o'zi shaxsan yozadi (long polling — server tashqaridan ochiq bo'lishi shart emas).
// Dumaloq video -> davomat (ishga keldi); son ("10") -> ish yozuvi, admin tasdig'isiz darhol hisobga qo'shiladi.
// Ish tugash vaqtida (18:00) bot o'zi kelganlardan nechta qilganini so'raydi. Har biriga javob qaytaradi.
// Ishchi avval botda /start bosishi kerak — Telegram bot o'zi birinchi bo'lib yoza olmaydi
@Injectable()
export class BotService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('Telegram');
  private readonly token: string;
  private stopped = false;
  private askTimer?: NodeJS.Timeout;
  lastUpdateAt: Date | null = null;
  lastError: string | null = null;

  constructor(config: ConfigService, private readonly db: DbService) {
    this.token = String(config.get('TELEGRAM_BOT_TOKEN') ?? '').trim();  }

  get enabled() {
    return !!this.token;
  }

  onApplicationBootstrap() {
    if (!this.enabled) {
      this.log.warn('TELEGRAM_BOT_TOKEN berilmagan: bot ishlamaydi');
      return;
    }
    void this.setMenu();
    void this.loop();
    this.askTimer = setInterval(() => void this.askAtWorkEnd().catch((e) => this.log.warn(`Ish oxiri xabari: ${(e as Error).message}`)), 30_000);
  }

  onModuleDestroy() {
    this.stopped = true;
    if (this.askTimer) clearInterval(this.askTimer);
  }

  // Ish tugash vaqtida (18:00) bir marta: bugun kelgan har bir ishchiga shaxsiy xabar, ismi bilan —
  // "Ali, siz bugun nechta qildingiz?". Ishchi faqat sonini yozadi. Bugun sonini allaqachon yozganlar so'ralmaydi
  private async askAtWorkEnd() {
    const now = new Date();
    const today = now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' });
    const time = now.toLocaleTimeString('ru-RU', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' });
    const end = await this.db.getSetting('work_end', DEFAULT_WORK_END);
    // Faqat tugash vaqtidan keyingi 2 soat ichida (server kechasi yoqilsa, kech xabar yubormasin)
    const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    if (mins(time) < mins(end) || mins(time) > mins(end) + 120) return;
    if ((await this.db.getSetting('asked_date', '')) === today) return;

    // Murojaat qisqa bo'lsin: admin kiritgan ismi ("Ali"), bo'lmasa to'liq nomi
    const ask = await this.db.query<{ id: string; name: string }>(
      `SELECT w.telegram_id::text id, COALESCE(NULLIF(trim(w.first_name), ''), ${WORKER_NAME}) AS name
       FROM davomat_workers w
       WHERE w.left_at IS NULL
         AND EXISTS (SELECT 1 FROM davomat_checkins c WHERE c.worker_id = w.telegram_id AND c.work_date = $1)
         AND NOT EXISTS (SELECT 1 FROM davomat_reports r WHERE r.worker_id = w.telegram_id AND r.status <> 'rejected'
                         AND r.work_date = $1 AND (r.at AT TIME ZONE 'Asia/Tashkent')::date = $1)
       ORDER BY 2`, [today],
    );
    await this.db.setSetting('asked_date', today);

    for (const [i, r] of ask.rows.entries()) {
      // Telegram soniyasiga ~30 tadan ko'p xabar yuborishga ruxsat bermaydi
      if (i) await new Promise((ok) => setTimeout(ok, 100));
      // Shaxsiy chat ID = ishchining Telegram ID si
      const text = `${r.name}, siz bugun nechta qildingiz? Sonini yozib yuboring, masalan 10`;
      await this.api('sendMessage', { chat_id: r.id, text })
        .catch((e) => this.log.warn(`${r.name} ga savol yuborilmadi: ${(e as Error).message}`));
    }
    if (ask.rows.length) this.log.log(`Ish oxiri savollari yuborildi (${today}): ${ask.rows.length} ta`);
  }

  // Yozish maydoni yonidagi "Menu" tugmasi: ishchi /start va /help ni yozmasdan bosib tanlaydi
  private async setMenu() {
    try {
      await this.api('setMyCommands', {
        commands: [
          { command: 'start', description: 'Boshlash' },
          { command: 'help', description: 'Yordam' },
        ],
      });
      await this.api('setChatMenuButton', { menu_button: { type: 'commands' } });
    } catch (e) {
      this.log.warn(`Menyu o'rnatilmadi: ${(e as Error).message}`);
    }
  }

  private async api<T>(method: string, body: Record<string, unknown>, timeoutMs = 15_000): Promise<T> {
    const res = await fetch(`https://api.telegram.org/bot${this.token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = (await res.json()) as { ok: boolean; result: T; description?: string };
    if (!data.ok) throw new Error(data.description || `${method} xato`);
    return data.result;
  }

  // Yangi xabarlarni kutadi (25 soniya), keyin qayta so'raydi. Xato bo'lsa 5 soniyadan keyin qayta urinadi
  private async loop() {
    this.log.log('Bot ishchilar xabarlarini tinglayapti');
    // Offset har bir bot uchun alohida (tokenning ":" gacha qismi = bot ID): bot almashtirilsa, eski botning
    // offseti yangisining xabarlarini o'tkazib yubormasin
    const offsetKey = `tg_offset_${this.token.split(':')[0]}`;
    let offset = Number(await this.db.getSetting(offsetKey, '0')) || 0;
    while (!this.stopped) {
      try {
        const updates = await this.api<TgUpdate[]>('getUpdates', { offset, timeout: 25, allowed_updates: ['message'] }, 35_000);
        this.lastError = null;
        for (const u of updates) {
          offset = u.update_id + 1;
          if (u.message) await this.handle(u.message).catch((e) => this.log.error(`Xabar: ${(e as Error).message}`));
        }
        if (updates.length) await this.db.setSetting(offsetKey, String(offset));
      } catch (e) {
        this.lastError = (e as Error).message;
        this.log.warn(`getUpdates: ${this.lastError}`);
        await new Promise((r) => setTimeout(r, 5_000));
      }
    }
  }

  private async handle(m: TgMessage) {
    // Faqat shaxsiy chat: bot guruhga qo'shilsa ham u yerda javob bermaydi
    if (m.chat.type !== 'private') return;
    const u = m.from;
    if (!u || u.is_bot) return;
    this.lastUpdateAt = new Date();

    const tgName = [u.first_name, u.last_name].filter(Boolean).join(' ').trim() || u.username || `ID ${u.id}`;
    // Javoblarda admin saytda kiritgan "Ism Familiya" ishlatiladi, kiritilmagan bo'lsa Telegramdagi nomi
    let w = await this.db.query<{ name: string; stage: string | null }>(
      `UPDATE davomat_workers w SET name = $2, username = $3 WHERE telegram_id = $1 AND left_at IS NULL RETURNING ${WORKER_NAME} AS name, w.stage`,
      [u.id, tgName, u.username ?? null],
    );
    if (!w.rowCount) {
      // Yangi odam (yoki ishdan ketib, qaytib kelgan): faqat admin saytda qo'shgan bo'lsa qabul qilinadi — username,
      // Telegram ID yoki telefon raqami bo'yicha. Raqamni ishchi "Telefon raqamni yuborish" tugmasi bilan o'zi yuboradi;
      // faqat o'zining kontakti qabul qilinadi (boshqa odamning kontaktini yuborib kirib bo'lmaydi)
      const phone = m.contact && m.contact.user_id === u.id ? normPhone(m.contact.phone_number) : null;
      const invite = await this.db.query<{ first_name: string | null; last_name: string | null; stage: string | null }>(
        `DELETE FROM davomat_invites WHERE username IN ($1, $2, $3) RETURNING first_name, last_name, stage`,
        [(u.username ?? '').toLowerCase(), String(u.id), phone ?? ''],
      );
      const inv = invite.rows[0];
      if (!inv) {
        const who = u.username ? `username'ingizni (@${u.username})` : `ID raqamingizni (${u.id})`;
        await this.reply(m, phone
          ? `⛔ ${phone} raqami ishchilar ro'yxatida yo'q. Adminga shu raqamni ayting, u sizni qo'shgach tugmani yana bosing`
          : `⛔ Siz ishchilar ro'yxatida yo'qsiz. Adminga telefon raqamingizni yoki ${who} ayting. U sizni qo'shgach, `
            + `pastdagi "📱 Telefon raqamni yuborish" tugmasini bosing (username yoki ID bilan qo'shilgan bo'lsangiz — /start)`,
          { keyboard: [[{ text: '📱 Telefon raqamni yuborish', request_contact: true }]], resize_keyboard: true, one_time_keyboard: true });
        return;
      }
      w = await this.db.query<{ name: string; stage: string | null }>(
        `INSERT INTO davomat_workers AS w (telegram_id, name, username, first_name, last_name, stage, phone) VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (telegram_id) DO UPDATE SET name = EXCLUDED.name, username = EXCLUDED.username, first_name = EXCLUDED.first_name,
           last_name = EXCLUDED.last_name, stage = EXCLUDED.stage, phone = COALESCE(EXCLUDED.phone, w.phone), left_at = NULL
         RETURNING ${WORKER_NAME} AS name, w.stage`,
        [u.id, tgName, u.username ?? null, inv.first_name, inv.last_name, inv.stage, phone],
      );
      if (m.contact) {
        await this.reply(m, `Assalomu alaykum, ${w.rows[0].name}! Siz ro'yxatga qo'shildingiz. ` + await this.help());
        return;
      }
    }
    const { name } = w.rows[0];
    const text = (m.text ?? m.caption ?? '').trim();
    const at = new Date(m.date * 1000);
    const media = mediaOf(m);
    // Ishchi faqat sonini yozadi ("10", "10 ta", "10 dona")
    const only = /^(\d{1,5})\s*(?:ta|dona)?\.?$/i.exec(text);
    const qty = only && Number(only[1]) > 0 ? Number(only[1]) : null;

    // 1) Ishga keldi: faqat dumaloq video (Telegram "video xabar") — foydalanuvchi so'ragan. Kunning birinchisi davomat vaqti
    // bo'ladi, videoni admin saytda ko'radi. Oddiy video yoki "keldim" yozsa, dumaloq video yuborishni aytadi
    if (m.video_note) {
      const time = at.toLocaleTimeString('ru-RU', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' });
      const start = await this.db.getSetting('work_start', DEFAULT_WORK_START);
      const end = await this.db.getSetting('work_end', DEFAULT_WORK_END);
      // Ish tugash vaqtidan keyin yuborilgan video ertangi kun davomatiga yoziladi (foydalanuvchi so'ragan)
      const nextDay = time >= end;
      const ins = await this.db.query<{ work_date: string; n: number }>(
        `WITH d AS (SELECT ($2::timestamptz AT TIME ZONE 'Asia/Tashkent')::date + $5::int AS work_date)
         INSERT INTO davomat_checkins (worker_id, at, message_id, media_file_id, work_date)
         SELECT $1, $2, $3, $4, d.work_date FROM d
         RETURNING to_char(work_date, 'YYYY-MM-DD') work_date,
           (SELECT count(*)::int FROM davomat_checkins c, d WHERE c.worker_id = $1 AND c.work_date = d.work_date) n`,
        [u.id, at, m.message_id, m.video_note.file_id, nextDay ? 1 : 0],
      );
      const { work_date: workDate, n } = ins.rows[0];
      if (nextDay) {
        const [, mm, dd] = workDate.split('-');
        await this.reply(m, n
          ? `Ertangi kun (${dd}.${mm}) davomatingiz allaqachon yozilgan 👍`
          : `✅ ${name} — soat ${time}, ish ${end} da tugagan. Ertangi kun (${dd}.${mm}) davomatiga yozildi`);
      } else if (!n) {
        const late = time > start;
        await this.reply(m, `✅ ${name} — ishga keldi, soat ${time}${late ? ` (⚠️ kechikdi, ish ${start} da boshlanadi)` : ''}. Ish vaqti: ${start}–${end}`);
      } else {
        await this.reply(m, `Siz bugun ishga kelganingiz allaqachon yozilgan 👍`);
      }
      return;
    }
    if ((media?.type === 'video' && !qty) || /^(✅\s*)?(ishga\s+)?keldim!?$/i.test(text)) {
      await this.reply(m, `🎥 Ishga kelganingizda dumaloq video yuboring: yozish maydonidagi mikrofon belgisini bir marta bossangiz `
        + `kamera belgisiga o'zgaradi, keyin uni bosib turib video oling`);
      return;
    }

    if (!qty) {
      if (text.startsWith('/start')) {
        await this.reply(m, `Assalomu alaykum, ${name}! ` + await this.help());
      } else if (text.startsWith('/help')) {
        await this.reply(m, await this.help());
      } else if (text || media) {
        await this.reply(m, `❓ Tushunmadim. ${await this.help()}`);
      }
      return;
    }

    // 2) Son — ish hisoboti. Ish tugash vaqtidan (18:00) oldin yozilgani bugunga yoziladi. Undan keyin birinchi yozilgan son
    // ham bugunniki (botning "bugun nechta qildingiz?" savoliga javob). Bugungi son allaqachon yozilgan bo'lsa, keyingisi
    // 18:00 dan keyingi qo'shimcha ish: ertangi kunga yoziladi (foydalanuvchi so'ragan).
    // Bugun ham, o'sha kunga ham dumaloq video yubormagan (ishga kelmagan) ishchidan qabul qilinmaydi
    const time = at.toLocaleTimeString('ru-RU', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' });
    const afterEnd = time >= await this.db.getSetting('work_end', DEFAULT_WORK_END);
    const today = at.toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' });
    // came — bugun ishga kelgan; counted — bugungi son bugun allaqachon yozilgan
    // (kechagi qo'shimcha ish ham work_date = bugun bo'ladi, lekin u kecha yozilgan — hisobga olinmaydi)
    const state = await this.db.query<{ came: boolean; counted: boolean; tomorrow: string }>(
      `SELECT EXISTS (SELECT 1 FROM davomat_checkins WHERE worker_id = $1 AND work_date = $2::date) came,
         EXISTS (SELECT 1 FROM davomat_reports WHERE worker_id = $1 AND work_date = $2::date AND status <> 'rejected'
           AND (at AT TIME ZONE 'Asia/Tashkent')::date = $2::date) counted,
         ($2::date + 1)::text tomorrow`, [u.id, today],
    );
    const { came, counted, tomorrow } = state.rows[0];
    const nextDay = afterEnd && (counted || !came);
    const workDate = nextDay ? tomorrow : today;
    const allowed = came || (afterEnd && (await this.db.query(
      `SELECT 1 FROM davomat_checkins WHERE worker_id = $1 AND work_date = $2::date LIMIT 1`, [u.id, tomorrow],
    )).rowCount);
    if (!allowed) {
      await this.reply(m, `⛔ Bugun ishga kelganingiz yozilmagan, shuning uchun son qabul qilinmadi. Avval dumaloq video yuboring, keyin sonini yozing`);
      return;
    }
    // Admin tasdig'i kerak emas (foydalanuvchi so'ragan): darhol tasdiqlangan bo'lib yoziladi
    await this.db.query(
      `INSERT INTO davomat_reports (worker_id, at, stage, size, qty, orig_qty, raw, message_id, status, work_date)
       VALUES ($1, $2, $3, NULL, $4, $4, $5, $6, 'approved', $7)`,
      [u.id, at, REPORT_STAGE, qty, text.slice(0, 200), m.message_id, workDate],
    );
    const [, mm, dd] = workDate.split('-');
    await this.reply(m, nextDay
      ? `✅ Yozildi: ${qty} dona — ertangi kun (${dd}.${mm}) hisobiga. Rahmat, ${name}!`
      : `✅ Yozildi: ${qty} dona. Rahmat, ${name}!`);
  }

  // Admin saytda tasdiqlagach yoki rad etgach: ishchiga shaxsiy chatda, o'sha xabariga javob qilib
  async notifyReview(chatId: number, messageId: number | null, text: string) {
    if (!this.enabled) return;
    try {
      await this.api('sendMessage', { chat_id: chatId, text, ...(messageId ? { reply_to_message_id: messageId, allow_sending_without_reply: true } : {}) });
    } catch (e) {
      this.log.warn(`Tasdiq xabari yuborilmadi: ${(e as Error).message}`);
    }
  }

  // Isbot faylini (rasm yoki video) Telegramdan yuklab, diskdagi yo'lini qaytaradi. Telegram bot 20 MB dan
  // katta faylni bermaydi — unda xato qaytadi va admin uni Telegramning o'zida ko'radi
  async mediaFile(fileId: string) {
    if (!/^[\w-]{10,200}$/.test(fileId)) throw new Error('Fayl topilmadi');
    const path = join(MEDIA_DIR, fileId);
    if (await stat(path).then(() => true, () => false)) return path;
    const f = await this.api<{ file_path?: string }>('getFile', { file_id: fileId });
    if (!f.file_path) throw new Error('Fayl topilmadi');
    const res = await fetch(`https://api.telegram.org/file/bot${this.token}/${f.file_path}`, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok || !res.body) throw new Error("Faylni Telegramdan yuklab bo'lmadi");
    await mkdir(MEDIA_DIR, { recursive: true });
    void this.cleanMedia();
    // Avval vaqtinchalik nomga yoziladi: yuklash yarmida uzilsa, chala fayl ko'rsatilmaydi
    const part = `${path}.${process.pid}.part`;
    await pipeline(Readable.fromWeb(res.body as import('stream/web').ReadableStream), createWriteStream(part));
    await rename(part, path);
    return path;
  }

  private async cleanMedia() {
    for (const name of await readdir(MEDIA_DIR).catch(() => [])) {
      const p = join(MEDIA_DIR, name);
      const s = await stat(p).catch(() => null);
      if (s && Date.now() - s.mtimeMs > MEDIA_KEEP_MS) await unlink(p).catch(() => {});
    }
  }

  private async help() {
    const end = await this.db.getSetting('work_end', DEFAULT_WORK_END);
    return `Ishga kelganingizda shu yerga dumaloq video yuboring — davomat bo'lib yoziladi. `
      + `Soat ${end} da bot o'zi bugun nechta qilganingizni so'raydi — sonini yozing, masalan 10. `
      + `Undan keyin yana ishlasangiz, qo'shimcha sonni yozing — u ertangi kunga yoziladi`;
  }

  private async reply(m: TgMessage, text: string, keyboard?: Record<string, unknown>) {
    try {
      // Avval berilgan "Ishga keldim" tugmasi ishchilar ekranidan olib tashlanadi (endi dumaloq video kerak);
      // ro'yxatda yo'q odamga esa "Telefon raqamni yuborish" tugmasi beriladi
      await this.api('sendMessage', {
        chat_id: m.chat.id, text, reply_to_message_id: m.message_id, allow_sending_without_reply: true,
        reply_markup: keyboard ?? { remove_keyboard: true },
      });
    } catch (e) {
      this.log.warn(`Javob yuborilmadi: ${(e as Error).message}`);
    }
  }
}
