import type { NextConfig } from "next";

/**
 * Заголовки безопасности для всех ответов:
 * - страницы CRM нельзя встроить в чужой сайт (защита от кликджекинга);
 * - браузер не угадывает тип файла и не передает полный адрес страницы на сторонние сайты;
 * - камера и микрофон отключены, геолокация — только для своих страниц (выбор точки на карте);
 * - соединение только по HTTPS (Vercel всегда отдает HTTPS).
 */
const SECURITY_HEADERS = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self), payment=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: SECURITY_HEADERS }];
  },
  async redirects() {
    return [
      {
        source: '/payments',
        destination: '/payouts',
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
