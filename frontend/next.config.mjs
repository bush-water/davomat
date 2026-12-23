/** @type {import('next').NextConfig} */
const nextConfig = {
  // Lokal tarmoqdan (telefon, boshqa kompyuter) dev serverga kirishga ruxsat
  allowedDevOrigins: ['192.168.*.*', '10.*.*.*'],
  poweredByHeader: false,
  // Brauzer faqat shu saytga murojaat qiladi: /api/... davomat backendiga uzatiladi
  async rewrites() {
    const backend = process.env.BACKEND_URL || 'http://127.0.0.1:4200';
    return [{ source: '/api/:path*', destination: `${backend}/:path*` }];
  },
  async headers() {
    const dev = process.env.NODE_ENV === 'development';
    const csp = [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      `connect-src 'self'${dev ? ' ws: wss:' : ''}`,
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join('; ');
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: csp },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
