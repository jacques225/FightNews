/**
 * Tri des vidéos YouTube importées par le robot : on garde pour la page Replay celles qui montrent des combats
 * (combat complet, résumé, direct, temps forts), et on laisse de côté interviews, analyses et bandes-annonces.
 * Les vidéos restent toutes dans les actus : ce tri ne sert qu'à la page /replay.
 */

export type ReplayKind = "Combat complet" | "Direct" | "Résumé" | "Temps forts" | "Combat";

const NOT_A_FIGHT =
  /analyse|pronostic|preview|countdown|war room|timeline|interview|podcast|fighter club|le sunday|le vestiaire|la carte|breaking down|everything we know|flograppling show|studio chat|avant (son|leur|le|la)\b|\bstory\b|#/i;

const KINDS: [RegExp, ReplayKind][] = [
  [/full (fights?|match(es)?|replay)|combat complet|en intégralité|fight contest/i, "Combat complet"],
  [/live in hd|en direct|combats? gratuits?|mma gratuit/i, "Direct"],
  [/résumé|revivez/i, "Résumé"],
  [/highlights?|best of|nonstop action|ko'?d|submissions from|matches from/i, "Temps forts"],
  [/\b(vs\.?|versus)\s/i, "Combat"],
];

/** Type de replay d'une vidéo d'après son titre, ou null si ce n'est pas un combat. */
export function replayKind(title: string): ReplayKind | null {
  const t = title.trim();
  if (/^["«“]/.test(t) || /\?\s*$/.test(t) || NOT_A_FIGHT.test(t)) return null;
  if ((t.match(/\bvs\b/gi) ?? []).length > 1) return null; // « X VS. Y | BAD VS. BAD » : bande-annonce
  return KINDS.find(([re]) => re.test(t))?.[1] ?? null;
}

export const isYouTubeUrl = (url: string) => /^https:\/\/(www\.)?youtube\.com\/watch\?/.test(url);
