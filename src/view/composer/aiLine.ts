/* WHICH AI IS AT WORK, IN ONE LINE (1.8.0).
 *
 * Feedback, 3 Dec 2026: "if details are collapsed it should still show me what LLM
 * is active (logo of Claude, chatGPT, gemini etc) and what model and effort is
 * active." With the details off, the chips for the AI app, the model and the
 * effort are hidden; this is what stays in their place: the AI, the model,
 * and the effort where the model has one.
 *
 * THE LOGO (1.8.0-test.2; feedback: "the logo is missing"). The AI app's own icon,
 * the way the plugin already shows a connector's: fetched once from the
 * service's own address and kept in connector-logos.json (connectors/
 * logoCache.ts). Until it has arrived, and for an app with no known address,
 * the line names it in words; with the icon, the name is its accessible name. */

/** Where each AI app's own icon is: the service's own address. */
export const PROVIDER_DOMAINS: Readonly<Record<string, string>> = { claude: 'claude.ai', codex: 'chatgpt.com' };

export interface AiLineInput {
  /** The provider's id ("claude", "codex"). */
  provider: string;
  /** Its icon as a data URL, once it has been fetched; null until then. */
  logo?: string | null;
  /** Its name as the provider chip says it ("Claude Code", "Codex"). */
  providerName: string;
  /** The model's name as the model chip says it, or null when the provider's default answers. */
  model: string | null;
  /** The effort's label ("High"), or null when the model has no effort levels. */
  effort: string | null;
}

export interface AiLine {
  /** The app's icon (a data URL), or null: then the name is shown as words. */
  logo: string | null;
  /** The AI's short name: "Claude", "Codex". */
  name: string;
  /** The model, short: "Opus 5.5"; "Default" when the provider's default answers. */
  model: string;
  /** The effort, or null: then nothing is shown for it. */
  effort: string | null;
  /** The whole line for a screen reader and the tooltip. */
  spoken: string;
}

/** "Claude Code" is the app; the AI a member knows is "Claude". */
function shortName(providerName: string): string {
  return providerName.replace(/ Code$/, '').trim() || providerName;
}

/** The model without what the line already says or has no room for: the context note in brackets, and the provider's own name in front. */
function shortModel(model: string, name: string): string {
  const bare = model.replace(/\s*\([^)]*\)\s*$/, '').trim();
  const rest = bare.toLowerCase().startsWith(`${name.toLowerCase()} `) ? bare.slice(name.length + 1).trim() : bare;
  return rest || model;
}

export function aiLine(i: AiLineInput): AiLine {
  const name = shortName(i.providerName);
  const model = i.model ? shortModel(i.model, name) : 'Default';
  const effort = i.effort && i.effort.trim() ? i.effort.trim() : null;
  const spoken = [`${name}`, i.model ? `model ${model}` : 'its default model', ...(effort ? [`effort ${effort}`] : [])].join(', ');
  return { logo: i.logo || null, name, model, effort, spoken };
}
