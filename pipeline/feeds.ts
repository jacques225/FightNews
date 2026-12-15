import { get as httpGet } from "node:http";
import { get as httpsGet } from "node:https";
import Parser from "rss-parser";
import sources from "./sources.json";
import { readShop, type ShopInfo } from "./shops";

// Lecture des flux RSS, partagée par le robot (run.ts) et le vérificateur (check-sources.ts).

export type Source = {
  name: string;
  url: string;
  sport: string;       // rubrique du flux
  language: "fr" | "en"; // flux RSS : français uniquement ; vidéos YouTube : chaînes officielles en anglais admises
  mixed?: boolean;     // média multisport : filtrage des sujets sans rapport
  official?: boolean;  // site officiel (fédération, organisation) : badge "Officiel" sur le site
  youtube?: string;    // chaîne YouTube (identifiant UC…) : lue par l'API YouTube, pas par un flux RSS
  fullText?: boolean;  // le média a autorisé la reprise de ses articles en entier : texte complet du flux
  shop?: ShopInfo;     // boutique Shopify d'une marque (url = …/products.json) : nouveautés et promos pour le Lifestyle
};

// Pas de traduction automatique : les flux RSS doivent être en français. Une vidéo se comprend sans
// traduction, donc les chaînes YouTube officielles en anglais sont admises pour les sports sans chaîne
// française active (kick, muay thaï, grappling, lutte : choix de Jacques le 6 novembre 2026).
// Boutiques des marques : le robot écrit lui-même le texte en français, seul le nom du produit peut être en anglais.
export const SOURCES = (sources as Source[]).filter((s) => s.language === "fr" || ((s.youtube || s.shop) && s.language === "en"));

export const MAX_NEW_PER_RUN = 25; // plafond par passage du robot, pour limiter le volume de chaque import

/** Lit les flux 6 par 6 : un site lent ne bloque pas les autres. */
export async function eachSource<R>(fn: (s: Source) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < SOURCES.length; i += 6) out.push(...(await Promise.all(SOURCES.slice(i, i + 6).map(fn))));
  return out;
}

type SourceEl = string | { _?: string; $?: { url?: string } };
type MediaEl = { $?: { url?: string; medium?: string; type?: string; width?: string } };

/** Champs d'une info que rss-parser ne lit pas de lui-même. */
export type ItemExtras = {
  "content:encodedSnippet"?: string;
  sourceEl?: SourceEl;
  mediaContent?: MediaEl[];
  mediaThumbnail?: MediaEl[];
  mediaGroup?: { "media:content"?: MediaEl[]; "media:thumbnail"?: MediaEl[] }[];
  "content:encoded"?: string;
};

export const USER_AGENT = "Mozilla/5.0 (compatible; FightNewsBot/1.0; +https://github.com/jacques225/FightNews)";

const HEADERS = {
  "User-Agent": USER_AGENT,
  Accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.8",
};

// Un lecteur neuf à chaque flux : après une erreur, celui de rss-parser peut rester dans un état incohérent.
const parse = (xml: string) =>
  new Parser<Record<string, never>, ItemExtras>({
    customFields: {
      item: [
        ["source", "sourceEl"],
        ["media:content", "mediaContent", { keepArray: true }],
        ["media:thumbnail", "mediaThumbnail", { keepArray: true }],
        ["media:group", "mediaGroup", { keepArray: true }],
      ],
    },
  }).parseString(xml);

/** Site momentanément indisponible (pas de réponse à temps, erreur de son serveur) : souvent passager. */
export class UnavailableError extends Error {}

/**
 * Télécharge une adresse (flux ou robots.txt), en suivant jusqu'à 5 redirections.
 * Au bout de 20 s, la connexion est vraiment coupée : avec le téléchargement de rss-parser,
 * un site lent restait connecté et la tâche GitHub ne s'arrêtait plus.
 */
