/* AFTER A CONNECTOR IS CONNECTED, THE BOT CARRIES ON (1.8.0-test.13, ICOR-2). Feedback (4 Dec 2026): Forge offered the
 * "Connect Linear" box, the person pasted the key and clicked Connect, the box said "Connected", and nothing went back to the
 * bot, so the conversation stopped there until he wrote again.
 *
 * The box answers the bot's add_connector call while that call still waits. When the call is over (the turn ended or
 * the call ran out of time while the person looked for the key), the plugin tells the bot in the same chat with a
 * marked message: the connector's name, its new tools or why it failed, where its key lives (by name, never the key),
 * and to check it and carry on. The chat draws that message as one quiet line, never as the person's words. */

export interface ConnectorPickup {
  /** The connector as the person sees it ("Linear · Forge"). */
  name: string;
  state: 'connected' | 'failed' | 'later';
  /** Its tools' names in this session (without the mcp__<server>__ part). */
  tools: string[];
  /** The name its tools go under in this session (mcp__<server>__…). */
  server: string;
  /** Why it did not connect. */
  reason?: string;
  /** Where its key lives, in a sentence (by name, never the key). */
  where: string;
  /** Who may use it, in words ("Forge can use it", "Every bot can use it"). */
  who: string;
}

const attr = (v: string): string => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unattr = (v: string): string => v.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Its tools in a line: the first 25 by name, then how many more. */
export function toolList(server: string, tools: readonly string[]): string {
  if (!tools.length) return 'it lists no tools yet';
  const shown = tools.slice(0, 25).map((t) => `mcp__${server}__${t}`);
  return `${shown.join(', ')}${tools.length > shown.length ? ` and ${tools.length - shown.length} more` : ''} (${tools.length} in all)`;
}

/** What the bot reads: what happened and what to do next. */
export function pickupBody(p: ConnectorPickup): string {
  if (p.state === 'connected') {
    return `The person just connected ${p.name} in the box you asked for. ${p.who}. Its tools now: ${toolList(p.server, p.tools)}. ${p.where} Check the connection with one of its tools right away (who you are there, which workspace or teams), say in one line what you found, and carry on with the task you asked for it in.`;
  }
  if (p.state === 'later') {
    return `The person saved ${p.name} in the box you asked for. Its tools come with this chat's next session (this app loads connectors when a chat starts). ${p.where} Carry on with what you can do without it, and say so in one line.`;
  }
  return `The person tried to connect ${p.name} in the box you asked for, but it did not connect: ${p.reason ?? 'no reason was given'}. ${p.where} Tell them in one line what to check (the key, its access, the address), and carry on without it where you can.`;
}

/** The message the chat sends the bot: marked, so it is drawn as a quiet line and kept apart from the person's words. */
export function pickupText(p: ConnectorPickup): string {
  return `<icor-connector name="${attr(p.name)}" state="${p.state}">\n${pickupBody(p)}\n</icor-connector>`;
}

/** What a marked message reads back as: a connector's three states, or an API key now in the bot's environment. */
export type PickupState = ConnectorPickup['state'] | 'key';

/** A marked connector or key message read back (live or from the stored session), or null for anything else. */
export function parsePickup(text: string): { name: string; state: PickupState } | null {
  const m = /^\s*<icor-connector name="([^"]*)" state="(connected|failed|later)">[\s\S]*<\/icor-connector>\s*$/.exec(text);
  if (m) return { name: unattr(m[1]!), state: m[2] as ConnectorPickup['state'] };
  const k = /^\s*<icor-key name="([^"]*)" env="[A-Z0-9_]*">[\s\S]*<\/icor-key>\s*$/.exec(text);
  return k ? { name: unattr(k[1]!), state: 'key' } : null;
}

/* AN API KEY JUST SAVED, told to the bot (1.8.0-test.34, ICOR-81). A key reaches a chat's process only when it starts,
   so the chat starts its session again (the conversation kept) once the turn is over, and this message, the first of
   the new process, tells the bot the variable is set and to carry on. Drawn as one quiet line, like a connector's. */

/** The message the chat sends the bot once its key is in the environment: marked, never the person's words. */
export function keyPickupText(name: string, env: string): string {
  const e = env.replace(/[^A-Z0-9_]/g, '');
  return `<icor-key name="${attr(name)}" env="${e}">\nThe person saved the ${name} key in the box you asked for. It is set in your environment now as $${e} (you never see its value). Use it only by its variable, never print it, and carry on with the task you asked for it in.\n</icor-key>`;
}

/** The quiet line the chat shows for it. */
export function pickupLine(p: { name: string; state: PickupState }, botName: string | null): string {
  if (p.state === 'key') return `The ${p.name} key is set for ${botName ?? 'the bot'}, who carries on.`;
  const told = botName ? `${botName} was told and carries on` : 'The bot was told and carries on';
  if (p.state === 'connected') return `${p.name} is connected. ${told}.`;
  if (p.state === 'later') return `${p.name} is saved for the next chat. ${told}.`;
  return `${p.name} did not connect. ${botName ?? 'The bot'} was told why.`;
}

/** The add_connector call's own answer, while it still waits: the same facts as the message. */
export function pickupAnswer(p: ConnectorPickup): string {
  if (p.state === 'connected') return `${p.name} is connected and its tools can be used now: ${toolList(p.server, p.tools)}. ${p.who}. ${p.where} Check it with one of its tools and carry on with the task.`;
  if (p.state === 'later') return `${p.name} is saved; its tools come with the next chat (this app loads connectors when a chat starts). ${p.who}. ${p.where}`;
  return `${p.name} was saved, but it did not connect: ${p.reason ?? 'no reason was given'}. ${p.where}`;
}
