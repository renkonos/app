import { err, ok, ResultAsync } from "@onrails/result";

/**
 * A 10-minute episode is ~29MB as raw WAV — too heavy to hand a browser
 * `<audio>` tag or a download link. `ffmpeg` (already trusted for
 * transcoding in `services/stt-sidecar/app.py`) collapses that to ~5-7MB at
 * a speech-appropriate bitrate with no audible loss for spoken dialogue.
 * Mono halves it again over stereo, which the sidecar's PCM never was
 * anyway.
 */
const OUTPUT_BITRATE = "80k";

/**
 * Pipes a stitched WAV buffer through `ffmpeg` once to produce the final
 * MP3 at `outPath`. The intermediate WAV is written next to `outPath` (same
 * directory, so no cross-device concerns) and always removed afterward,
 * success or failure.
 */
export const transcodeWavToMp3 = (
  wavBytes: Uint8Array,
  outPath: string,
): ResultAsync<void, Error> =>
  ResultAsync.defer(async () => {
    const tmpWavPath = `${outPath}.tmp.wav`;
    try {
      await Bun.write(tmpWavPath, wavBytes);
      await Bun.$`ffmpeg -y -i ${tmpWavPath} -ac 1 -b:a ${OUTPUT_BITRATE} ${outPath}`.quiet();
      return ok(undefined);
    } catch (cause) {
      return err(
        new Error(
          `ffmpeg transcode failed — is ffmpeg installed? (run 'bun run doctor' to check): ${
            cause instanceof Error ? cause.message : String(cause)
          }`,
        ),
      );
    } finally {
      // Best-effort — a leftover .tmp.wav is a minor disk-space nit, not
      // worth failing an otherwise-settled transcode.
      await Bun.file(tmpWavPath)
        .delete()
        .catch(() => undefined);
    }
  });
