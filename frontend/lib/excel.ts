import { dailyText, dayTitle, monthTitle, type Month } from './admin';

const fill = (argb: string) => ({ type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb } });

// Oylik davomat va ish hisobi Excel fayli. 1-varaq — kunlik jadval (qo'lda yuritilgan Excel'dagidek: ishchilar qatorda,
// sanalar ustunda, katakda ISHLAD / DAM / qilingan son); 2-varaq — jami: kelgan kun, kechikkan, jami qilingan
export async function exportMonthExcel(data: Month) {
  const mod = await import('exceljs');
  const { Workbook } = (mod as unknown as { default?: typeof mod }).default ?? mod;
  const wb = new Workbook();
  wb.created = new Date();

  const border = { style: 'thin' as const, color: { argb: 'FFBFBFBF' } };
  const box = { top: border, left: border, bottom: border, right: border };
  const grid = wb.addWorksheet('Davomat', { views: [{ state: 'frozen', xSplit: 2, ySplit: 2 }] });
  grid.addRow([`Davomat — ${monthTitle(data.month)}`]).font = { bold: true, size: 13 };
  const gh = grid.addRow(['№', 'Ishchi', ...data.dates.map(dayTitle)]);
  gh.font = { bold: true };
  gh.alignment = { horizontal: 'center' };
  gh.eachCell((c) => { c.fill = fill('FFE5E7EB'); c.border = box; });
  data.rows.forEach((r, i) => {
    const row = grid.addRow([i + 1, r.name, ...data.dates.map((d) => {
      const t = dailyText(r, d);
      return /^\d+$/.test(t) ? Number(t) : t;
    })]);
    row.alignment = { horizontal: 'center' };
    row.getCell(2).alignment = { horizontal: 'left' };
    row.getCell(2).font = { bold: true };
    row.getCell(2).fill = fill('FFBDD7EE');
    row.eachCell((c, col) => {
      c.border = box;
      if (col <= 2) return;
      if (c.value === 'DAM') { c.fill = fill('FFFDE2E2'); c.font = { color: { argb: 'FFB91C1C' } }; }
      else if (c.value === 'ISHLAD') c.font = { color: { argb: 'FF15803D' } };
    });
  });
  grid.columns.forEach((c, i) => { c.width = i === 0 ? 5 : i === 1 ? 24 : 11; });

  const ws = wb.addWorksheet('Jami', { views: [{ state: 'frozen', ySplit: 2 }] });
  const head = ['Ishchi', 'Kelgan kun', 'Kechikkan', 'Jami'];
  ws.addRow([`Jami — ${monthTitle(data.month)} (ish vaqti ${data.workStart}–${data.workEnd})`]).font = { bold: true, size: 13 };
  const h = ws.addRow(head);
  h.font = { bold: true };
  h.eachCell((c) => { c.fill = fill('FFE5E7EB'); });
  for (const r of data.rows) {
    ws.addRow([r.name, r.came, r.late, r.total]);
  }
  ws.addRow(['Jami', '', '', data.rows.reduce((n, r) => n + r.total, 0)]).font = { bold: true };
  ws.columns.forEach((c, i) => { c.width = i === 0 ? 26 : 13; });

  const buf = await wb.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `davomat ${data.month}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
