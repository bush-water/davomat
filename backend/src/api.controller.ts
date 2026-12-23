import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Post, Put, Query, Req, Res,
  UnauthorizedException, UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { AdminAuth, AdminGuard } from './admin-auth';
import { BotService, normPhone } from './bot.service';
import { DbService, DEFAULT_WORK_END, DEFAULT_WORK_START, ReportStatus, WORKER_NAME } from './db.service';
import { InviteDto, LoginDto, ReviewDto, SettingsDto, WorkerNameDto } from './dto';
import { LoginService } from './login.service';

// Hisobot ustunlari (r = davomat_reports): saytga holati va isbot turi bilan beriladi
interface ReportRow {
  id: number; time: string; stage: string; size: string | null; qty: number; origQty: number | null; raw: string;
  status: ReportStatus; mediaType: 'photo' | 'video' | null;
}
const REPORT_COLS = `r.id, to_char(r.at AT TIME ZONE 'Asia/Tashkent', 'HH24:MI') "time", r.stage, r.size, r.qty, r.orig_qty "origQty",
  r.raw, r.status, r.media_type "mediaType"`;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
// Bugungi sana Toshkent vaqti bo'yicha
const todayTashkent = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' });

// Davomat sayti API: kirish (davomatning o'z login/paroli bilan), kunlik va oylik hisobot, yozuvni o'chirish, sozlamalar
@Controller()
export class ApiController {
  constructor(
    private readonly auth: AdminAuth,
    private readonly loginService: LoginService,
    private readonly db: DbService,
    private readonly bot: BotService,
  ) {}

