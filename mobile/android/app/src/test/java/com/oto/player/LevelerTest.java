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

    /** The same numbers as the "reference values" test in desktop/test/leveler.test.js. */
    @Test
    public void matchesTheJavaScriptVersion() {
        float[] samples = sections(new double[] {-6, -30, -12}, 0.5, 2);
        run(samples, 2, new Leveler.Settings(true, -24, 3, 10, 200, 5));
        int[] at = {100, 5000, 20000, 22100, 30000, 45000, 60000};
        double[] expected = {-0.00995, -0.16974, -0.07877, 0.00012, 0.03864, -0.03669, -0.16604};
        for (int i = 0; i < at.length; i++) assertEquals("sample " + at[i], expected[i], samples[at[i] * 2], 0.000006);
    }
}
