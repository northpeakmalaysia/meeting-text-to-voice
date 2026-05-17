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
import type { MeetingHubPlugin } from '@swarmai/meeting-hub-sdk';
export declare const textToVoice: MeetingHubPlugin;
//# sourceMappingURL=index.d.ts.map