  @Get('challenge')
  challenge() {
    return this.loginService.challenge();
  }

  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const r = this.loginService.login(dto);
    this.auth.login(res, r.login);
    return { ok: true, login: r.login };
  }

  @Post('logout')
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response) {
    this.auth.logout(res);
    return { ok: true };
  }

  @Get('me')
  me(@Req() req: Request) {
    const login = this.auth.currentLogin(req);
    if (!login) throw new UnauthorizedException('Kirilmagan');
    return { login };
  }

  // Bir kunlik hisobot: har bir ishchi — kelgan vaqti (birinchi video), kechikdimi, bosqichlar bo'yicha soni;
  // shu kunning barcha yozuvlari ro'yxati
  @Get('day')
  @UseGuards(AdminGuard)
  async day(@Query('date') date?: string) {
    const d = date && DATE_RE.test(date) ? date : todayTashkent();
    // Ish bosqichlari olib tashlangan: jadvalda bosqich ustunlari yo'q, faqat jami soni
    const stages: string[] = [];
    const [workStart, workEnd, workers, checkins, reports] = await Promise.all([
      this.db.getSetting('work_start', DEFAULT_WORK_START),
      this.db.getSetting('work_end', DEFAULT_WORK_END),
      this.db.query<{ telegram_id: string; name: string; username: string | null; left: boolean }>(
        `SELECT telegram_id::text, ${WORKER_NAME} AS name, username, left_at IS NOT NULL "left" FROM davomat_workers w ORDER BY 2`,
      ),
      // Kunning birinchi kelishi va uning dumaloq videosi (bo'lsa). prev — kechagi kun ish tugagandan keyin yuborilgan
      // (shu kunga yozilgan), u kechikish hisoblanmaydi
      this.db.query<{ worker_id: string; first: string; prev: boolean; checkin_id: number; has_video: boolean }>(
        `SELECT DISTINCT ON (worker_id) worker_id::text, to_char(at AT TIME ZONE 'Asia/Tashkent', 'HH24:MI') first,
           (at AT TIME ZONE 'Asia/Tashkent')::date < work_date prev, id checkin_id, media_file_id IS NOT NULL has_video
         FROM davomat_checkins WHERE work_date = $1 ORDER BY worker_id, at`, [d],
      ),
      this.db.query<ReportRow & { worker_id: string }>(
        `SELECT ${REPORT_COLS}, worker_id::text
         FROM davomat_reports r WHERE r.work_date = $1 ORDER BY r.at DESC, r.id DESC`, [d],
      ),
    ]);
    const firstBy = new Map(checkins.rows.map((c) => [c.worker_id, c]));
    const videoBy = new Map(checkins.rows.filter((c) => c.has_video).map((c) => [c.worker_id, c.checkin_id]));
    // Ishdan ketgan (o'chirilgan) ishchi kunlik hisobotda ko'rsatilmaydi va "Ishga keldi" soniga qo'shilmaydi
    const active = workers.rows.filter((w) => !w.left);
    const activeIds = new Set(active.map((w) => w.telegram_id));
    const rows = active.map((w) => {
      // Jamiga faqat admin tasdiqlagan hisobotlar qo'shiladi
      const mine = reports.rows.filter((r) => r.worker_id === w.telegram_id && r.status === 'approved');
      const byStage = Object.fromEntries(stages.map((s) => [s, mine.filter((r) => r.stage === s).reduce((n, r) => n + r.qty, 0)]));
      const c = firstBy.get(w.telegram_id);
      const came = c?.first ?? null;
      return {
        id: w.telegram_id, name: w.name, username: w.username, came, cameYesterday: !!c?.prev,
        late: !!c && !c.prev && c.first > workStart, byStage, total: mine.reduce((n, r) => n + r.qty, 0),
        checkinVideo: videoBy.get(w.telegram_id) ?? null,
      };
    });
    const names = new Map(workers.rows.map((w) => [w.telegram_id, w.name]));
    return {
      date: d, workStart, workEnd, stages, rows,
      reports: reports.rows.filter((r) => activeIds.has(r.worker_id)).map((r) => ({ ...r, worker: names.get(r.worker_id) ?? r.worker_id })),
    };
  }

  // Oylik hisobot: har bir ishchi — necha kun kelgan, necha kun kechikkan, bosqichlar bo'yicha jami soni;
  // kunlik jadval uchun har bir kun: kelganmi va bosqichlar bo'yicha soni (Excel'dagi ISHLAD / DAM / son jadvali)
  @Get('month')
  @UseGuards(AdminGuard)
  async month(@Query('month') month?: string) {
    const m = month && MONTH_RE.test(month) ? month : todayTashkent().slice(0, 7);
    const stages: string[] = [];
    const [workStart, workEnd] = await Promise.all([
      this.db.getSetting('work_start', DEFAULT_WORK_START), this.db.getSetting('work_end', DEFAULT_WORK_END),
    ]);
    const [workers, days, sums, dayCame, dayQty] = await Promise.all([
      // joined — botda /start bosgan kuni: undan oldingi kunlar DAM emas, bo'sh ko'rsatiladi
      this.db.query<{ telegram_id: string; name: string; left: string | null; joined: string }>(
        `SELECT telegram_id::text, ${WORKER_NAME} AS name, to_char(left_at AT TIME ZONE 'Asia/Tashkent', 'YYYY-MM-DD') "left",
           to_char(created_at AT TIME ZONE 'Asia/Tashkent', 'YYYY-MM-DD') joined
         FROM davomat_workers w ORDER BY 2`,
      ),
      this.db.query<{ worker_id: string; came: number; late: number }>(
        // Kechagi kun ish tugagandan keyin yuborilgani (shu kunga yozilgan) kechikish hisoblanmaydi
        `SELECT worker_id::text, count(*)::int came, count(*) FILTER (WHERE (first AT TIME ZONE 'Asia/Tashkent')::date = d
             AND to_char(first AT TIME ZONE 'Asia/Tashkent', 'HH24:MI') > $2)::int late FROM (
           SELECT worker_id, work_date d, min(at) first
           FROM davomat_checkins WHERE to_char(work_date, 'YYYY-MM') = $1 GROUP BY 1, 2
         ) x GROUP BY worker_id`, [m, workStart],
      ),
      this.db.query<{ worker_id: string; stage: string; qty: number }>(
        `SELECT worker_id::text, stage, sum(qty)::int qty FROM davomat_reports
         WHERE status = 'approved' AND to_char(work_date, 'YYYY-MM') = $1 GROUP BY 1, 2`, [m],
      ),
      this.db.query<{ worker_id: string; d: string }>(
        `SELECT DISTINCT worker_id::text, to_char(work_date, 'YYYY-MM-DD') d
         FROM davomat_checkins WHERE to_char(work_date, 'YYYY-MM') = $1`, [m],
      ),
      this.db.query<{ worker_id: string; d: string; stage: string; qty: number }>(
        `SELECT worker_id::text, to_char(work_date, 'YYYY-MM-DD') d, stage, sum(qty)::int qty
         FROM davomat_reports
         WHERE status = 'approved' AND to_char(work_date, 'YYYY-MM') = $1 GROUP BY 1, 2, 3`, [m],
      ),
    ]);
    // Oyning kunlari; joriy oyda — bugungacha (kelajak kunlar jadvalda ko'rsatilmaydi)
    const today = todayTashkent();
    const last = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0).getDate();
    const dates = Array.from({ length: last }, (_, i) => `${m}-${String(i + 1).padStart(2, '0')}`).filter((d) => d <= today);
    const dayBy = new Map(days.rows.map((r) => [r.worker_id, r]));
    const rows = workers.rows.map((w) => {
      const byStage = Object.fromEntries(stages.map((s) => [s, sums.rows.find((r) => r.worker_id === w.telegram_id && r.stage === s)?.qty ?? 0]));
      const daily: Record<string, { came: boolean; byStage: Record<string, number> }> = {};
      for (const c of dayCame.rows) if (c.worker_id === w.telegram_id) daily[c.d] = { came: true, byStage: {} };
      for (const q of dayQty.rows) {
        if (q.worker_id !== w.telegram_id) continue;
        // Hisobot yozgan bo'lsa, video tashlamagan bo'lsa ham ishlagan hisoblanadi
        const cell = (daily[q.d] ??= { came: true, byStage: {} });
        cell.byStage[q.stage] = q.qty;
      }
      return {
        id: w.telegram_id, name: w.name, came: dayBy.get(w.telegram_id)?.came ?? 0, late: dayBy.get(w.telegram_id)?.late ?? 0,
        byStage, total: sums.rows.filter((r) => r.worker_id === w.telegram_id).reduce((n, r) => n + r.qty, 0), daily, leftAt: w.left,
        joinedAt: w.joined,
      };
    })
      // Ishdan ketgan ishchi shu oyda ishlagan bo'lsa yoki shu oy oxirigacha ketmagan bo'lsa ko'rsatiladi;
      // shu oydan keyin qo'shilgan ishchi ko'rsatilmaydi
      .filter((r) => Object.keys(r.daily).length > 0
        || ((!r.leftAt || r.leftAt >= `${m}-01`) && r.joinedAt <= `${m}-${String(last).padStart(2, '0')}`));
    return { month: m, workStart, workEnd, stages, dates, rows };
  }

  // Tasdiqlash kutilayotgan hisobotlar (hamma kunlar, eskisi birinchi)
  @Get('reports/pending')
  @UseGuards(AdminGuard)
  async pending() {
    const r = await this.db.query<ReportRow & { worker: string; date: string }>(
      `SELECT ${REPORT_COLS}, ${WORKER_NAME} AS worker, to_char(r.work_date, 'YYYY-MM-DD') date
       FROM davomat_reports r JOIN davomat_workers w ON w.telegram_id = r.worker_id
       WHERE r.status = 'pending' ORDER BY r.at, r.id LIMIT 200`,
    );
    return r.rows;
  }

  // Tasdiqlash: admin rasm/videoni ko'rib, kerak bo'lsa sonni tuzatadi. Ishchiga botda shaxsiy javob boradi
  @Post('reports/:id/approve')
  @UseGuards(AdminGuard)
  @HttpCode(200)
  async approve(@Param('id', ParseIntPipe) id: number, @Body() dto: ReviewDto) {
    const r = await this.db.query<{ stage: string; qty: number; orig_qty: number | null; message_id: string | null; worker_id: string }>(
      `UPDATE davomat_reports SET status = 'approved', qty = COALESCE($2, qty), reviewed_at = now()
       WHERE id = $1 AND status = 'pending' RETURNING stage, qty, orig_qty, message_id::text, worker_id::text`,
      [id, dto.qty ?? null],
    );
    const row = r.rows[0];
    if (!row) throw new BadRequestException('Hisobot topilmadi yoki allaqachon ko\'rib chiqilgan');
    const fixed = row.orig_qty !== null && row.orig_qty !== row.qty ? ` (siz ${row.orig_qty} deb yozgansiz, admin tuzatdi)` : '';
    await this.tellWorker(row.worker_id, row.message_id, `✅ Tasdiqlandi: ${row.qty} dona${fixed}`);
    return { ok: true };
  }

  @Post('reports/:id/reject')
  @UseGuards(AdminGuard)
  @HttpCode(200)
  async reject(@Param('id', ParseIntPipe) id: number) {
    const r = await this.db.query<{ stage: string; qty: number; message_id: string | null; worker_id: string }>(
      `UPDATE davomat_reports SET status = 'rejected', reviewed_at = now()
       WHERE id = $1 AND status = 'pending' RETURNING stage, qty, message_id::text, worker_id::text`,
      [id],
    );
    const row = r.rows[0];
    if (!row) throw new BadRequestException('Hisobot topilmadi yoki allaqachon ko\'rib chiqilgan');
    await this.tellWorker(row.worker_id, row.message_id, `❌ Rad etildi: ${row.qty} dona. Hisobga qo'shilmadi, admin bilan gaplashing`);
    return { ok: true };
  }

  // Hisobot isboti (rasm yoki video). Video oldinga-orqaga surilishi uchun fayl Range bilan beriladi (sendFile)
  @Get('reports/:id/media')
  @UseGuards(AdminGuard)
  async media(@Param('id', ParseIntPipe) id: number, @Res() res: Response) {
    const r = await this.db.query<{ media_type: string | null; media_file_id: string | null }>(
      `SELECT media_type, media_file_id FROM davomat_reports WHERE id = $1`, [id],
    );
    const row = r.rows[0];
    if (!row?.media_file_id) throw new NotFoundException('Bu hisobotda rasm yoki video yo\'q');
    let path: string;
    try {
      path = await this.bot.mediaFile(row.media_file_id);
    } catch (e) {
      const msg = (e as Error).message;
      throw new BadRequestException(/too big/i.test(msg) ? "Video juda katta (20 MB dan ortiq): uni Telegramning o'zida ko'ring" : msg);
    }
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.sendFile(path, { headers: { 'Content-Type': row.media_type === 'video' ? 'video/mp4' : 'image/jpeg' } });
  }

  // Shaxsiy chat ID = ishchining Telegram ID si
  // Ishga kelgandagi dumaloq video
  @Get('checkins/:id/media')
  @UseGuards(AdminGuard)
  async checkinMedia(@Param('id', ParseIntPipe) id: number, @Res() res: Response) {
    const r = await this.db.query<{ media_file_id: string | null }>(`SELECT media_file_id FROM davomat_checkins WHERE id = $1`, [id]);
    const fileId = r.rows[0]?.media_file_id;
    if (!fileId) throw new NotFoundException('Bu kelishda video yo\'q');
    let path: string;
    try {
      path = await this.bot.mediaFile(fileId);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.sendFile(path, { headers: { 'Content-Type': 'video/mp4' } });
  }

  private async tellWorker(workerId: string, messageId: string | null, text: string) {
    await this.bot.notifyReview(Number(workerId), messageId ? Number(messageId) : null, text);
  }

  // Xato yozilgan yozuvni o'chirish
  @Delete('reports/:id')
  @UseGuards(AdminGuard)
  async removeReport(@Param('id', ParseIntPipe) id: number) {
    const r = await this.db.query(`DELETE FROM davomat_reports WHERE id = $1`, [id]);
    if (!r.rowCount) throw new BadRequestException('Yozuv topilmadi');
    return { ok: true };
  }

  @Get('settings')
  @UseGuards(AdminGuard)
  async settings() {
    return {
      stages: await this.db.stages(),
      workStart: await this.db.getSetting('work_start', DEFAULT_WORK_START),
      workEnd: await this.db.getSetting('work_end', DEFAULT_WORK_END),
      bot: {
        enabled: this.bot.enabled,
        lastUpdateAt: this.bot.lastUpdateAt,
        lastError: this.bot.lastError,
      },
    };
  }

  @Put('settings')
  @UseGuards(AdminGuard)
  async saveSettings(@Body() dto: SettingsDto) {
    if (dto.stages) {
      const list = [...new Set(dto.stages.map((s) => s.trim()).filter(Boolean))];
      await this.db.setSetting('stages', JSON.stringify(list));
    }
    if (dto.workStart || dto.workEnd) {
      const start = dto.workStart ?? (await this.db.getSetting('work_start', DEFAULT_WORK_START));
      const end = dto.workEnd ?? (await this.db.getSetting('work_end', DEFAULT_WORK_END));
      if (end <= start) throw new BadRequestException("Ish tugash vaqti boshlanish vaqtidan keyin bo'lsin");
      await this.db.setSetting('work_start', start);
      await this.db.setSetting('work_end', end);
    }
    return this.settings();
  }

  // Ishchilar ro'yxati: Telegramdagi nomi va kiritilgan ism-familiyasi
  @Get('workers')
  @UseGuards(AdminGuard)
  async workers() {
    const r = await this.db.query<{ id: string; tgName: string; username: string | null; firstName: string | null; stage: string | null }>(
      `SELECT telegram_id::text id, name "tgName", username, first_name "firstName", stage
       FROM davomat_workers w WHERE left_at IS NULL ORDER BY ${WORKER_NAME}`,
    );
    return r.rows;
  }

  // Admin qo'shgan, botda hali /start bosmagan ishchilar
  @Get('invites')
  @UseGuards(AdminGuard)
  async invites() {
    const r = await this.db.query<{ username: string; firstName: string | null; stage: string | null }>(
      `SELECT username, first_name "firstName", stage FROM davomat_invites ORDER BY created_at`,
    );
    return r.rows;
  }

  // Ishchi qo'shish: Telegram username, telefon raqami yoki Telegram ID, ism, ishi. Hammasi davomat_invites.username
  // ustunida saqlanadi: telefon "+998901234567" ko'rinishida ("+" yoki 11 tadan ko'p raqam — telefon; Telegram ID 10 xonagacha),
  // ID — faqat raqamlar (username raqam bilan boshlana olmaydi)
  @Post('invites')
  @UseGuards(AdminGuard)
  async addInvite(@Body() dto: InviteDto) {
    const raw = dto.username.replace(/^@/, '').toLowerCase();
    const isPhone = raw.startsWith('+') || /^\d{11,}$/.test(raw);
    const username = isPhone ? normPhone(raw) : raw;
    const label = isPhone ? username : /^\d+$/.test(username) ? `ID ${username}` : `@${username}`;
    const stage = dto.stage?.trim() ?? '';
    if (stage && !(await this.db.stages()).includes(stage)) throw new BadRequestException('Bunday bosqich yo\'q: avval Sozlamalarda qo\'shing');
    const exists = await this.db.query(
      `SELECT 1 FROM davomat_workers WHERE (lower(username) = $1 OR telegram_id::text = $1 OR phone = $1) AND left_at IS NULL`, [username],
    );
    if (exists.rowCount) throw new BadRequestException(`${label} allaqachon ishchilar ro'yxatida bor`);
    const r = await this.db.query(
      `INSERT INTO davomat_invites (username, first_name, stage) VALUES ($1, NULLIF($2, ''), NULLIF($3, ''))
       ON CONFLICT (username) DO NOTHING`,
      [username, dto.firstName.trim(), stage],
    );
    if (!r.rowCount) throw new BadRequestException(`${label} allaqachon qo'shilgan`);
    return this.invites();
  }

  @Delete('invites/:username')
  @UseGuards(AdminGuard)
  async removeInvite(@Param('username') username: string) {
    await this.db.query(`DELETE FROM davomat_invites WHERE username = $1`, [username.toLowerCase()]);
    return this.invites();
  }

  // Ism va vazifa (bosqichlardan biri yoki bo'sh). Familiya kerak emas (foydalanuvchi so'ragan): saqlanganda o'chiriladi
  @Put('workers/:id')
  @UseGuards(AdminGuard)
  async saveWorker(@Param('id') id: string, @Body() dto: WorkerNameDto) {
    if (!/^-?\d{1,20}$/.test(id)) throw new BadRequestException('Ishchi topilmadi');
    const stage = dto.stage?.trim() ?? '';
    if (stage && !(await this.db.stages()).includes(stage)) throw new BadRequestException('Bunday bosqich yo\'q: avval Sozlamalarda qo\'shing');
    const r = await this.db.query(
      `UPDATE davomat_workers SET first_name = NULLIF($2, ''), last_name = NULL, stage = NULLIF($3, '') WHERE telegram_id = $1`,
      [id, dto.firstName.trim(), stage],
    );
    if (!r.rowCount) throw new BadRequestException('Ishchi topilmadi');
    return this.workers();
  }

  // Ishchini o'chirish: bazadan o'chmaydi, faqat "ishdan ketgan" bo'ladi (foydalanuvchi so'ragan). Ishchilar ro'yxati va
  // kunlik hisobotdan yo'qoladi, lekin oylik va Excelda ishlagan kunlari qoladi, o'chirilgandan keyingi kunlar DAM bo'ladi.
  // Bot uni endi qabul qilmaydi; qaytib kelsa, admin yana username bilan qo'shadi
  @Delete('workers/:id')
  @UseGuards(AdminGuard)
  async removeWorker(@Param('id') id: string) {
    if (!/^-?\d{1,20}$/.test(id)) throw new BadRequestException('Ishchi topilmadi');
    const r = await this.db.query<{ username: string | null }>(
      `UPDATE davomat_workers SET left_at = now() WHERE telegram_id = $1 AND left_at IS NULL RETURNING username`, [id],
    );
    if (!r.rowCount) throw new BadRequestException('Ishchi topilmadi');
    const username = r.rows[0].username?.toLowerCase();
    if (username) await this.db.query(`DELETE FROM davomat_invites WHERE username = $1`, [username]);
    return this.workers();
  }
}