export function download(url: string, redirects = 0): Promise<{ status: number; body: Buffer; contentType?: string }> {
  return new Promise((resolve, reject) => {
    const get = url.startsWith("https:") ? httpsGet : httpGet;
    const req = get(url, { headers: HEADERS, agent: false }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location && redirects < 5) {
        res.resume();
        clearTimeout(deadline);
        return resolve(download(new URL(res.headers.location, url).toString(), redirects + 1));
      }
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        clearTimeout(deadline);
        resolve({ status, body: Buffer.concat(chunks), contentType: res.headers["content-type"] });
      });
      res.on("error", (e) => {
        clearTimeout(deadline);
        reject(e);
      });
    });
    const deadline = setTimeout(() => req.destroy(new UnavailableError("pas de réponse en 20 s")), 20_000);
    req.on("error", (e) => {
      clearTimeout(deadline);
      reject(e);
    });
  });
}

/** Lit une source : son flux RSS, ses dernières vidéos si c'est une chaîne YouTube, son catalogue si c'est une boutique. */
export function readSource(source: Source) {
  if (source.shop) return readShop(source);
  return source.youtube ? readYouTube(source.youtube) : readFeed(source.url);
}

/** La clé d'API YouTube manque : les chaînes sont ignorées, sans faire échouer le reste. */
export class MissingKeyError extends UnavailableError {}

type YouTubeItem = {
  snippet?: { title?: string; description?: string; publishedAt?: string; thumbnails?: Record<string, { url?: string; width?: number }> };
  contentDetails?: { videoId?: string; videoPublishedAt?: string };
  status?: { privacyStatus?: string };
};

/**
 * Dernières vidéos d'une chaîne YouTube, par l'API officielle (YouTube Data API v3, gratuite avec une clé).
 * Le robots.txt de YouTube interdit aux robots son flux RSS (/feeds/videos.xml) : l'API est la voie autorisée.
 * Une lecture coûte 1 unité sur les 10 000 offertes chaque jour par Google, soit environ 240 par jour ici.
 * Le résultat a la même forme qu'un flux lu par rss-parser, pour que le robot le traite comme les autres.
 */
export async function readYouTube(channelId: string) {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) throw new MissingKeyError("clé YOUTUBE_API_KEY absente : chaîne ignorée");
  // La liste « uploads » d'une chaîne a le même identifiant qu'elle, avec UU à la place de UC.
  const params = new URLSearchParams({ part: "snippet,contentDetails,status", maxResults: "15", playlistId: `UU${channelId.slice(2)}`, key });
  const res = await download(`https://www.googleapis.com/youtube/v3/playlistItems?${params}`);
  const data = JSON.parse(res.body.toString("utf8") || "{}") as { items?: YouTubeItem[]; error?: { message?: string } };
  if (res.status >= 500) throw new UnavailableError(`erreur ${res.status} de l'API YouTube`);
  if (res.status >= 300) throw new Error(`API YouTube ${res.status} : ${data.error?.message ?? "refus"}`);
  const items = youTubeItems(data.items ?? []);
  // Les « Shorts » (clips promo, anniversaires, extraits de 30 s) noient les vraies vidéos : on les écarte.
  const durations = await videoDurations(items.map((v) => new URL(v.link).searchParams.get("v")!), key);
  return { items: items.filter((v) => (durations.get(new URL(v.link).searchParams.get("v")!) ?? Infinity) > MIN_VIDEO_SECONDS) };
}

/** Une vidéo de 3 minutes ou moins est un Short ou un clip promo, pas une info. */
export const MIN_VIDEO_SECONDS = 180;

/** Durée en secondes de chaque vidéo (1 unité d'API pour 50 vidéos). En cas d'échec, aucune n'est écartée. */
async function videoDurations(ids: string[], key: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!ids.length) return out;
  const params = new URLSearchParams({ part: "contentDetails", id: ids.slice(0, 50).join(","), key });
  try {
    const res = await download(`https://www.googleapis.com/youtube/v3/videos?${params}`);
    if (res.status >= 300) return out;
    const data = JSON.parse(res.body.toString("utf8") || "{}") as { items?: { id?: string; contentDetails?: { duration?: string } }[] };
    for (const v of data.items ?? []) if (v.id) out.set(v.id, isoSeconds(v.contentDetails?.duration));
  } catch {
    // durée inconnue : on garde les vidéos
  }
  return out;
}

