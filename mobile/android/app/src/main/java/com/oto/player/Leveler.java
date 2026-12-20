package com.oto.player;

/**
 * "Even out volume": a gentle compressor that brings the quiet and loud parts of
 * a song closer together without flattening them.
 *
 * <p>This is a copy of the maths in desktop/app/leveler.js, which explains how it
 * works. Keep the two in step: LevelerTest checks the same reference values as
 * the JavaScript tests.
 */
final class Leveler {

    /** What the user picked in Settings (already checked and rounded by the app). */
    static final class Settings {
        final boolean on;
        final double threshold; // dBFS
        final double ratio;
        final double attack; // ms
        final double release; // ms
        final double boost; // dB

        Settings(boolean on, double threshold, double ratio, double attack, double release, double boost) {
            this.on = on;
            this.threshold = clamp(threshold, -50, -6, -22);
            this.ratio = clamp(ratio, 1.2, 8, 2.2);
            this.attack = clamp(attack, 1, 200, 15);
            this.release = clamp(release, 50, 2000, 350);
            this.boost = clamp(boost, 0, 12, 5);
        }

        static final Settings DEFAULT = new Settings(false, -22, 2.2, 15, 350, 5);

        private static double clamp(double v, double min, double max, double fallback) {
            if (Double.isNaN(v) || Double.isInfinite(v)) return fallback;
            return Math.max(min, Math.min(max, v));
        }
    }

    private static final double KNEE = 10;
    private static final double CEILING = Math.pow(10, -1 / 20.0);
    private static final double LIMIT_RELEASE = 0.08;
    private static final double BOOST_TIME = 0.05;
    private static final double FADE_TIME = 0.03;
    private static final double STATS_TIME = 0.1;
    static final double SILENCE = -120;

    final int sampleRate;
    private Settings settings;
    private double aAttack, aRelease, aBoost, aLimit, fadeStep, slope;
    private double env, boostDb, limit = 1, mix, inPower, outPower;

    /** How far loud parts are being turned down right now (dB, at least 0). */
    double reduction;
    /** Smoothed levels before and after (dBFS). */
    double inLevel = SILENCE, outLevel = SILENCE;
    /** Frames processed while on. */
    long frames;

    Leveler(int sampleRate, Settings settings) {
        this.sampleRate = sampleRate;
        set(settings);
    }

    Settings settings() {
        return settings;
    }

    void set(Settings s) {
        if (s == settings) return;
        settings = s;
        aAttack = coef(s.attack / 1000);
        aRelease = coef(s.release / 1000);
        aBoost = coef(BOOST_TIME);
        aLimit = coef(LIMIT_RELEASE);
        fadeStep = 1 / (FADE_TIME * sampleRate);
        slope = 1 / s.ratio - 1;
    }

    private double coef(double seconds) {
        return Math.exp(-1 / (seconds * sampleRate));
    }

    /** The gain change in dB (at most 0) the curve asks for at a level of {@code db} dBFS. */
    double curve(double db) {
        double over = db - settings.threshold;
        if (2 * over <= -KNEE) return 0;
        if (2 * over >= KNEE) return slope * over;
        double x = over + KNEE / 2;
        return slope * x * x / (2 * KNEE);
    }

    /**
     * True when it's off and done fading out: the sound should be passed on exactly as it is.
     * Also clears what it remembers, so it starts fresh when turned on again.
     */
    boolean bypassing() {
        if (settings.on || mix != 0) return false;
        env = 0;
        boostDb = 0;
        limit = 1;
        inPower = outPower = 0;
        reduction = 0;
        inLevel = outLevel = SILENCE;
        return true;
    }

    /** Processes {@code frames} frames of interleaved samples (-1..1) in place. */
    void process(float[] samples, int frames, int channels) {
        if (bypassing()) return;
        Settings s = settings;
        double target = s.on ? 1 : 0;
        double maxReduction = 0, inSum = 0, outSum = 0;
        for (int i = 0; i < frames; i++) {
            int base = i * channels;
            double peak = 0;
            for (int c = 0; c < channels; c++) {
                double v = Math.abs(samples[base + c]);
                if (v > peak) peak = v;
            }
            double want = curve(peak > 1e-6 ? 20 * Math.log10(peak) : SILENCE);
            double a = want < env ? aAttack : aRelease;
            env = a * env + (1 - a) * want;
            boostDb = aBoost * boostDb + (1 - aBoost) * s.boost;
            double g = Math.pow(10, (env + boostDb) / 20);
            if (mix != target) mix = target > mix ? Math.min(1, mix + fadeStep) : Math.max(0, mix - fadeStep);
            double k = 1 + (g - 1) * mix;

            double lim = peak * k > CEILING ? CEILING / (peak * k) : 1;
            limit = lim < limit ? lim : aLimit * limit + (1 - aLimit) * lim;
            k *= limit;
            for (int c = 0; c < channels; c++) {
                double y = samples[base + c] * k;
                samples[base + c] = (float) (y > 1 ? 1 : y < -1 ? -1 : y);
            }
            if (-env > maxReduction) maxReduction = -env;
            inSum += peak * peak;
            outSum += peak * peak * k * k;
        }
        if (frames > 0) {
            double a = Math.exp(-frames / (STATS_TIME * sampleRate));
            inPower = a * inPower + (1 - a) * (inSum / frames);
            outPower = a * outPower + (1 - a) * (outSum / frames);
        }
        reduction = maxReduction * mix;
        inLevel = toDb(inPower);
        outLevel = toDb(outPower);
        this.frames += frames;
    }

    private static double toDb(double power) {
        return power > 1e-12 ? 10 * Math.log10(power) : SILENCE;
    }
}
