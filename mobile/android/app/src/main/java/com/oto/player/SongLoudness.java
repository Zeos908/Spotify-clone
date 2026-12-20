package com.oto.player;

import android.media.AudioFormat;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.os.SystemClock;
import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.ShortBuffer;

/** Decodes a whole song file and measures its loudness with {@link LoudnessMeter}. */
final class SongLoudness {
    private static final long STALL_MS = 10_000;

    private SongLoudness() {}

    /** The song's loudness in LUFS, or NaN if it's silent. */
    static double measure(File file) throws IOException {
        MediaExtractor extractor = new MediaExtractor();
        MediaCodec codec = null;
        try {
            extractor.setDataSource(file.getPath());
            MediaFormat format = null;
            for (int i = 0; i < extractor.getTrackCount(); i++) {
                MediaFormat f = extractor.getTrackFormat(i);
                String mime = f.getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("audio/")) {
                    extractor.selectTrack(i);
                    format = f;
                    break;
                }
            }
            if (format == null) throw new IOException("No sound in this file");
            codec = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME));
            codec.configure(format, null, null, 0);
            codec.start();

            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            LoudnessMeter meter = null;
            int channels = 1;
            boolean isFloat = false;
            boolean inputDone = false;
            float[] samples = new float[0];
            long lastProgress = SystemClock.uptimeMillis();
            while (true) {
                if (!inputDone) {
                    int in = codec.dequeueInputBuffer(10_000);
                    if (in >= 0) {
                        ByteBuffer b = codec.getInputBuffer(in);
                        int size = b == null ? -1 : extractor.readSampleData(b, 0);
                        if (size < 0) {
                            codec.queueInputBuffer(in, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputDone = true;
                        } else {
                            codec.queueInputBuffer(in, 0, size, Math.max(0, extractor.getSampleTime()), 0);
                            extractor.advance();
                        }
                    }
                }
                int out = codec.dequeueOutputBuffer(info, 10_000);
                if (out == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED || (out >= 0 && meter == null)) {
                    MediaFormat f = codec.getOutputFormat();
                    channels = Math.max(1, f.getInteger(MediaFormat.KEY_CHANNEL_COUNT));
                    isFloat = f.containsKey(MediaFormat.KEY_PCM_ENCODING) && f.getInteger(MediaFormat.KEY_PCM_ENCODING) == AudioFormat.ENCODING_PCM_FLOAT;
                    if (meter == null) meter = new LoudnessMeter(f.getInteger(MediaFormat.KEY_SAMPLE_RATE), channels);
                }
                if (out >= 0) {
                    lastProgress = SystemClock.uptimeMillis();
                    ByteBuffer b = codec.getOutputBuffer(out);
                    if (b != null && info.size > 0) {
                        b.order(ByteOrder.nativeOrder());
                        b.position(info.offset);
                        b.limit(info.offset + info.size);
                        int n = info.size / (isFloat ? 4 : 2);
                        n -= n % channels;
                        if (samples.length < n) samples = new float[n];
                        if (isFloat) b.asFloatBuffer().get(samples, 0, n);
                        else {
                            ShortBuffer s = b.asShortBuffer();
                            for (int i = 0; i < n; i++) samples[i] = s.get(i) / 32768f;
                        }
                        meter.push(samples, n / channels);
                    }
                    codec.releaseOutputBuffer(out, false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) break;
                } else if (SystemClock.uptimeMillis() - lastProgress > STALL_MS) {
                    throw new IOException("The decoder stopped");
                }
                if (Thread.currentThread().isInterrupted()) throw new IOException("Cancelled");
            }
            return meter == null ? Double.NaN : meter.lufs();
        } finally {
            if (codec != null) {
                try {
                    codec.stop();
                } catch (RuntimeException ignored) {
                    // already stopped or in an error state
                }
                codec.release();
            }
            extractor.release();
        }
    }
}
