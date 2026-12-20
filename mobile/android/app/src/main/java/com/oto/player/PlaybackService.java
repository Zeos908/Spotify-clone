package com.oto.player;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Player;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.audio.AudioSink;
import androidx.media3.exoplayer.audio.DefaultAudioSink;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

/**
 * Plays music in the background. Media3 turns this into a foreground service
 * with the media notification while something is playing, and handles the lock
 * screen, Bluetooth and headset buttons, audio focus (pausing for calls) and
 * unplugged headphones.
 */
public class PlaybackService extends MediaSessionService {

    @Nullable
    private MediaSession session;

    @OptIn(markerClass = UnstableApi.class)
    @Override
    public void onCreate() {
        super.onCreate();
        LevelerState.load(this);
        // The default audio output, with "Even out volume" in the chain.
        DefaultRenderersFactory renderers = new DefaultRenderersFactory(this) {
            @Override
            protected AudioSink buildAudioSink(@NonNull Context context, boolean enableFloatOutput, boolean enablePlaybackParameters) {
                return new DefaultAudioSink.Builder(context)
                    .setEnableFloatOutput(enableFloatOutput)
                    .setEnableAudioOutputPlaybackParameters(enablePlaybackParameters)
                    .setAudioProcessors(new AudioProcessor[] {new LevelerProcessor()})
                    .build();
            }
        };
        ExoPlayer player = new ExoPlayer.Builder(this, renderers)
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_LOCAL)
            .build();

        // At the end of the list (with repeat off), go back to the first song, paused.
        player.addListener(
            new Player.Listener() {
                @Override
                public void onPlaybackStateChanged(int state) {
                    if (state == Player.STATE_ENDED && player.getMediaItemCount() > 0) {
                        player.setPlayWhenReady(false);
                        player.seekTo(0, 0);
                    }
                }
            }
        );

        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openApp = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        session = new MediaSession.Builder(this, player).setSessionActivity(openApp).setCallback(new SessionCallback()).build();
    }

    /** Other apps (Bluetooth, the system media controls, watches) may control playback but not change what's queued. */
    private class SessionCallback implements MediaSession.Callback {

        @OptIn(markerClass = UnstableApi.class)
        @NonNull
        @Override
        public MediaSession.ConnectionResult onConnect(@NonNull MediaSession s, @NonNull MediaSession.ControllerInfo controller) {
            if (getPackageName().equals(controller.getPackageName())) {
                return MediaSession.Callback.super.onConnect(s, controller);
            }
            Player.Commands commands = MediaSession.ConnectionResult.DEFAULT_PLAYER_COMMANDS.buildUpon()
                .remove(Player.COMMAND_SET_MEDIA_ITEM)
                .remove(Player.COMMAND_CHANGE_MEDIA_ITEMS)
                .build();
            return new MediaSession.ConnectionResult.AcceptedResultBuilder(s, controller).setAvailablePlayerCommands(commands).build();
        }
    }

    @Nullable
    @Override
    public MediaSession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) {
        return session;
    }

    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        // Swiping the app away keeps the music going; stop only if nothing is playing.
        if (session == null) return;
        Player player = session.getPlayer();
        if (!player.getPlayWhenReady() || player.getMediaItemCount() == 0 || player.getPlaybackState() == Player.STATE_ENDED) {
            stopSelf();
        }
    }

    @Override
    public void onDestroy() {
        if (session != null) {
            session.getPlayer().release();
            session.release();
            session = null;
        }
        super.onDestroy();
    }
}
