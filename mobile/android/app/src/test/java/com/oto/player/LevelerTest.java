package com.oto.player;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Tests for the Android copy of "Even out volume" (see desktop/test/leveler.test.js). */
public class LevelerTest {
    private static final int SR = 44100;

    /** A 440 Hz tone, {@code seconds} long per section, at each RMS level (dBFS), on {@code channels} identical channels. */
    private static float[] sections(double[] levels, double seconds, int channels) {
        int per = (int) Math.round(seconds * SR);
        float[] out = new float[per * levels.length * channels];
        for (int j = 0; j < levels.length; j++) {
            double amp = Math.pow(10, levels[j] / 20) * Math.sqrt(2);
            for (int i = 0; i < per; i++) {
                float v = (float) (amp * Math.sin(2 * Math.PI * 440 * i / SR));
                for (int c = 0; c < channels; c++) out[(j * per + i) * channels + c] = v;
            }
        }
        return out;
    }

    /** Runs the samples through in 128-frame blocks, like the audio thread does. */
    private static Leveler run(float[] samples, int channels, Leveler.Settings s) {
        Leveler lev = new Leveler(SR, s);
        int frames = samples.length / channels;
        float[] block = new float[128 * channels];
        for (int f = 0; f < frames; f += 128) {
            int n = Math.min(128, frames - f);
            System.arraycopy(samples, f * channels, block, 0, n * channels);
            lev.process(block, n, channels);
            System.arraycopy(block, 0, samples, f * channels, n * channels);
        }
        return lev;
    }

    private static double levelDb(float[] a, int from, int to) {
        double s = 0;
        for (int i = from; i < to; i++) s += a[i] * a[i];
        return 10 * Math.log10(s / (to - from));
    }

    @Test
    public void offLeavesTheSoundExactlyAsItIs() {
        float[] samples = sections(new double[] {-6, -30}, 1, 2);
        float[] copy = samples.clone();
        Leveler lev = run(samples, 2, new Leveler.Settings(false, -22, 2.2, 15, 350, 5));
        assertArrayEquals(copy, samples, 0f);
        assertEquals(0, lev.frames);
    }

    @Test
    public void quietAndLoudGetCloserButLoudStaysLouder() {
        double[][] presets = {{-16, 1.6, 3}, {-22, 2.2, 5}, {-28, 3.2, 8}}; // Gentle, Medium, Strong
        double previousGap = 34;
        for (double[] p : presets) {
            float[] samples = sections(new double[] {-6, -40}, 3, 1);
            run(samples, 1, new Leveler.Settings(true, p[0], p[1], 15, 350, p[2]));
            int per = 3 * SR;
            double loud = levelDb(samples, per - SR, per);
            double quiet = levelDb(samples, 2 * per - SR, 2 * per);
            double gap = loud - quiet;
            assertTrue("closer together: " + gap, gap < previousGap - 3);
            assertTrue("still clearly different: " + gap, gap > 6);
            assertEquals("quiet part only gets the boost", -40 + p[2], quiet, 0.3);
            previousGap = gap;
        }
    }

    @Test
    public void neverGoesAboveMinusOneDbfs() {
        float[] samples = sections(new double[] {0, -3}, 1, 1);
        for (int i = 0; i < samples.length; i += 1000) samples[i] = i % 2000 == 0 ? -1 : 1;
        run(samples, 1, new Leveler.Settings(true, -6, 1.2, 200, 350, 12));
        float peak = 0;
        for (float v : samples) peak = Math.max(peak, Math.abs(v));
        assertTrue("peak " + peak, peak <= Math.pow(10, -1 / 20.0) + 1e-6);
    }

    @Test
    public void reportsWhatItIsDoing() {
        float[] samples = sections(new double[] {-6}, 2, 1);
        Leveler lev = run(samples, 1, new Leveler.Settings(true, -22, 2.2, 15, 350, 5));
        assertTrue("reduction " + lev.reduction, lev.reduction > 4);
        assertEquals(-6, lev.inLevel, 0.5);
        assertTrue(lev.outLevel < lev.inLevel);
        assertEquals(2 * SR, lev.frames);
    }

    private static double lufs(float[] interleaved, int channels, int rate) {
        LoudnessMeter m = new LoudnessMeter(rate, channels);
        m.push(interleaved, interleaved.length / channels);
        return m.lufs();
    }

