import "server-only";
import Anthropic from "@anthropic-ai/sdk";

/* Appel à Claude, commun à l'analyse horaire de l'atelier et au rapport
 * hebdomadaire d'amélioration.
 *
 * La clé n'est lue que dans la variable d'environnement ANTHROPIC_API_KEY
 * (Railway → service PilotPro → Variables), jamais dans le code ni la base.
 * Modèle : Claude Opus 5.5, avec le repli côté serveur recommandé par
 * Anthropic si une réponse est refusée par ses filtres. La sortie est un JSON
 * contraint par un schéma. */

export const MODELE_IA = "claude-opus-5-5";

export const cleApiPresente = () => !!process.env.ANTHROPIC_API_KEY;

export type UsageIA = { entree: number; sortie: number; cacheLu: number; cacheEcrit: number };

export type ResultatClaude<T> =
  | { ok: true; donnees: T; usage: UsageIA }
  | { ok: false; raison: "cle_absente" | "refus" | "erreur"; detail?: string };

let client: Anthropic | null = null;

/** Un bloc de contenu : `cache` = partie stable, gardée en cache une heure. */
export type BlocTexte = { texte: string; cache?: boolean };

export async function appelerClaudeJson<T>(opts: {
  consignes: string;
  blocs: BlocTexte[];
  schema: Record<string, unknown>;
  effort: "low" | "medium" | "high";
  maxTokens?: number;
}): Promise<ResultatClaude<T>> {
  if (!cleApiPresente()) return { ok: false, raison: "cle_absente" };
  client ??= new Anthropic(); // lit ANTHROPIC_API_KEY

  let reponse;
  try {
    reponse = await client.beta.messages.create({
      model: MODELE_IA,
      max_tokens: opts.maxTokens ?? 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: opts.effort, format: { type: "json_schema", schema: opts.schema } },
      system: [{ type: "text", text: opts.consignes }],
      messages: [
        {
          role: "user",
          content: opts.blocs.map((b) =>
            b.cache
              ? { type: "text" as const, text: b.texte, cache_control: { type: "ephemeral" as const, ttl: "1h" as const } }
              : { type: "text" as const, text: b.texte },
          ),
        },
      ],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, raison: "erreur", detail: "clé API refusée" };
    if (e instanceof Anthropic.PermissionDeniedError) return { ok: false, raison: "erreur", detail: "accès refusé par l'API" };
    if (e instanceof Anthropic.RateLimitError) return { ok: false, raison: "erreur", detail: "limite d'appels atteinte" };
    if (e instanceof Anthropic.APIError) return { ok: false, raison: "erreur", detail: `API ${e.status ?? ""}`.trim() };
    return { ok: false, raison: "erreur", detail: "connexion impossible" };
  }

  if (reponse.stop_reason === "refusal") return { ok: false, raison: "refus" };
  if (reponse.stop_reason === "max_tokens") return { ok: false, raison: "erreur", detail: "réponse trop longue, coupée" };
  const texte = reponse.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  let donnees: T;
  try {
    donnees = JSON.parse(texte) as T;
  } catch {
    return { ok: false, raison: "erreur", detail: "réponse illisible" };
  }
  return {
    ok: true,
    donnees,
    usage: {
      entree: reponse.usage.input_tokens,
      sortie: reponse.usage.output_tokens,
      cacheLu: reponse.usage.cache_read_input_tokens ?? 0,
      cacheEcrit: reponse.usage.cache_creation_input_tokens ?? 0,
    },
  };
}