/** « PT1H2M30S » → 3750 secondes. Durée illisible ou nulle (direct) : Infinity (la vidéo est gardée). */
export function isoSeconds(iso: string | undefined): number {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso ?? "");
  if (!m || iso === "P0D") return Infinity;
  const [, d, h, min, sec] = m.map((x) => Number(x ?? 0));
  const total = d * 86400 + h * 3600 + min * 60 + sec;
  return total || Infinity; // durée nulle (PT0S) : direct en cours, gardé
}

/**
 * État actuel de vidéos déjà enregistrées (50 par appel, 1 unité chacun). Les règles de l'API YouTube
 * demandent de rafraîchir ou supprimer ses données au bout de 30 jours : le robot s'en sert pour remettre
 * à jour titre, texte et miniature, et retirer les vidéos supprimées ou devenues privées.
 * Renvoie, pour chaque identifiant encore public, ses nouvelles données ; un identifiant absent a disparu.
 */
export async function currentVideos(ids: string[]) {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) throw new MissingKeyError("clé YOUTUBE_API_KEY absente");
  const found = new Map<string, ReturnType<typeof youTubeItems>[number]>();
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50);
    const params = new URLSearchParams({ part: "snippet,status", id: batch.join(","), maxResults: "50", key });
    const res = await download(`https://www.googleapis.com/youtube/v3/videos?${params}`);
    const data = JSON.parse(res.body.toString("utf8") || "{}") as { items?: (YouTubeItem & { id?: string })[]; error?: { message?: string } };
    if (res.status >= 300) throw new Error(`API YouTube ${res.status} : ${data.error?.message ?? "refus"}`);
    // La réponse de videos.list n'a pas de contentDetails.videoId : on le reconstitue depuis id.
    const items = youTubeItems((data.items ?? []).map((v) => ({ ...v, contentDetails: { videoId: v.id } })));
    for (const item of items) found.set(new URL(item.link).searchParams.get("v")!, item);
  }
  return found;
}

/** Vidéos publiques de la réponse de l'API, au format d'un flux (titre, lien, date, résumé, miniature). */
export function youTubeItems(items: YouTubeItem[]) {
  return items
    .filter((v) => v.contentDetails?.videoId && v.snippet?.title && (v.status?.privacyStatus ?? "public") === "public")
    .map((v) => {
      const thumbs = v.snippet!.thumbnails ?? {};
      // maxres n'existe pas pour toutes les vidéos : la plus grande disponible.
      const thumb = ["maxres", "standard", "high", "medium", "default"].map((k) => thumbs[k]?.url).find(Boolean);
      return {
        title: v.snippet!.title!,
        link: `https://www.youtube.com/watch?v=${v.contentDetails!.videoId}`,
        isoDate: v.contentDetails!.videoPublishedAt ?? v.snippet!.publishedAt,
        pubDate: undefined as string | undefined,
        content: undefined as string | undefined,
        contentSnippet: videoText(v.snippet!.description ?? ""),
        "content:encoded": undefined as string | undefined,
        "content:encodedSnippet": undefined as string | undefined,
        sourceEl: undefined,
        mediaThumbnail: thumb ? [{ $: { url: thumb } }] : [],
      };
    });
}

/**
 * Description d'une vidéo sans ce qui n'est pas de l'info : liens, mots-clés (#UFC), appels à s'abonner,
 * réseaux sociaux de la chaîne, chapitres (« 02:15 Le combat »). Il reste en général les premières phrases.
 */
