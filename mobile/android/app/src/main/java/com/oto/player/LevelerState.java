package com.oto.player;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * The "Even out volume" settings, shared between the app's plugin (which
 * changes them) and the playback service (which uses them), plus the latest
 * readings for the meter in Settings. Saved on the phone so they also apply
 * when the service starts on its own (say, from a Bluetooth play button).
 */
final class LevelerState {
    private static final String PREFS = "leveler";

    private static volatile Leveler.Settings settings = Leveler.Settings.DEFAULT;
    private static volatile boolean loaded;

    static volatile double reduction;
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
            p.getFloat("boost", (float) d.boost));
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
            .apply();
    }

    static void publish(Leveler l) {
        reduction = l.reduction;
        inLevel = l.inLevel;
        outLevel = l.outLevel;
        frames = l.frames;
        updatedAt = android.os.SystemClock.uptimeMillis();
    }
}
