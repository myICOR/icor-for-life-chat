/* Voice calls: the ElevenLabs agent, the relay prompt, the WebSocket
 * messages, the audio conversions and what is spoken of a bot's answer. Every
 * example name is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  voiceAgentConfig, askBotToolConfig, relayPrompt, initiationMessage, parseIncoming, toolResult, pong, audioChunk,
  floatToPcm16Base64, pcm16Base64ToFloat, resample, sampleRateOf, spokenPart, spokenRequest, renderCall,
  clampSpeed, botVoiceFrom, ASK_BOT_TOOL, VOICE_TTS_MODEL, SPEED_MIN, SPEED_MAX, botFrom, VOICE_LANGUAGES,
} from './build/pure.mjs';

test('the agent: one client tool, Flash v2 for English, overrides allowed for prompt, first message, language, voice and speed', () => {
  const cfg = voiceAgentConfig('tool_1', 'voice_1');
  assert.deepEqual(cfg.conversation_config.agent.prompt.tool_ids, ['tool_1']);
  assert.equal(cfg.conversation_config.tts.model_id, VOICE_TTS_MODEL);
  assert.equal(cfg.conversation_config.tts.voice_id, 'voice_1');
  assert.equal(cfg.platform_settings.auth.enable_auth, true);
  assert.deepEqual(cfg.platform_settings.overrides.conversation_config_override, {
    agent: { first_message: true, language: true, prompt: { prompt: true } },
    tts: { voice_id: true, speed: true },
  });
  const tool = askBotToolConfig().tool_config;
  assert.equal(tool.type, 'client');
  assert.equal(tool.name, ASK_BOT_TOOL);
  assert.equal(tool.expects_response, true);
  assert.deepEqual(tool.parameters.required, ['request']);
});

test('ElevenLabs accepts the agent: English on Flash v2, every other language a preset (run on v2.5), language detection on', () => {
  // The rule ElevenLabs enforces: "English Agents must use turbo or flash v2", and a v2.5 model for any other language.
  const cfg = voiceAgentConfig('tool_1', 'voice_1');
  const cc = cfg.conversation_config;
  assert.equal(cc.agent.language, 'en');
  assert.match(cc.tts.model_id, /^eleven_(flash|turbo)_v2$/);
  assert.equal(VOICE_TTS_MODEL, 'eleven_flash_v2');
  const others = VOICE_LANGUAGES.map((l) => l.id).filter((id) => id !== 'auto' && id !== 'en');
  assert.deepEqual(Object.keys(cc.language_presets).sort(), [...others].sort(), 'every language a bot may pick is a preset, so a call may set it');
  assert.ok(!('en' in cc.language_presets) && !('auto' in cc.language_presets));
  assert.equal(cc.agent.prompt.built_in_tools.language_detection.params.system_tool_type, 'language_detection');
  // A bot's own language at call time is always one the agent has.
  for (const id of others) {
    const m = initiationMessage({ botName: 'Quill', botLine: '', voice: { id: 'v1', name: 'Orion', speed: 1, language: id }, firstMessage: 'Hi.' });
    assert.ok(id in cc.language_presets, id);
    assert.equal(m.conversation_config_override.agent.language, id);
  }
});

test('the first message carries only what ElevenLabs accepts: no source_info (it closed the call with 1008)', () => {
  for (const language of ['auto', 'en', 'de']) {
    const m = initiationMessage({ botName: 'Quill', botLine: '', voice: { id: 'v1', name: 'Orion', speed: 1, language }, firstMessage: 'Hi.' });
    assert.deepEqual(Object.keys(m).sort(), ['conversation_config_override', 'type']);
  }
});

test('the relay prompt: speak as the bot, pass everything on word for word, short, never refuse first', () => {
  const p = relayPrompt('Quill', 'Writes drafts');
  assert.match(p, /You are the voice of Quill, one of the person's bots in their notes app: Writes drafts\./);
  assert.match(p, /call ask_bot with their words, word for word/);
  assert.match(p, /Never say you cannot do something/);
  assert.match(p, /one to three short sentences/);
  assert.match(p, /Never ask "are you still there" twice/);
});

test('a call starts with this bot\'s prompt, voice and speed; a fixed language is set, auto leaves it to the person', () => {
  const m = initiationMessage({ botName: 'Quill', botLine: '', voice: { id: 'v1', name: 'Orion', speed: 1.5, language: 'de' }, firstMessage: "Hi, it's Quill." });
  assert.equal(m.type, 'conversation_initiation_client_data');
  assert.equal(m.conversation_config_override.tts.voice_id, 'v1');
  assert.equal(m.conversation_config_override.tts.speed, SPEED_MAX);
  assert.equal(m.conversation_config_override.agent.language, 'de');
  assert.equal(m.conversation_config_override.agent.first_message, "Hi, it's Quill.");
  assert.match(m.conversation_config_override.agent.prompt.prompt, /voice of Quill/);
  const auto = initiationMessage({ botName: 'Quill', botLine: '', voice: { id: 'v1', name: 'Orion', speed: 1, language: 'auto' }, firstMessage: 'Hi.' });
  assert.ok(!('language' in auto.conversation_config_override.agent));
});

test('the socket\'s messages are read into what the call acts on', () => {
  assert.deepEqual(parseIncoming({ type: 'conversation_initiation_metadata', conversation_initiation_metadata_event: { conversation_id: 'c1', agent_output_audio_format: 'pcm_16000', user_input_audio_format: 'pcm_16000' } }),
    { kind: 'metadata', conversationId: 'c1', outputFormat: 'pcm_16000', inputFormat: 'pcm_16000' });
  assert.deepEqual(parseIncoming({ type: 'audio', audio_event: { audio_base_64: 'AAA=', event_id: 3 } }), { kind: 'audio', base64: 'AAA=', eventId: 3 });
  assert.deepEqual(parseIncoming({ type: 'user_transcript', user_transcription_event: { user_transcript: 'hello' } }), { kind: 'user', text: 'hello' });
  assert.deepEqual(parseIncoming({ type: 'agent_response', agent_response_event: { agent_response: 'Hi', event_id: 4 } }), { kind: 'agent', text: 'Hi', eventId: 4 });
  assert.deepEqual(parseIncoming({ type: 'interruption', interruption_event: { event_id: 5 } }), { kind: 'interruption', eventId: 5 });
  assert.deepEqual(parseIncoming({ type: 'client_tool_call', client_tool_call: { tool_name: 'ask_bot', tool_call_id: 't1', parameters: { request: 'plan my day' } } }),
    { kind: 'tool', name: 'ask_bot', callId: 't1', parameters: { request: 'plan my day' } });
  assert.deepEqual(parseIncoming({ type: 'ping', ping_event: { event_id: 7 } }), { kind: 'ping', eventId: 7 });
  assert.equal(parseIncoming({ type: 'vad_score' }).kind, 'other');
  assert.deepEqual(toolResult('t1', 'Done.'), { type: 'client_tool_result', tool_call_id: 't1', result: 'Done.', is_error: false });
  assert.deepEqual(pong(7), { type: 'pong', event_id: 7 });
  assert.deepEqual(audioChunk('AAA='), { user_audio_chunk: 'AAA=' });
  assert.equal(sampleRateOf('pcm_24000'), 24000);
  assert.equal(sampleRateOf('ulaw_8000'), 16000);
});

test('audio goes out as 16-bit PCM and comes back as the same samples', () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1, 0.25]);
  const back = pcm16Base64ToFloat(floatToPcm16Base64(samples));
  assert.equal(back.length, samples.length);
  for (let i = 0; i < samples.length; i++) assert.ok(Math.abs(back[i] - samples[i]) < 0.001, `sample ${i}`);
  assert.equal(resample(new Float32Array(48000), 48000, 16000).length, 16000);
  assert.equal(resample(samples, 16000, 16000), samples);
});

test('the voice says the part above ---, and a long answer is cut where a sentence ends', () => {
  assert.equal(spokenPart('Your day has three meetings.\n---\n- 9:00 Standup\n- 11:00 Review'), 'Your day has three meetings.');
  assert.equal(spokenPart('**Done.** See [the note](x.md).'), 'Done. See the note.');
  const long = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} is here.`).join(' ');
  const spoken = spokenPart(long);
  assert.ok(spoken.length < 700);
  assert.match(spoken, /\. The rest is in the chat\.$|… The rest is in the chat\.$/);
  assert.equal(spokenRequest('  plan my day '), '🎙 plan my day');
});

test('a bot\'s voice from BOT.md: speed held to 0.7–1.2, an unknown language is auto, no id is no voice', () => {
  assert.deepEqual(botVoiceFrom({ id: 'v1', name: 'Orion', speed: 2, language: 'xx' }), { id: 'v1', name: 'Orion', speed: SPEED_MAX, language: 'auto' });
  assert.equal(botVoiceFrom({ name: 'Orion' }), null);
  assert.equal(botVoiceFrom('v1'), null);
  assert.equal(clampSpeed(0.1), SPEED_MIN);
  assert.equal(clampSpeed('1.07'), 1.07);
  const bot = botFrom('Quill', '09 AI/Bots/Quill', { name: 'Quill', voice: { id: 'v1', name: 'Orion', speed: 1.1, language: 'en' } }, '');
  assert.deepEqual(bot.voice, { id: 'v1', name: 'Orion', speed: 1.1, language: 'en' });
});

test('a finished call is written as a quote under its time, for the conversation note', () => {
  const t0 = new Date(2026, 2, 5, 14, 32).getTime();
  const t1 = new Date(2026, 2, 5, 14, 41).getTime();
  const text = renderCall('Quill', [{ who: 'you', text: 'Plan my day', at: t0 }, { who: 'voice', text: 'Three meetings today.', at: t0 }], t0, t1);
  assert.equal(text, '**Voice call** · 14:32–14:41 · 9 min\n\n> [!quote]- Transcript\n> **You:** Plan my day\n>\n> **Quill:** Three meetings today.\n');
  // With the recap: it sits above the folded transcript.
  const withRecap = renderCall('Quill', [{ who: 'you', text: 'Plan my day', at: t0 }], t0, t1, 'Here is what we covered on the call:\n- **Plan:** three meetings.');
  assert.match(withRecap, /^\*\*Voice call\*\* · 14:32–14:41 · 9 min\n\nHere is what we covered on the call:\n- \*\*Plan:\*\* three meetings\.\n\n> \[!quote\]- Transcript\n/);
});

test('a call rides along with the next message and comes back out of it on replay', async () => {
  const { callContext, splitCallContext, callRecapPrompt, cleanRecap } = await import('./build/pure.mjs');
  const call = { startedAt: 1000, endedAt: 61000, recap: '- **Plan:** three meetings.', lines: [{ who: 'you', text: 'Plan my day', at: 1000 }] };
  const sent = `${callContext(call)}\n\nAnd book the dentist.`;
  const back = splitCallContext(sent);
  assert.equal(back.rest, 'And book the dentist.');
  assert.equal(back.calls.length, 1);
  assert.equal(back.calls[0].startedAt, 1000);
  assert.equal(back.calls[0].endedAt, 61000);
  assert.equal(back.calls[0].recap, '- **Plan:** three meetings.');
  // A prompt with no call is left as it is.
  assert.deepEqual(splitCallContext('Just a question'), { calls: [], rest: 'Just a question' });
  // The recap prompt holds both sides and what the chat did, and asks for nothing invented.
  const { system, prompt } = callRecapPrompt('Quill', call.lines, 1000, 61000, [{ role: 'assistant', text: 'Added three meetings.' }]);
  assert.match(system, /Never invent/);
  assert.match(prompt, /Person: Plan my day/);
  assert.match(prompt, /Quill in the chat: Added three meetings\./);
  assert.equal(cleanRecap('  '), null);
  assert.equal(cleanRecap('```\nHere is what we covered.\n```'), 'Here is what we covered.');
});

test('the live transcript reads the interim words of both sides', async () => {
  const { parseIncoming, voiceAgentConfig } = await import('./build/pure.mjs');
  assert.deepEqual(parseIncoming({ type: 'tentative_user_transcript', tentative_user_transcription_event: { user_transcript: 'Plan my', event_id: 3 } }), { kind: 'userDraft', text: 'Plan my' });
  assert.deepEqual(parseIncoming({ type: 'internal_tentative_agent_response', tentative_agent_response_internal_event: { tentative_agent_response: 'You have three' } }), { kind: 'agentDraft', text: 'You have three' });
  const events = voiceAgentConfig('t', 'v').conversation_config.conversation.client_events;
  assert.ok(events.includes('tentative_user_transcript') && events.includes('internal_tentative_agent_response'));
});

test('the voice never hears "Done." for a turn that did nothing (it said "It\'s open" for a request that failed)', async () => {
  const { voiceReply } = await import('./build/pure.mjs');
  assert.equal(voiceReply('It is open.'), 'It is open.');
  assert.match(voiceReply('', 'spawn ENOEXEC'), /^That did not work, nothing was done: spawn ENOEXEC/);
  assert.match(voiceReply(''), /finished without an answer, so nothing may have happened/);
  assert.doesNotMatch(voiceReply(''), /^Done\.?$/);
});

test('the default voice is one made for conversation, never a trailer voice first in the list', async () => {
  const { pickDefaultVoice } = await import('./build/pure.mjs');
  const voices = [
    { id: 'a', name: 'Orson - Movie Trailers, Advertisements', traits: 'american, entertainment_tv, male' },
    { id: 'b', name: 'Mara - Warm Narrator', traits: 'narrative_story, female' },
    { id: 'c', name: 'Rilo - Natural', traits: 'conversational, american, female' },
  ];
  assert.equal(pickDefaultVoice(voices).id, 'c');
  assert.equal(pickDefaultVoice(voices.slice(0, 2)).id, 'b');
  assert.equal(pickDefaultVoice([]), null);
});

test('what the voice reads has no link brackets and no list dashes', () => {
  const said = spokenPart("You're looking at Brake sensor bill. It's from [[Example Garage]] for a repair.\n- The PDF is at the top.\n- It links to [[Bank Notes|the bank]].");
  assert.equal(said, "You're looking at Brake sensor bill. It's from Example Garage for a repair. The PDF is at the top. It links to the bank.");
});
