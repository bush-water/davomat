'use client';

import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import RobotCheck, { type RobotProof } from '@/components/RobotCheck';
import ThemeToggle from '@/components/ThemeToggle';
import {
  adminApi, checkinVideoUrl, dailyText, Day, dayTitle, LoggedOut, shortDay, Month, monthTitle, Settings, todayTashkent,
  type Invite, type Worker,
} from '@/lib/admin';

type Tab = 'day' | 'month' | 'workers' | 'settings';

// Sanani bir kun oldinga / orqaga surish (YYYY-MM-DD)
const shiftDay = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00`);
  x.setDate(x.getDate() + n);
  return x.toLocaleDateString('sv-SE');
};
const shiftMonth = (ym: string, n: number) => {
  const [y, m] = ym.split('-').map(Number);
  const x = new Date(y, m - 1 + n, 1);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`;
};

// Davomat sayti: Ishchilar Telegram botga ishga kelganda dumaloq video yuboradi (davomat).
// Bu sahifada kunlik va oylik hisobot, sozlamalar. Kirish — davomatning o'z login/paroli (ombor bilan bog'liq emas)
export default function DavomatPage() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [loginName, setLoginName] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [robotProof, setRobotProof] = useState<RobotProof | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const [loginBusy, setLoginBusy] = useState(false);

  const [tab, setTab] = useState<Tab>('day');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const flashTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const onError = useCallback((err: unknown) => {
    if (err instanceof LoggedOut) return setAuthed(false);
    setSuccess('');
    setError((err as Error).message);
  }, []);
  const onMessage = useCallback((msg: string) => {
    setError('');
    setSuccess(msg);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setSuccess(''), 3000);
  }, []);
  useEffect(() => () => clearTimeout(flashTimer.current), []);

  useEffect(() => {
    adminApi('/me').then(() => setAuthed(true)).catch(() => setAuthed(false));
  }, []);

  async function login(e: FormEvent) {
    e.preventDefault();
    if (!robotProof) return setError('Robot emasligingiz tekshirilmoqda, biroz kuting');
    setLoginBusy(true);
    setError('');
    try {
      await adminApi('/login', {
        method: 'POST',
        body: JSON.stringify({ login: loginName.trim(), password, ...robotProof }),
      }).finally(() => {
        // Topshiriq bir martalik: keyingi urinish uchun qaytadan tekshiriladi
        setRobotProof(null);
        setCaptchaKey((k) => k + 1);
      });
      setPassword('');
      setAuthed(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoginBusy(false);
    }
  }

  async function logout() {
    if (!confirm('Chiqishni xohlaysizmi?')) return;
    await adminApi('/logout', { method: 'POST' }).catch(() => {});
    setAuthed(false);
  }

  if (authed === null) return null;

  if (!authed) {
    return (
      <main className="login-wrap">
        <ThemeToggle className="login-theme" />
        <form className="login-card" onSubmit={login}>
          <img src="/logo.jpg" alt="" />
          <h1>Davomat</h1>
          <label className="field">
            Login
            <input autoComplete="username" autoFocus value={loginName} onChange={(e) => setLoginName(e.target.value)} required />
          </label>
          <label className="field">
            Parol
            <span className="pass-wrap">
              <input
                type={showPass ? 'text' : 'password'} autoComplete="current-password" value={password}
                onChange={(e) => setPassword(e.target.value)} required
              />
              <button
                type="button" className="pass-eye" onClick={() => setShowPass((v) => !v)}
                aria-label={showPass ? 'Parolni yashirish' : "Parolni ko'rsatish"} title={showPass ? 'Yashirish' : "Ko'rsatish"}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" />
                  {showPass && <line x1="3" y1="3" x2="21" y2="21" />}
                </svg>
              </button>
            </span>
          </label>
          <RobotCheck key={captchaKey} onProof={setRobotProof} />
          {error && <div className="notice bad">{error}</div>}
          <button type="submit" className="primary" disabled={loginBusy || !robotProof}>{loginBusy ? 'Tekshirilmoqda...' : 'Kirish'}</button>
        </form>
      </main>
    );
  }

  return (
    <>
      <header className="top">
        <div className="top-inner">
          <div className="brand">
            <img src="/logo.jpg" alt="" />
            <div>
              <div className="brand-name">Davomat</div>
              <div className="brand-sub">Ishchilar davomati va ish hisobi</div>
            </div>
          </div>
          <div className="top-actions">
            <ThemeToggle />
            <button type="button" className="ghost" onClick={logout}>Chiqish</button>
          </div>
        </div>
      </header>

      <main className="wrap">
        <nav className="tabs" aria-label="Bo'limlar">
          <button type="button" className={tab === 'day' ? 'on' : ''} onClick={() => setTab('day')}>Kunlik</button>
          <button type="button" className={tab === 'month' ? 'on' : ''} onClick={() => setTab('month')}>Oylik</button>
          <button type="button" className={tab === 'workers' ? 'on' : ''} onClick={() => setTab('workers')}>Ishchilar</button>
          <button type="button" className={tab === 'settings' ? 'on' : ''} onClick={() => setTab('settings')}>Sozlamalar</button>
        </nav>

        {error && <div className="notice bad">{error}</div>}
        {success && <div className="notice ok">{success}</div>}

        {tab === 'day' && <DayView onError={onError} />}
        {tab === 'month' && <MonthView onError={onError} />}
        {tab === 'workers' && <WorkersView onError={onError} onMessage={onMessage} />}
        {tab === 'settings' && <SettingsView onError={onError} onMessage={onMessage} />}
      </main>
    </>
  );
}