export function videoText(description: string) {
  return description
    .split(/\r?\n/)
    .map((l) => l.replace(/https?:\/\/\S+/g, "").trim())
    .filter((l) => l && !/^(#\S+\s*)+$/.test(l) && !/^\d{1,2}:\d{2}/.test(l))
    .filter((l) => !/abonne|subscribe|retrouve[sz]?[- ](nous|-nous)|suivez[- ]nous|instagram|facebook|tiktok|twitter|newsletter|code promo|partenaire|sponsor/i.test(l))
    .filter((l) => /[\p{L}]{3}/u.test(l))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Télécharge et lit un flux RSS ou Atom. */
export async function readFeed(url: string) {
  const res = await download(url);
  if (res.status >= 500) throw new UnavailableError(`erreur ${res.status} du serveur du site`);
  if (res.status >= 300) throw new Error(`Status code ${res.status}`);
  const xml = decode(res.body, res.contentType).replace(/^\uFEFF/, "");
  // Certains sites renvoient une page web (souvent une protection anti-robots) à la place du flux.
  if (/^\s*(<!doctype html|<html)/i.test(xml)) throw new Error("page web au lieu d'un flux RSS");
  try {
    return await parse(xml);
  } catch {
    // Flux mal formé : on le répare et on réessaie. Si ça ne suffit pas, le message montre l'endroit fautif.
    const repaired = repairXml(xml);
    try {
      return await parse(repaired);
    } catch (e) {
      throw xmlError(e as Error, repaired);
    }
  }
}

// Deux défauts courants font refuser tout le flux au lecteur XML :
// - un bloc <![CDATA[…]]> glissé dans un contenu déjà en CDATA : son ]]> coupe le contenu en deux (flux de l'IMMAF).
//   Le vrai bloc d'un élément se termine au ]]> suivi de la balise fermante de cet élément : les marques
//   CDATA trouvées avant sont retirées, le texte reste ;
// - du HTML brut hors CDATA (<br>, <img> sans fin de balise) : on ferme ces balises.
function repairXml(xml: string) {
  return xml
    .replace(/(<([\w:.-]+)[^>]*>\s*<!\[CDATA\[)([\s\S]*?)(\]\]>\s*<\/\2>)/g, (_, start: string, _tag: string, body: string, end: string) => {
      // "]]]]><![CDATA[>" est la bonne façon d'écrire "]]>" dans un bloc CDATA : on la garde.
      const text = body.replace(/\]\]\]\]><!\[CDATA\[>|<!\[CDATA\[|\]\]>/g, (m) => (m === "]]>" || m === "<![CDATA[" ? "" : "]]>"));
      return start + text.replace(/\]\]>/g, "]]]]><![CDATA[>") + end;
    })
    .split(/(<!\[CDATA\[[\s\S]*?\]\]>)/)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/<(br|hr|img|input|wbr|col|area|embed|meta)\b([^>]*?)\s*\/?>/gi, "<$1$2/>")
            // "&" seul dans une adresse (?a=1&b=2), comme dans le flux MMA de L'Équipe : on l'écrit "&amp;".
            .replace(/&(?!#\d+;|#x[\da-f]+;|[a-z][\w.-]*;)/gi, "&amp;"),
    )
    .join("");
}

// "Unexpected close tag\nLine: 57\nColumn: 80…" devient un message qui montre l'endroit fautif du flux.
function xmlError(e: Error, xml: string) {
  const line = /Line: (\d+)/.exec(e.message)?.[1];
  const column = Number(/Column: (\d+)/.exec(e.message)?.[1] ?? 0);
  if (!line) return e;
  const text = xml.split(/\r?\n/)[Number(line)] ?? "";
  const excerpt = text.slice(Math.max(0, column - 50), column + 10).trim();
  return new Error(`XML mal formé ligne ${Number(line) + 1} (${e.message.split("\n")[0]}) : « ${excerpt} »`);
}

// La plupart des flux sont en UTF-8, quelques-uns en ISO-8859-1 : on lit l'encodage annoncé.
export function decode(buf: Buffer, contentType: string | undefined) {
  const head = new TextDecoder("latin1").decode(buf.subarray(0, 200));
  const charset =
    /charset=["']?([\w-]+)/i.exec(contentType ?? "")?.[1] ?? /encoding=["']([\w-]+)["']/i.exec(head)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(buf);
  } catch {
    return new TextDecoder("utf-8").decode(buf);
  }
}

// Les flux d'agrégateurs indiquent le vrai média dans <source> et à la fin du titre ("Titre - L'Équipe").
// On cite ce média plutôt que l'agrégateur.
export function publisherOf(el: SourceEl | undefined, title: string, fallback: string) {
  const name = typeof el === "string" ? el : el?._;
  if (name?.trim()) return { publisher: name.trim(), title: title.replace(new RegExp(`\\s+-\\s+${escapeRe(name.trim())}$`), "") };
  return { publisher: fallback, title };
}
export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Résumé en texte d'une info. Certains flux (MMA Fighting, Bad Left Hook) ouvrent leur contenu sur une photo
 * et sa légende (« LAS VEGAS, NEVADA - SEPTEMBER 26: … ») : on retire la photo pour garder le début de l'article.
 */
