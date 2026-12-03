// En-têtes de sécurité envoyés avec chaque page et chaque route API.
// Pas de CSP complète (Next.js injecte des scripts en ligne) : seulement les directives sans risque de casse.
const securityHeaders = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), browsing-topics=()" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // Les photos des médias s'affichent avec une simple balise <img> (components/SourcePhoto.tsx) :
  // le service d'optimisation d'images de Next.js n'est pas utilisé. On ne l'ouvre donc à aucun
  // site extérieur (avant : "**", ce qui en faisait un proxy d'images pour n'importe qui).
  images: { remotePatterns: [] },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};
export default nextConfig;
