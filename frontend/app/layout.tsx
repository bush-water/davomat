import type { Metadata, Viewport } from 'next';
import './globals.css';

// Ma'lumot har safar serverdan olinadi
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Bush Water Resistant — davomat',
  description: 'Ishchilar davomati va ish hisobi (Telegram guruhdan)',
  icons: { icon: '/logo.jpg' },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

// Kunduzgi / tungi rejim (kirim va chiqim saytidagi kabi): tanlov saqlanadi, birinchi kirishda qurilma sozlamasi.
// Sahifa chizilishidan oldin qo'yiladi, aks holda bir lahza oq "miltillash" bo'ladi
const themeScript = `(function(){try{var t=localStorage.getItem('theme');if(t!=='light'&&t!=='dark'){t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}document.documentElement.dataset.theme=t}catch(e){}})()`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="uz" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        {/* Fonda suzuvchi "Bush" yozuvlari — boshqa saytlardagi kabi */}
        <div className="bg-words" aria-hidden="true">
          {[1, 2, 3, 4, 5].map((n) => <span key={n} className={`bg-word w${n}`}>Bush</span>)}
        </div>
        {children}
      </body>
    </html>
  );
}
