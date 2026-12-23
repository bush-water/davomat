// Davomat API: so'rovlar /api/... orqali backendga uzatiladi (next.config.mjs).
// Cookie brauzer o'zi qo'shadi, X-Requested-With — CSRF himoya (backenddagi AdminGuard tekshiradi)
export class LoggedOut extends Error {}

export async function adminApi<T>(path: string, options: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      ...options,
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...options.headers },
    });
  } catch {
    throw new Error("Internetga ulanib bo'lmadi");
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/login') throw new LoggedOut('Qayta kiring');
  if (!res.ok) {
    const msg = Array.isArray(data.message) ? data.message.join(', ') : data.message;
    throw new Error(msg || 'Xatolik yuz berdi');
  }
  return data as T;
}

export interface DayRow {
  id: string; name: string; username: string | null;
  came: string | null; late: boolean; byStage: Record<string, number>; total: number;
  cameYesterday: boolean; // kechagi kun ish tugagandan keyin video yuborgan — shu kunga yozilgan
  checkinVideo: number | null; // ishga kelgandagi dumaloq video (davomat yozuvi ID si)
}
export const checkinVideoUrl = (id: number) => `/api/checkins/${id}/media`;
// Hisobot holati: kutilmoqda (admin hali ko'rmagan) / tasdiqlandi (hisobga qo'shiladi) / rad etildi
export type ReportStatus = 'pending' | 'approved' | 'rejected';
export interface DayReport {
  id: number; worker: string; time: string; stage: string; size: string | null; qty: number; origQty: number | null; raw: string;
  status: ReportStatus; mediaType: 'photo' | 'video' | null;
}
export interface PendingReport extends DayReport { date: string }
// Hisobot isboti (rasm yoki video) shu manzildan ochiladi
export const mediaUrl = (id: number) => `/api/reports/${id}/media`;
export interface Day { date: string; workStart: string; workEnd: string; stages: string[]; rows: DayRow[]; reports: DayReport[] }

export interface DailyCell { came: boolean; byStage: Record<string, number> }
export interface MonthRow {
  id: string; name: string; came: number; late: number; byStage: Record<string, number>; total: number;
  daily: Record<string, DailyCell>;
  leftAt: string | null; // ishdan ketgan sana (YYYY-MM-DD)
  joinedAt: string; // botda /start bosgan sana (YYYY-MM-DD)
}
export interface Month { month: string; workStart: string; workEnd: string; stages: string[]; dates: string[]; rows: MonthRow[] }

// Kunlik jadval katagi (qo'lda yuritilgan Excel'dagidek): qilingan son ("150"; bir kunda bir necha marta yozsa jami),
// son yo'q lekin kelgan — ISHLAD, kelmagan — DAM (o'chirilgandan keyin ham); botda /start bosishdan oldingi kunlar bo'sh
export function dailyText(row: MonthRow, date: string): string {
  const cell = row.daily[date];
  if (!cell) return date < row.joinedAt ? '' : 'DAM';
  const sum = Object.values(cell.byStage).reduce((n, q) => n + q, 0);
  return sum > 0 ? String(sum) : 'ISHLAD';
}
export const shortDay = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

export interface Settings {
  stages: string[];
  workStart: string;
  workEnd: string;
  bot: { enabled: boolean; lastUpdateAt: string | null; lastError: string | null };
}

// Ishchi: Telegramdagi nomi va admin saytda kiritgan ism-familiyasi
// Admin qo'shgan, botda hali /start bosmagan ishchi
export interface Invite { username: string; firstName: string | null; stage: string | null }
export interface Worker { id: string; tgName: string; username: string | null; firstName: string | null; stage: string | null }

// Bugungi sana / oy Toshkent vaqti bo'yicha (YYYY-MM-DD, YYYY-MM)
export const todayTashkent = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' });
export const MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
export const monthTitle = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
export const dayTitle = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