    @Test
    public void loudnessOfTheEbuReferenceTone() {
        for (int rate : new int[] {48000, 44100}) {
            int n = rate * 10;
            float[] stereo = new float[n * 2];
            float[] mono = new float[n];
            double a = Math.pow(10, -23 / 20.0);
            for (int i = 0; i < n; i++) stereo[2 * i] = stereo[2 * i + 1] = mono[i] = (float) (a * Math.sin(2 * Math.PI * 1000 * i / rate));
            assertEquals(-23, lufs(stereo, 2, rate), 0.1);
            assertEquals("mono counts on both speakers", lufs(stereo, 2, rate), lufs(mono, 1, rate), 1e-9);
        }
        assertTrue("silence has no loudness", Double.isNaN(lufs(new float[SR * 2], 1, SR)));
    }

    @Test
    public void songGainMovesSongsPartOfTheWay() {
        Leveler.Settings closer = new Leveler.Settings(true, -22, 2.2, 15, 350, 5, 0.5, -11);
        assertEquals(-2, Leveler.songGain(-7, closer), 1e-9);
        assertEquals(4, Leveler.songGain(-19, closer), 1e-9);
        Leveler.Settings same = new Leveler.Settings(true, -22, 2.2, 15, 350, 5, 1, -11);
        assertEquals(Leveler.SONG_UP, Leveler.songGain(-40, same), 1e-9);
        assertEquals(-Leveler.SONG_DOWN, Leveler.songGain(10, same), 1e-9);
        assertEquals(0, Leveler.songGain(Double.NaN, same), 0);
        assertEquals(0, Leveler.songGain(-80, same), 0);
    }

    @Test
    public void quietSongsComeCloserToLoudOnes() {
        double[] gaps = new double[3];
        double[] matches = {0, 0.5, 1};
        for (int m = 0; m < 3; m++) {
            double[] out = new double[2];
            double[] levels = {-8, -20};
            for (int j = 0; j < 2; j++) {
                float[] song = sections(new double[] {levels[j]}, 4, 1);
                double loudness = lufs(song, 1, SR);
                Leveler lev = new Leveler(SR, new Leveler.Settings(true, -16, 1.6, 15, 350, 3, matches[m], -11));
                lev.setSong(loudness);
                float[] block = new float[128];
                for (int f = 0; f < song.length; f += 128) {
                    int n = Math.min(128, song.length - f);
                    System.arraycopy(song, f, block, 0, n);
                    lev.process(block, n, 1);
                    System.arraycopy(block, 0, song, f, n);
                }
                out[j] = levelDb(song, song.length - SR, song.length);
            }
            gaps[m] = out[0] - out[1];
        }
        assertTrue("off: " + gaps[0], gaps[0] > 8);
        assertTrue("closer: " + gaps[1], gaps[1] < gaps[0] - 3 && gaps[1] > 2);
        assertTrue("same level: " + gaps[2], gaps[2] < 1.5);
    }

    /** The same numbers as the "reference values" test in desktop/test/leveler.test.js. */
    @Test
    public void matchesTheJavaScriptVersion() {
        int[] at = {100, 5000, 20000, 22100, 30000, 45000, 60000};
        float[] samples = sections(new double[] {-6, -30, -12}, 0.5, 2);
        float[] original = samples.clone();
        run(samples, 2, new Leveler.Settings(true, -24, 3, 10, 200, 5));
        double[] expected = {-0.00995, -0.16974, -0.07877, 0.00012, 0.03864, -0.03669, -0.16604};
        for (int i = 0; i < at.length; i++) assertEquals("sample " + at[i], expected[i], samples[at[i] * 2], 0.000006);

        float[] song = original.clone();
        Leveler lev = new Leveler(SR, new Leveler.Settings(true, -24, 3, 10, 200, 5, 0.75, -14));
        lev.setSong(-20);
        float[] block = new float[128 * 2];
        for (int f = 0; f < song.length / 2; f += 128) {
            int n = Math.min(128, song.length / 2 - f);
            System.arraycopy(song, f * 2, block, 0, n * 2);
            lev.process(block, n, 2);
            System.arraycopy(block, 0, song, f * 2, n * 2);
        }
        double[] expectedSong = {-0.00996, -0.20426, -0.09384, 0.00015, 0.05444, -0.04616, -0.19829};
        for (int i = 0; i < at.length; i++) assertEquals("song sample " + at[i], expectedSong[i], song[at[i] * 2], 0.000006);

        assertEquals(-7.243196, lufs(original, 2, SR), 0.000001);
    }
}