export function snippetOf(content: string | undefined, contentSnippet: string | undefined, encoded?: string, encodedSnippet?: string): string {
  // WordPress peut fournir le texte uniquement dans content:encoded (ex. ActuMMA).
  if (!content?.trim()) content = encoded;
  if (!contentSnippet?.trim()) contentSnippet = encodedSnippet;
  if (!content || !/<figure\b/i.test(content)) return contentSnippet ?? "";
  const text = content.replace(/<(figure|script|style)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ");
  return decodeEntities(text).replace(/\s+/g, " ").trim();
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", laquo: "«", raquo: "»",
};

function decodeEntities(s: string) {
  return s.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] !== "#") return ENTITIES[e] ?? m;
    const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });
}

const IMAGE_EXT = /\.(jpe?g|png|webp|avif)(\?|#|$)/i;
// Images qui ne sont pas la photo de l'article : pixels de mesure d'audience, avatars, émojis.
const NOT_A_PHOTO = /feedburner\.com|stats\.wordpress\.com|doubleclick\.net|gravatar\.com|\/emoji\/|[/_-]pixel\b/i;

/**
 * Photo d'une info, telle que son média la fournit dans son flux : balise media (la plus grande taille
 * raisonnable), pièce jointe, sinon première vraie image du contenu. Le site l'affiche depuis le serveur
 * du média, avec son nom en crédit.
 */
export function imageOf(it: ItemExtras & { enclosure?: { url?: string; type?: string }; content?: string }): string | undefined {
  const groups = it.mediaGroup ?? [];
  const media = [...(it.mediaContent ?? []), ...groups.flatMap((g) => g["media:content"] ?? [])]
    .map((m) => m.$ ?? {})
    .filter((m) => m.url && (m.medium === "image" || m.type?.startsWith("image/") || (!m.medium && !m.type && IMAGE_EXT.test(m.url))));
  // Plusieurs tailles proposées : la plus grande jusqu'à 1600 px, nette en une sans être trop lourde.
  const sized = media.filter((m) => Number(m.width) > 0 && Number(m.width) <= 1600).sort((a, b) => Number(b.width) - Number(a.width));
  const thumbs = [...(it.mediaThumbnail ?? []), ...groups.flatMap((g) => g["media:thumbnail"] ?? [])].map((m) => m.$?.url);
  const { url: enclosure, type } = it.enclosure ?? {};
  const candidates = [
    sized[0]?.url,
    ...media.map((m) => m.url),
    ...thumbs,
    enclosure && (type?.startsWith("image/") || IMAGE_EXT.test(enclosure)) ? enclosure : undefined,
    firstImage(it["content:encoded"]),
    firstImage(it.content),
  ];
  for (const c of candidates) {
    const url = photoUrl(c);
    if (url) return url;
  }
}

/** Première image du contenu HTML qui ressemble à une photo (pas un pixel de mesure ni une icône). */
function firstImage(html: string | undefined): string | undefined {
  for (const [tag] of html?.matchAll(/<img\b[^>]*>/gi) ?? []) {
    // Les sites qui chargent leurs images au défilement mettent la vraie adresse dans data-src.
    const src = photoUrl(attr(tag, "data-lazy-src") ?? attr(tag, "data-src") ?? attr(tag, "src"));
    const width = Number(attr(tag, "width"));
    if (src && !(width > 0 && width < 200)) return src;
  }
}

const attr = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']+)["']`, "i").exec(tag)?.[1];

/** Adresse https de la photo, ou rien si elle n'est pas exploitable. */
export function photoUrl(raw: string | undefined): string | undefined {
  if (!raw) return;
  // Le site est en https : une image en http serait bloquée par le navigateur.
  const url = decodeEntities(raw.trim()).replace(/^\/\//, "https://").replace(/^http:\/\//i, "https://");
  if (/^https:\/\/[^\s"'<>]+$/.test(url) && url.length <= 1000 && !NOT_A_PHOTO.test(url)) return url;
}

/** Date ISO fiable : jamais dans le futur, maintenant si la date du flux est illisible. */
export function itemDate(raw: string | undefined): string {
  const d = new Date(raw ?? Date.now());
  if (Number.isNaN(d.getTime()) || d.getTime() > Date.now()) return new Date().toISOString();
  return d.toISOString();
}
