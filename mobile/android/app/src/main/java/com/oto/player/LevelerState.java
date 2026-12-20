package com.oto.player;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.concurrent.ConcurrentHashMap;

/**
 * The "Even out volume" settings, shared between the app's plugin (which
 * changes them) and the playback service (which uses them), plus the latest
 * readings for the meter in Settings. Saved on the phone so they also apply
 * when the service starts on its own (say, from a Bluetooth play button).
 * It also holds each song's measured loudness for "Between songs", by file.
 */
final class LevelerState {
    private static final String PREFS = "leveler";

    private static volatile Leveler.Settings settings = Leveler.Settings.DEFAULT;
    private static volatile boolean loaded;

    private static final ConcurrentHashMap<String, Double> loudness = new ConcurrentHashMap<>();

    static volatile double reduction;
    static volatile double song;
    static volatile double inLevel = Leveler.SILENCE;
    static volatile double outLevel = Leveler.SILENCE;
    static volatile long frames;
    /** When the processor last ran (ms, uptime), to tell a stale reading from a live one. */
    static volatile long updatedAt;

    private LevelerState() {}

    static Leveler.Settings settings() {
        return settings;
    }

    static synchronized void load(Context context) {
        if (loaded) return;
        SharedPreferences p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        Leveler.Settings d = Leveler.Settings.DEFAULT;
        settings = new Leveler.Settings(
            p.getBoolean("on", d.on),
            p.getFloat("threshold", (float) d.threshold),
            p.getFloat("ratio", (float) d.ratio),
            p.getFloat("attack", (float) d.attack),
            p.getFloat("release", (float) d.release),
            p.getFloat("boost", (float) d.boost),
            p.getFloat("match", (float) d.match),
            p.getFloat("target", (float) d.target));
        loaded = true;
    }

    static synchronized void save(Context context, Leveler.Settings s) {
        settings = s;
        loaded = true;
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putBoolean("on", s.on)
            .putFloat("threshold", (float) s.threshold)
            .putFloat("ratio", (float) s.ratio)
            .putFloat("attack", (float) s.attack)
            .putFloat("release", (float) s.release)
            .putFloat("boost", (float) s.boost)
            .putFloat("match", (float) s.match)
            .putFloat("target", (float) s.target)
            .apply();
    }

    /** Remembers a song file's loudness (LUFS; NaN if it couldn't be measured). */
    static void setLoudness(String path, double lufs) {
        if (path == null) return;
        if (Double.isNaN(lufs)) loudness.remove(path);
        else loudness.put(path, lufs);
    }

    /** A song file's loudness (LUFS), or NaN if it hasn't been measured. */
    static double loudness(String path) {
        if (path == null) return Double.NaN;
        Double v = loudness.get(path);
        return v == null ? Double.NaN : v;
    }

    static void publish(Leveler l) {
        reduction = l.reduction;
        song = l.songChange;
        inLevel = l.inLevel;
        outLevel = l.outLevel;
        frames = l.frames;
        updatedAt = android.os.SystemClock.uptimeMillis();
    }
}
