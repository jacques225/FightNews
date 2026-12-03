/**
 * Résumés rédigés par Claude (API Anthropic) pour les infos du robot.
 *
 * Le robot n'enregistre qu'un titre et un court extrait. Quand la clé ANTHROPIC_API_KEY est présente
 * (secret GitHub), on lit la page de l'article chez son média (seulement si son robots.txt le permet)
 * et Claude en écrit une synthèse en français, avec ses propres mots, qui cite et lie le média.
 * Sans clé, ou si l'appel échoue, rien ne change : la page garde l'extrait.
 *
 * Mêmes règles que le skill .claude/skills/enrichir-articles (pas de plagiat, rien d'inventé, média en avant),
 * sans recherche web : une seule source, la page de l'article.
 */
import Anthropic from "@anthropic-ai/sdk";
import { readSourceText, type SourceText } from "./enrich-source";

// Le modèle le plus économique (environ 0,001 $ par résumé). Remplaçable par la variable ANTHROPIC_MODEL.
const MODEL = process.env.ANTHROPIC_MODEL?.trim() || "claude-haiku-5-5";

const client = process.env.ANTHROPIC_API_KEY?.trim() ? new Anthropic() : null;
// Clé refusée ou crédit épuisé : on arrête d'appeler Claude jusqu'au prochain passage.
let disabled = false;
export const aiUsable = () => client !== null && !disabled;

export type Brief = { title: string; snippet: string; link: string; publisher: string };

const SYSTEM = `Tu es rédacteur pour FightNews, un site français d'actualité des sports de combat (MMA, boxe, judo, grappling, muay-thaï, kickboxing, lutte).
On te donne une brève (titre, extrait) et le texte de l'article d'origine, lu sur le site de son média. Tu écris le corps de l'article FightNews.

Règles non négociables :
1. Pas de plagiat. Écris avec tes propres mots. Aucune phrase du média reprise telle quelle ou à peine retouchée. Seule exception : une ou deux citations courtes (deux lignes au plus) d'une personne interviewée, entre guillemets « », attribuées.
2. Mets le média en avant : nomme-le et lie-le dès le premier paragraphe, au format [Nom du média](adresse), avec l'adresse exacte fournie.
3. Rien d'inventé. Chaque fait, chiffre, date, palmarès ou citation vient du texte fourni. Dans le doute, enlève-le. N'ajoute aucune connaissance extérieure, aucun pronostic.

Forme :
- Français, ton de rédaction sportive, phrases nettes. Longueur selon la matière : 120 à 450 mots, jamais de remplissage.
- Un chapô de 2 ou 3 phrases (le fait, qui, quoi, quand, avec le lien vers le média), puis, si la matière le permet, une ou deux parties avec un intertitre court commençant par « ## ».
- Termine par une ligne exactement de la forme : Sources : [Nom du média](adresse).
- Pas de titre en tête, pas de gras, pas d'emoji, pas de listes à puces.
- Évite ce qui sonne « écrit par une IA » : « Dans le monde impitoyable de… », « Il est important de noter », « Restez connectés », questions rhétoriques, conclusions morales, superlatifs empilés.
- Paragraphes séparés par une ligne vide. Une citation peut être une ligne commençant par « > ».

Si le texte fourni est trop mince pour dire plus que l'extrait, ou ne parle pas de sports de combat, réponds seulement : RIEN`;

const MIN_SOURCE_CHARS = 500;
const MAX_SOURCE_CHARS = 12000;

/** Matière envoyée à Claude : paragraphes de la page, sinon l'extrait du flux s'il est déjà long. */
export function materialOf(brief: Brief, page: SourceText | null): string | null {
  const lines = page?.paragraphs?.length ? page.paragraphs : [];
  let text = lines.join("\n\n");
  if (text.length < MIN_SOURCE_CHARS && brief.snippet.length > text.length) text = brief.snippet;
  if (text.length < MIN_SOURCE_CHARS) return null;
  return text.slice(0, MAX_SOURCE_CHARS);
}

/** Vérifie la forme du texte rendu : lien vers la source, ligne « Sources », pas trop court. */
export function acceptable(body: string, link: string): boolean {
  if (body.trim() === "RIEN") return false;
  const words = body.split(/\s+/).filter(Boolean).length;
  return words >= 80 && body.includes(`](${link})`) && /^Sources\s*:/m.test(body);
}

/** Corps de l'article rédigé par Claude, ou null (pas de clé, page illisible, matière trop mince, échec). */
export async function writeBody(brief: Brief): Promise<string | null> {
  if (!client || disabled) return null;
  let page: SourceText | null = null;
  try {
    const read = await readSourceText(brief.link);
    if (!read.error) page = read;
  } catch {
    // page illisible : on se contente de l'extrait s'il suffit
  }
  const material = materialOf(brief, page);
  if (!material) return null;
  try {
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 4000,
      output_config: { effort: "low" },
      system: SYSTEM,
      messages: [{
        role: "user",
        content: `Média : ${brief.publisher}\nAdresse de l'article : ${brief.link}\nTitre : ${brief.title}\nExtrait du flux : ${brief.snippet}\n\nTexte de l'article d'origine :\n${material}`,
      }],
    });
    if (response.stop_reason !== "end_turn") return null;
    const body = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim();
    return acceptable(body, brief.link) ? body : null;
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) console.warn("  Clé Claude refusée (ANTHROPIC_API_KEY) : résumés désactivés pour ce passage.");
    else if (e instanceof Anthropic.APIError) console.warn(`  Claude indisponible (${e.status}) : ${e.message}`);
    else console.warn(`  résumé non rédigé : ${(e as Error).message}`);
    if (e instanceof Anthropic.AuthenticationError || (e instanceof Anthropic.APIError && /credit|billing/i.test(e.message))) disabled = true;
    return null;
  }
}
