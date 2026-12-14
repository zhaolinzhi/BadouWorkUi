# Meeting Recording

Record microphone audio from a dedicated Sider page. Recordings survive app
restarts: metadata and transcription live in the backend's SQLite, the audio
bytes live on the backend's disk.

The backend is `BadouWorkCore` (`aionui-meeting-recording` crate); the frontend
is the `meeting-recording` micro-app under `packages/microapps/`.

## Entry points

- Sider: "Meeting Recording" entry (between Notes and Workbench).
- Route: `/meeting-recording`.

## Data channel

The micro-app talks to the backend through the **host** bridge
(`window.ipcBridge.meetingRecording`), not through its own `fetch` calls.

| Key                | Params                              | Result               |
| ------------------ | ----------------------------------- | -------------------- |
| `list`             | `void`                              | `MeetingRecording[]` |
| `get`              | `{ id }`                            | `MeetingRecording`   |
| `create`           | `{ name, mime_type, duration_ms }`  | `{ id }`             |
| `uploadChunk`      | `{ recordingId, chunkIndex, blob }` | `RecordingChunk`     |
| `chunkBytes`       | `{ id, chunkIndex }`                | `Blob` (audio bytes) |
| `delete`           | `{ id }`                            | `void`               |
| `transcribe`       | `{ id }`                            | `{ id }` (ack only)  |
| `cancelTranscribe` | `{ id }`                            | `void`               |

> **Do not let the micro-app fetch the backend itself.** The micro-app's bundle
> carries its _own_ copy of `common/adapter/httpBridge`, whose
> `currentBackendPort` is never set, and qiankun's sandbox hides
> `window.__backendPort` from it. `getBaseUrl()` then returns `''` and the
> request lands on the Vite dev server (404). The symptom is deceptive: the
> recording row is created (that call goes through the bridge) but no chunk
> ever arrives — the backend log shows the `POST` and no `PUT` at all. Route
> every backend call through the host bridge, as `notes` does.

Backend routes (all under `/api/meeting-recordings`):

```
GET    /api/meeting-recordings
POST   /api/meeting-recordings
GET    /api/meeting-recordings/{id}
DELETE /api/meeting-recordings/{id}
PUT    /api/meeting-recordings/{id}/chunks/{index}    # multipart, field name "file"
GET    /api/meeting-recordings/{id}/chunks/{index}
POST   /api/meeting-recordings/{id}/transcribe
POST   /api/meeting-recordings/{id}/cancel-transcribe
```

## Storage

SQLite (migration `042_meeting_recordings.sql`), two tables:

- `meeting_recordings` — `id`, `name`, `mime_type`, `duration_ms`, `user_id`,
  timestamps.
- `recording_chunks` — `id`, `recording_id`, `chunk_index`, `file_path`,
  `duration_ms`, `transcription`, `raw` (full STT response JSON), `status`
  (`pending` / `transcribed` / `failed`), `error`, `user_id`, timestamps.

**Audio bytes are not stored in the database.** They land on the backend's disk:

```
<data_dir>/recordings/users/<user_dir>/<recording_id>/chunks/000.webm
```

The database only holds the _relative_ path (`chunks/000.webm`), the same way
`notes.file_path` works — the DB never pins an absolute path, so the disk
layout can move with `data_dir`.

### When each row is written

1. Recording stops → `POST` creates the `meeting_recordings` row.
2. Each chunk is uploaded one by one → the file is written to disk **first**,
   then the `recording_chunks` row is inserted (`status = 'pending'`,
   `transcription = NULL`).
3. Transcription runs in a backend background task; each finished chunk is
   `UPDATE`d to `transcribed` + text, or `failed` + error.

So a recording is visible in the list as soon as it stops — the text fills in
later. A failed transcription never loses the audio.

## Transcription

Recording audio is split into ≤50 s chunks in the browser via
`MediaRecorder.start(50_000)`. The backend walks them serially in a background
task and posts each one to the upstream STT service:

```
POST {base_url}/v1/audio/transcriptions
multipart/form-data:
  file:           <chunk-XXX.webm>
  model:          whisper-large-v3
  language:       zh
  prompt:         <chinese-stt-prompt>
```

Defaults live in `aionui-meeting-recording/src/stt.rs`
(`DEFAULT_STT_BASE_URL`, `DEFAULT_STT_MODEL`, `DEFAULT_STT_LANGUAGE`,
`DEFAULT_STT_PROMPT`) and are overridable per client through the
`tools.meetingRecordingSpeechToText` client preference.

This STT config is **separate** from the voice-input config
(`tools.speechToText`): the voice-input presets have no `whisper-large-v3`, and
that path rejects an empty `api_key` before the request is even sent.

Chunk results are persisted into `recording_chunks`. A failed chunk leaves the
rest of the recording intact — the UI shows that single chunk as "转写失败".

There is no `chunkTranscribed` event: the UI polls
`GET /api/meeting-recordings/{id}` and reads each chunk's `status`.

### Resilient upload

The backend's chunk walker applies two defenses against transient upstream
issues before the request hits the wire:

1. **EBML header repair** (`repairWebmChunk`): some `MediaRecorder` timeslice
   implementations emit webm slices without the leading `EBML` / `Segment` /
   `Tracks` header after the first slice, which Whisper's ffmpeg decoder
   rejects with HTTP 400 "Invalid or unsupported audio file". The first
   chunk's first 4 KiB (which always carries the header) is detected via the
   EBML magic `0x1A 0x45 0xDF 0xA3` and prepended to any sibling chunk that's
   missing it. Non-webm recordings (mp4/ogg) skip this step.
2. **Single retry on transient gateway errors**: 502 / 503 / 504 are retried
   once. 4xx is never retried — a 400 means the request itself is malformed
   and a retry would only flood the upstream with the same bad payload.