// Kunlik: kim keldi (birinchi video vaqti), kim kechikdi, kim kelmadi; nechta qilgani (botga yozgan soni)
function DayView({ onError }: { onError: (e: unknown) => void }) {
  const [date, setDate] = useState(todayTashkent);
  const [data, setData] = useState<Day | null>(null);

  const load = useCallback(() => {
    adminApi<Day>(`/day?date=${date}`).then(setData).catch(onError);
  }, [date, onError]);
  useEffect(() => {
    load();
    // Bugungi kun ochiq bo'lsa, har daqiqada yangilanadi (botdan yangi yozuvlar keladi)
    if (date !== todayTashkent()) return;
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [date, load]);

  const came = data?.rows.filter((r) => r.came).length ?? 0;
  const late = data?.rows.filter((r) => r.late).length ?? 0;
  const total = data?.rows.reduce((n, r) => n + r.total, 0) ?? 0;

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{dayTitle(date)}{date === todayTashkent() && <span className="muted small"> — bugun</span>}</h2>
        <div className="picker">
          <button type="button" className="ghost arrow" aria-label="Oldingi kun" onClick={() => setDate(shiftDay(date, -1))}>‹</button>
          <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
          <button type="button" className="ghost arrow" aria-label="Keyingi kun" onClick={() => setDate(shiftDay(date, 1))}>›</button>
        </div>
      </div>
      {!data ? <p className="muted">Yuklanmoqda...</p> : (
        <>
          <div className="kpis">
            <div className="kpi"><div className="kpi-label">Ishga keldi</div><div className="kpi-value">{came} / {data.rows.length}</div></div>
            <div className="kpi"><div className="kpi-label">Kechikdi (ish {data.workStart}–{data.workEnd})</div><div className="kpi-value">{late}</div></div>
            <div className="kpi"><div className="kpi-label">Jami qilingan</div><div className="kpi-value">{total} <small className="muted">dona</small></div></div>
          </div>
          {data.rows.length === 0 ? (
            <p className="hint">Hali ishchi yo&apos;q. Ishchilar bo&apos;limida ishchi qo&apos;shing, u botda /start bossin.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Ishchi</th>
                    <th>Keldi</th>
                    <th className="num">Jami</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={r.id}>
                      <td><b>{r.name}</b>{r.username && <div className="muted small">@{r.username}</div>}</td>
                      <td>
                        {!r.came ? <span className="badge no">Kelmadi</span>
                          : r.late ? <span className="badge late">{r.came} — kechikdi</span>
                            : <span className="badge ok" title={r.cameYesterday ? 'Kecha ish tugagandan keyin yuborgan' : undefined}>
                              {r.cameYesterday ? `kecha ${r.came}` : r.came}
                            </span>}
                        {r.checkinVideo && (
                          <a className="video-link" href={checkinVideoUrl(r.checkinVideo)} target="_blank" rel="noreferrer" title="Dumaloq videoni ko'rish">🎥</a>
                        )}
                      </td>
                      <td className="num"><b>{r.total || '—'}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

// Oylik: har bir ishchi necha kun kelgan, necha kun kechikkan, jami nechta qilgan; Excel
function MonthView({ onError }: { onError: (e: unknown) => void }) {
  const [month, setMonth] = useState(() => todayTashkent().slice(0, 7));
  const [data, setData] = useState<Month | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    setData(null);
    adminApi<Month>(`/month?month=${month}`).then(setData).catch(onError);
  }, [month, onError]);

  async function downloadExcel() {
    if (!data) return;
    setExporting(true);
    try {
      const { exportMonthExcel } = await import('@/lib/excel');
      await exportMonthExcel(data);
    } catch (err) {
      onError(err);
    } finally {
      setExporting(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{monthTitle(month)}</h2>
        <div className="picker">
          <button type="button" className="ghost arrow" aria-label="Oldingi oy" onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
          <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          <button type="button" className="ghost arrow" aria-label="Keyingi oy" onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
          <button type="button" className="ghost" onClick={downloadExcel} disabled={exporting || !data?.rows.length}>
            {exporting ? '...' : "⬇ Excel"}
          </button>
        </div>
      </div>
      {!data ? <p className="muted">Yuklanmoqda...</p> : data.rows.length === 0 ? (
        <p className="hint">Bu oyda hali yozuv yo&apos;q.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Ishchi</th>
                <th className="num">Kelgan kun</th>
                <th className="num">Kechikkan</th>
                <th className="num">Jami</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id}>
                  <td><b>{r.name}</b></td>
                  <td className="num">{r.came}</td>
                  <td className="num">{r.late ? <span className="badge late">{r.late}</span> : 0}</td>
                  <td className="num"><b>{r.total}</b></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Jami</td><td></td><td></td>
                <td className="num">{data.rows.reduce((n, r) => n + r.total, 0)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {data && data.rows.length > 0 && data.dates.length > 0 && (
        <>
          <h3 className="grid-title">Kunlik jadval</h3>
          <div className="table-wrap">
            <table className="daily">
              <thead>
                <tr>
                  <th>Ishchi</th>
                  {data.dates.map((d) => <th key={d}>{shortDay(d)}</th>)}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.id}>
                    <td><b>{r.name}</b></td>
                    {data.dates.map((d) => {
                      const t = dailyText(r, d);
                      return <td key={d} className={t === 'DAM' ? 'off' : t === 'ISHLAD' ? 'work' : ''}>{t}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

// Sozlamalar: ish boshlanish va tugash vaqti, bot holati va qo'llanma
function SettingsView({ onError, onMessage }: { onError: (e: unknown) => void; onMessage: (m: string) => void }) {
  const [s, setS] = useState<Settings | null>(null);
  const [workStart, setWorkStart] = useState('08:00');
  const [workEnd, setWorkEnd] = useState('18:00');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    adminApi<Settings>('/settings').then((r) => {
      setS(r);
      setWorkStart(r.workStart);
      setWorkEnd(r.workEnd);
    }).catch(onError);
  }, [onError]);

  async function save(body: { workStart?: string; workEnd?: string }, msg: string) {
    setBusy(true);
    try {
      const r = await adminApi<Settings>('/settings', { method: 'PUT', body: JSON.stringify(body) });
      setS(r);
      onMessage(msg);
      return true;
    } catch (err) {
      onError(err);
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (!s) return <p className="muted">Yuklanmoqda...</p>;

  return (
    <>
      <section className="panel">
        <h2>Ish vaqti</h2>
        <form className="stage-add" onSubmit={(e) => { e.preventDefault(); void save({ workStart, workEnd }, 'Ish vaqti saqlandi'); }}>
          <label className="field" style={{ margin: 0, flex: 1 }}>
            Boshlanadi (keyin kelsa &quot;kechikdi&quot;)
            <input type="time" value={workStart} onChange={(e) => setWorkStart(e.target.value)} />
          </label>
          <label className="field" style={{ margin: 0, flex: 1 }}>
            Tugaydi
            <input type="time" value={workEnd} onChange={(e) => setWorkEnd(e.target.value)} />
          </label>
          <button type="submit" className="primary" disabled={busy || (workStart === s.workStart && workEnd === s.workEnd)}>Saqlash</button>
        </form>
      </section>

      <section className="panel">
        <h2>Telegram bot</h2>
        <p className="hint">
          {!s.bot.enabled ? <>❌ Bot sozlanmagan (backend .env da TELEGRAM_BOT_TOKEN yo&apos;q)</>
            : s.bot.lastError ? <>⚠️ Bot ulanishida xato: {s.bot.lastError}</>
              : <>✅ Bot ishlayapti{s.bot.lastUpdateAt ? '' : <> — hali hech kim botga yozmadi</>}</>}
        </p>
      </section>

      <section className="panel">
        <h2>Qanday ishlatiladi</h2>
        <div className="hint">
          <p>1. <b>Ishchilar</b> bo&apos;limida ishchini Telegram username&apos;i va ismi bilan qo&apos;shing.</p>
          <p>2. Ishchi botni ochib <b>/start</b> bosadi (guruh kerak emas, har kim botga o&apos;zi yozadi). Ro&apos;yxatda yo&apos;q odamni bot qabul qilmaydi.</p>
          <p>3. Ishchi ishga kelganda botga <b>dumaloq video</b> yuboradi — shu vaqt davomat bo&apos;lib yoziladi. Videoni <b>Kunlik</b> bo&apos;limida kelgan vaqti yonidagi 🎥 belgisini bosib ko&apos;rasiz.</p>
          <p>4. Ish tugash vaqtidan keyin yuborilgan video ertangi kunning davomatiga yoziladi (kechikish hisoblanmaydi).</p>
        </div>
      </section>
    </>
  );
}

// Ishchilar: admin Telegram username (username'i yo'q bo'lsa — bot aytgan ID raqami) va ismini kiritib qo'shadi;
// ishchi botda /start bosgach ro'yxatga o'tadi. Ro'yxatda yo'q odamni bot qabul qilmaydi.
// Hisobotlarda, Excelda va bot javoblarida shu ism chiqadi (familiya kerak emas)
function WorkersView({ onError, onMessage }: { onError: (e: unknown) => void; onMessage: (m: string) => void }) {
  const [list, setList] = useState<Worker[] | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [form, setForm] = useState({ username: '', firstName: '' });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    adminApi<Worker[]>('/workers').then(setList).catch(onError);
    adminApi<Invite[]>('/invites').then(setInvites).catch(onError);
  }, [onError]);

  async function add(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      setInvites(await adminApi<Invite[]>('/invites', { method: 'POST', body: JSON.stringify({ ...form, username: form.username.trim() }) }));
      onMessage(`Qo'shildi: ${form.firstName.trim()}. Endi u botda /start bossin`);
      setForm({ username: '', firstName: '' });
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  async function removeInvite(i: Invite) {
    if (!confirm(`${inviteLabel(i.username)} ro'yxatdan olib tashlansinmi?`)) return;
    try {
      setInvites(await adminApi<Invite[]>(`/invites/${encodeURIComponent(i.username)}`, { method: 'DELETE' }));
    } catch (err) {
      onError(err);
    }
  }

  if (!list) return <p className="muted">Yuklanmoqda...</p>;
  return (
    <>
      <section className="panel add-card">
        <div className="add-head">
          <div>
            <h2>Yangi ishchi qo&apos;shish</h2>
            <p className="muted small">Ishga yangi odam kirsa — shu yerda qo&apos;shing. Keyin u botni ochib <b>/start</b> bosadi.
              Telegram username&apos;i yo&apos;q bo&apos;lsa — Telegram ochilgan telefon raqamini yozing (+998 bilan). U botda /start bosib,
              «📱 Telefon raqamni yuborish» tugmasini bosadi.</p>
          </div>
          <div className="stat-pills">
            <span className="stat-pill ok"><b>{list.length}</b> ishlayapti</span>
            {invites.length > 0 && <span className="stat-pill wait"><b>{invites.length}</b> kutilmoqda</span>}
          </div>
        </div>
        <form className="add-form" onSubmit={add}>
          <label className="field">
            Telegram username yoki telefon
            <span className="at-wrap">
              {!/^[+\d]/.test(form.username) && <span className="at">@</span>}
              <input value={form.username.replace(/^@/, '')} maxLength={32} placeholder="ali_valiyev yoki +998901234567" required autoCapitalize="off" spellCheck={false}
                onChange={(e) => setForm({ ...form, username: e.target.value.replace(/^@/, '') })} />
            </span>
          </label>
          <label className="field">
            Ism
            <input value={form.firstName} maxLength={40} placeholder="Ali" required onChange={(e) => setForm({ ...form, firstName: e.target.value })} />
          </label>
          <button type="submit" className="primary add-btn" disabled={busy}>{busy ? '...' : "+ Qo'shish"}</button>
        </form>
      </section>

      {invites.length > 0 && (
        <section className="panel">
          <h2>/start kutilmoqda</h2>
          <p className="muted small" style={{ marginBottom: 10 }}>Bu odamlar hali botni ochib /start bosmagan. Bosishi bilan pastdagi ro&apos;yxatga o&apos;tadi.</p>
          <div className="worker-list">
            {invites.map((i) => {
              const full = i.firstName ?? '';
              return (
                <div key={i.username} className="invite-card">
                  <Avatar name={full} />
                  <div className="worker-tg">
                    <b>{full}</b>
                    <span className="muted small">{inviteLabel(i.username)}</span>
                  </div>
                  <span className="badge late">⏳ kutilmoqda</span>
                  <button type="button" className="ghost danger sm" onClick={() => removeInvite(i)}>O&apos;chirish</button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="panel">
        <h2>Ishchilar</h2>
        <p className="muted small" style={{ marginBottom: 10 }}>
          Ishdan ketsa — <b>O&apos;chirish</b>: ro&apos;yxat va kunlik hisobotdan o&apos;chadi, oylik va Excelda ishlagan kunlari qoladi, bot uni qabul qilmaydi.
        </p>
        {list.length === 0 ? (
          <div className="empty">
            <div className="empty-icon">👷</div>
            <p>Hali ishchi yo&apos;q. Yuqorida qo&apos;shing va u botda /start bossin.</p>
          </div>
        ) : (
          <div className="worker-list">
            {list.map((w) => (
              <WorkerRow key={w.id} w={w} onSaved={(rows, msg) => { setList(rows); onMessage(msg); }} onError={onError} />
            ))}
          </div>
        )}
      </section>
    </>
  );
}

// Kutilayotgan ishchi: username, telefon raqami ("+998...") yoki Telegram ID
const inviteLabel = (u: string) => (u.startsWith('+') ? `📱 ${u}` : /^\d+$/.test(u) ? `ID ${u}` : `@${u}`);

// Ism bosh harflari rangli doirachada; rang ismdan hisoblanadi (har safar bir xil)
const AVATAR_COLORS = ['#3B82F6', '#8B5CF6', '#EC4899', '#F59E0B', '#10B981', '#06B6D4', '#EF4444', '#6366F1'];
function Avatar({ name }: { name: string }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '?';
  const color = AVATAR_COLORS[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % AVATAR_COLORS.length];
  return <span className="avatar" style={{ background: color }} aria-hidden="true">{initials}</span>;
}

// Ishchi qatori: ismini o'zgartirib bo'lmaydi (foydalanuvchi so'ragan), faqat o'chirish
function WorkerRow({ w, onSaved, onError }: { w: Worker; onSaved: (rows: Worker[], msg: string) => void; onError: (e: unknown) => void }) {
  const [busy, setBusy] = useState(false);

  const shown = w.firstName || w.tgName;

  async function remove() {
    if (!confirm(`"${shown}" o'chirilsinmi?\n\nU ishchilar ro'yxati va kunlik hisobotdan o'chadi. Oylik va Excelda ishlagan kunlari qoladi, bugundan keyingi kunlar DAM bo'ladi.\nBot endi uni qabul qilmaydi. Qaytib ishga kirsa, yana username bilan qo'shasiz.`)) return;
    setBusy(true);
    try {
      const rows = await adminApi<Worker[]>(`/workers/${w.id}`, { method: 'DELETE' });
      onSaved(rows, `O'chirildi: ${shown}`);
    } catch (err) {
      onError(err);
      setBusy(false);
    }
  }

  return (
    <div className="worker-row">
      <div className="worker-who">
        <Avatar name={shown} />
        <div className="worker-tg">
          <b>{shown}</b>
          <span className="muted small">{w.username ? `@${w.username}` : w.tgName}</span>
        </div>
      </div>
      <span className="worker-actions">
        <button type="button" className="ghost danger" disabled={busy} onClick={remove}>O&apos;chirish</button>
      </span>
    </div>
  );
}
