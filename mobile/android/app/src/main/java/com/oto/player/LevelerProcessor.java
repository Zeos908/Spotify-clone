package com.oto.player;

import androidx.annotation.OptIn;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.Timeline;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.audio.BaseAudioProcessor;
import androidx.media3.common.util.UnstableApi;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * Runs {@link Leveler} on the decoded sound on its way to the speaker. It's
 * always in the chain; while "Even out volume" is off it passes the sound on
 * untouched. Settings changes take effect within one buffer, with a short fade.
 *
 * <p>For "Between songs" it needs to know which song the sound belongs to. The
 * player decodes ahead, so the song you hear isn't the one being processed near
 * the end of a song. But the player flushes the processors at the exact point
 * where one song's sound ends and the next one's starts, and says which song
 * follows. That's where the song's turn up/down changes.
 */
@OptIn(markerClass = UnstableApi.class)
final class LevelerProcessor extends BaseAudioProcessor {

    private Leveler leveler;
    private float[] buffer = new float[0];
    /** The file of the song being processed, or null if not known. */
    private String songPath;

    @Override
    protected AudioFormat onConfigure(AudioFormat input) throws AudioProcessor.UnhandledAudioFormatException {
        if (input.encoding != C.ENCODING_PCM_16BIT && input.encoding != C.ENCODING_PCM_FLOAT) throw new AudioProcessor.UnhandledAudioFormatException(input);
        return input;
    }

    @Override
    public void queueInput(ByteBuffer input) {
        int size = input.remaining();
        if (size == 0) return;
        AudioFormat format = inputAudioFormat;
        if (leveler == null || leveler.sampleRate != format.sampleRate) leveler = new Leveler(format.sampleRate, LevelerState.settings());
        leveler.set(LevelerState.settings());
        leveler.setSong(LevelerState.loudness(songPath)); // picks up a measurement made while it plays
        ByteBuffer out = replaceOutputBuffer(size);
        if (leveler.bypassing()) {
            out.put(input);
            out.flip();
            LevelerState.publish(leveler);
            return;
        }
        int channels = format.channelCount;
        int frames = size / format.bytesPerFrame;
        int n = frames * channels;
        if (buffer.length < n) buffer = new float[n];
        boolean pcm16 = format.encoding == C.ENCODING_PCM_16BIT;
        input.order(ByteOrder.nativeOrder()); // PCM samples are in the device's byte order
        for (int i = 0; i < n; i++) buffer[i] = pcm16 ? input.getShort() / 32768f : input.getFloat();
        input.position(input.limit()); // skip any partial frame
        leveler.process(buffer, frames, channels);
        for (int i = 0; i < n; i++) {
            if (pcm16) out.putShort((short) Math.max(-32768, Math.min(32767, Math.round(buffer[i] * 32768f))));
            else out.putFloat(buffer[i]);
        }
        out.flip();
        LevelerState.publish(leveler);
    }

    @Override
    protected void onFlush(StreamMetadata stream) {
        songPath = fileOf(stream);
    }

    /** The song file the sound after this flush comes from. */
    static String fileOf(StreamMetadata stream) {
        try {
            if (stream == null || stream.periodUid == null || stream.timeline.isEmpty()) return null;
            Timeline.Period period = stream.timeline.getPeriodByUid(stream.periodUid, new Timeline.Period());
            Timeline.Window window = stream.timeline.getWindow(period.windowIndex, new Timeline.Window());
            MediaItem.LocalConfiguration local = window.mediaItem.localConfiguration;
            return local == null ? null : local.uri.getPath();
        } catch (RuntimeException e) {
            return null;
        }
    }

    @Override
    protected void onReset() {
        leveler = null;
        buffer = new float[0];
        songPath = null;
    }
}
