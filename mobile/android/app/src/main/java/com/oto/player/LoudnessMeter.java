package com.oto.player;

import java.util.Arrays;

/**
 * Integrated loudness of a whole song (ITU-R BS.1770-4 / EBU R128), for
 * "Between songs". A copy of LoudnessMeter in desktop/app/leveler.js, which
 * explains how it works; LevelerTest checks both give the same number.
 */
final class LoudnessMeter {
    private final int channels;
    private final double weight;
    private final double[] shelf;
    private final double[] highpass;
    private final double[] state;
    private final int step;
    private double sum;
    private int count;
    private double[] blocks = new double[1024];
    private int blockCount;
    double peak;

    LoudnessMeter(int sampleRate, int channels) {
        this.channels = channels;
        weight = channels == 1 ? 2 : 1;
        double k = Math.tan(Math.PI * 1681.974450955533 / sampleRate);
        double q = 0.7071752369554196;
        double vh = Math.pow(10, 3.999843853973347 / 20);
        double vb = Math.pow(vh, 0.4996667741545416);
        double a0 = 1 + k / q + k * k;
        shelf = new double[] {(vh + vb * k / q + k * k) / a0, 2 * (k * k - vh) / a0, (vh - vb * k / q + k * k) / a0, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0};
        k = Math.tan(Math.PI * 38.13547087602444 / sampleRate);
        q = 0.5003270373238773;
        a0 = 1 + k / q + k * k;
        highpass = new double[] {1, -2, 1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0};
        state = new double[channels * 8];
        step = (int) Math.round(sampleRate / 10.0);
    }

    /** Adds {@code frames} frames of interleaved samples (-1..1). */
    void push(float[] samples, int frames) {
        for (int i = 0; i < frames; i++) {
            double p = 0;
            for (int c = 0; c < channels; c++) p += filter(c, samples[i * channels + c]);
            add(p);
        }
    }

    private double filter(int c, double x) {
        double v = Math.abs(x);
        if (v > peak) peak = v;
        double[] st = state;
        int o = c * 8;
        double[] f = shelf;
        double y = f[0] * x + f[1] * st[o] + f[2] * st[o + 1] - f[3] * st[o + 2] - f[4] * st[o + 3];
        st[o + 1] = st[o];
        st[o] = x;
        st[o + 3] = st[o + 2];
        st[o + 2] = y;
        double[] h = highpass;
        double z = h[0] * y + h[1] * st[o + 4] + h[2] * st[o + 5] - h[3] * st[o + 6] - h[4] * st[o + 7];
        st[o + 5] = st[o + 4];
        st[o + 4] = y;
        st[o + 7] = st[o + 6];
        st[o + 6] = z;
        return z * z;
    }

    private void add(double power) {
        sum += power;
        if (++count == step) {
            if (blockCount == blocks.length) blocks = Arrays.copyOf(blocks, blocks.length * 2);
            blocks[blockCount++] = sum / step * weight;
            sum = 0;
            count = 0;
        }
    }

    private static double lufsOf(double power) {
        return -0.691 + 10 * Math.log10(power);
    }

    /** The loudness in LUFS, or NaN for silence or anything shorter than 400 ms. */
    double lufs() {
        int n = Math.max(0, blockCount - 3);
        double[] z = new double[n];
        for (int i = 3; i < blockCount; i++) z[i - 3] = (blocks[i - 3] + blocks[i - 2] + blocks[i - 1] + blocks[i]) / 4;
        double total = 0;
        int loud = 0;
        for (double p : z) {
            if (p > 0 && lufsOf(p) > -70) {
                total += p;
                loud++;
            }
        }
        if (loud == 0) return Double.NaN;
        double gate = lufsOf(total / loud) - 10;
        double kept = 0;
        int keptCount = 0;
        for (double p : z) {
            if (p > 0 && lufsOf(p) > -70 && lufsOf(p) > gate) {
                kept += p;
                keptCount++;
            }
        }
        return lufsOf(kept / keptCount);
    }
}
