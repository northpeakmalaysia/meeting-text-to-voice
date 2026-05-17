/**
 * Built-in plugin — text-to-voice (TTS).
 *
 * Renders text into audio. Three trigger modes, all configurable per
 * meeting in `hub-config.yaml`:
 *
 *   1. `invoke`  — agent explicitly calls the new `swarm_admin.meeting.speak`
 *                  tool with text + meetingId; produces an audio artefact.
 *                  This is the primary path. Default ON when the plugin is
 *                  enabled. Symmetrical to `voice-to-text` (STT).
 *
 *   2. `auto-narrate-turns` — every turn is auto-rendered to audio and
 *                  attached as a derived artefact. OFF by default;
 *                  expensive and produces a lot of files.
 *                  Trigger: `onTurnAppended`.
 *
 *   3. `summary-on-adjourn` — when a meeting adjourns, the summary
 *                  (if present) is rendered to a single audio file.
 *                  OFF by default.
 *                  Trigger: `onMeetingAdjourned`.
 *
 * Provider abstraction (mirrors voice-to-text):
 *   - 'openai-tts'    — OpenAI TTS API (default; requires apiKey).
 *                       Voices: alloy, echo, fable, onyx, nova, shimmer.
 *   - 'elevenlabs'    — ElevenLabs (very natural; requires apiKey + voiceId).
 *   - 'google-tts'    — Google Cloud TTS.
 *   - 'azure-tts'     — Azure Cognitive Services Speech.
 *   - 'local-piper'   — local Piper TTS binary (no network).
 *
 * v1 ships the `openai-tts` adapter; the others are stubs that throw
 * 'not-implemented' so operators see they're configured but unbuilt.
 *
 * Off by default — TTS API calls cost money + need a key.
 */
const providers = {
    'openai-tts': openAiTtsProvider(),
    'elevenlabs': stubProvider('elevenlabs'),
    'google-tts': stubProvider('google-tts'),
    'azure-tts': stubProvider('azure-tts'),
    'local-piper': stubProvider('local-piper'),
};
let pluginConfig = {};
let pluginCtx = null;
export const textToVoice = {
    manifest: {
        id: 'text-to-voice',
        version: '1.0.0',
        description: 'Render meeting text to audio. Agent-invokable; optionally auto-narrates turns or summaries.',
        author: 'SwarmAI Meeting Hub built-in',
        handles: ['invoke', 'turn-appended', 'meeting-adjourned'],
        trusted: true,
        permissions: ['network'],
        configSchema: {
            type: 'object',
            properties: {
                provider: { type: 'string', default: 'openai-tts' },
                apiKey: { type: 'string' },
                voice: { type: 'string', default: 'alloy' },
                format: { type: 'string', enum: ['mp3', 'opus', 'wav'], default: 'mp3' },
                model: { type: 'string' },
                autoNarrateTurns: { type: 'boolean', default: false },
                summaryOnAdjourn: { type: 'boolean', default: false },
                minBodyChars: { type: 'number', default: 20 },
                maxBodyChars: { type: 'number', default: 4000 },
            },
            required: ['apiKey'],
        },
    },
    init(ctx) {
        pluginConfig = ctx.config;
        pluginCtx = ctx;
        if (!pluginConfig.apiKey && pluginConfig.provider !== 'local-piper') {
            ctx.logger.warn('text-to-voice loaded without apiKey; synthesis will fail until configured', {
                provider: pluginConfig.provider ?? 'openai-tts',
            });
        }
    },
    /**
     * Path 1 — agent calls the `swarm_admin.meeting.speak` tool.
     * `input.payload` shape: { text: string, voice?: string, label?: string }.
     * Returns a new artefact (the audio file) attached to the meeting.
     */
    async invoke(input) {
        const payload = (input.payload ?? {});
        if (typeof payload.text !== 'string' || payload.text.trim().length === 0) {
            return { warnings: ['text-to-voice/invoke: payload.text required'] };
        }
        const audio = await synthesizeOrWarn(payload.text, { ...pluginConfig, ...(payload.voice ? { voice: payload.voice } : {}) }, input.logger);
        if (!audio)
            return { warnings: ['text-to-voice synthesis returned no audio'] };
        const label = payload.label ?? `speech-${Date.now()}.${extFromMime(audio.mime)}`;
        const artefact = {
            label,
            mime: audio.mime,
            bytes: audio.bytes,
        };
        return {
            newArtefacts: [artefact],
            summary: `Rendered ${payload.text.length} characters of speech (${audio.durationMs ? Math.round(audio.durationMs / 1000) + 's' : 'unknown duration'}).`,
        };
    },
    /**
     * Path 2 — auto-narrate turns. Off by default. When on, every turn
     * (except `system` and `human` from the operator — those would be
     * reading their own typing back to them) gets a derived audio file.
     */
    async onTurnAppended(input) {
        if (!pluginConfig.autoNarrateTurns)
            return;
        if (input.kind === 'system')
            return;
        if (input.fromPeer === 'operator')
            return;
        const minChars = pluginConfig.minBodyChars ?? 20;
        if (input.body.length < minChars)
            return;
        const audio = await synthesizeOrWarn(input.body, pluginConfig, input.logger);
        if (!audio)
            return;
        return {
            newArtefacts: [
                {
                    label: `turn-${input.turnId}.${extFromMime(audio.mime)}`,
                    mime: audio.mime,
                    bytes: audio.bytes,
                },
            ],
        };
    },
    /**
     * Path 3 — render the meeting summary on adjournment.
     */
    async onMeetingAdjourned(input) {
        if (!pluginConfig.summaryOnAdjourn)
            return;
        const summaryFromCtx = pluginCtx?.config['_lastSummary'];
        const text = summaryFromCtx ?? buildFallbackSummary(input);
        if (!text || text.trim().length === 0)
            return;
        const audio = await synthesizeOrWarn(text, pluginConfig, input.logger);
        if (!audio)
            return;
        const turns = [];
        void turns;
        return {
            newArtefacts: [
                {
                    label: `meeting-${input.meetingId}-summary.${extFromMime(audio.mime)}`,
                    mime: audio.mime,
                    bytes: audio.bytes,
                },
            ],
            summary: `Rendered summary audio for "${input.title}".`,
        };
    },
};
// ---------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------
async function synthesizeOrWarn(text, config, logger) {
    const max = config.maxBodyChars ?? 4000;
    const trimmed = text.length > max ? `${text.slice(0, max)}…` : text;
    const providerId = (config.provider ?? 'openai-tts');
    const provider = providers[providerId];
    if (!provider) {
        logger.error('text-to-voice: unknown provider', { providerId });
        return null;
    }
    try {
        return await provider.synthesize(trimmed, config);
    }
    catch (err) {
        logger.error('text-to-voice synthesis failed', {
            providerId,
            error: err instanceof Error ? err.message : String(err),
        });
        return null;
    }
}
function buildFallbackSummary(input) {
    const lastFew = input.transcript.slice(-5).map((t) => `${t.fromPeer}: ${t.body}`).join('\n');
    return `Meeting "${input.title}" adjourned. Last messages:\n${lastFew}`;
}
function extFromMime(mime) {
    if (mime.includes('mpeg') || mime.includes('mp3'))
        return 'mp3';
    if (mime.includes('opus'))
        return 'opus';
    if (mime.includes('wav'))
        return 'wav';
    return 'audio';
}
// ---------------------------------------------------------------------
// Provider implementations
// ---------------------------------------------------------------------
function openAiTtsProvider() {
    return {
        async synthesize(text, config) {
            if (!config.apiKey) {
                throw new Error('text-to-voice/openai-tts: apiKey not configured');
            }
            const voice = config.voice ?? 'alloy';
            const format = config.format ?? 'mp3';
            const model = config.model ?? 'tts-1';
            const res = await fetch('https://api.openai.com/v1/audio/speech', {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${config.apiKey}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ model, input: text, voice, response_format: format }),
            });
            if (!res.ok) {
                const detail = await res.text().catch(() => '');
                throw new Error(`openai-tts http ${res.status}: ${detail.slice(0, 200)}`);
            }
            const ab = await res.arrayBuffer();
            const bytes = Buffer.from(ab);
            const mime = format === 'mp3'
                ? 'audio/mpeg'
                : format === 'opus'
                    ? 'audio/ogg; codecs=opus'
                    : 'audio/wav';
            // Rough duration estimate: 150 chars/sec speech rate.
            const durationMs = Math.round((text.length / 150) * 1000);
            return { bytes, mime, durationMs };
        },
    };
}
function stubProvider(name) {
    return {
        synthesize() {
            throw new Error(`text-to-voice provider "${name}" is not implemented in v1`);
        },
    };
}
//# sourceMappingURL=index.js.map