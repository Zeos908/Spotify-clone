package com.oto.player;

import android.app.Activity;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.Base64;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.common.util.concurrent.ListenableFuture;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The bridge between the web UI and Android:
 * picking and copying in music files, controlling the playback service, and the back button.
 */
@CapacitorPlugin(name = "Oto")
public class OtoPlugin extends Plugin {

    private static final Pattern AUDIO_EXT = Pattern.compile("(?i).*\\.(mp3|m4a|mp4|aac|flac|ogg|oga|opus|wav)$");
    private static final int HEAD_BYTES = 256 * 1024;
    private static final int MAX_TAG_BYTES = 16 * 1024 * 1024;
    private static final int HASH_BYTES = 64 * 1024;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newFixedThreadPool(2);
    /** Measures one song at a time, at low priority, so it never gets in the way of playback. */
    private final ExecutorService measurer = Executors.newSingleThreadExecutor(r -> new Thread(() -> {
        android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND);
        r.run();
    }, "oto-loudness"));
    private final List<Runnable> waiting = new ArrayList<>();
    private ListenableFuture<MediaController> controllerFuture;
    private MediaController controller;
    private File musicDir;
    private File coverDir;

    @Override
    public void load() {
        musicDir = new File(getContext().getFilesDir(), "music");
        //noinspection ResultOfMethodCallIgnored
        musicDir.mkdirs();
        coverDir = new File(getContext().getFilesDir(), "covers");
        //noinspection ResultOfMethodCallIgnored
        coverDir.mkdirs();

        SessionToken token = new SessionToken(getContext(), new ComponentName(getContext(), PlaybackService.class));
        controllerFuture = new MediaController.Builder(getContext(), token).buildAsync();
        controllerFuture.addListener(
            () -> {
                try {
                    controller = controllerFuture.get();
                } catch (Exception e) {
                    return;
                }
                controller.addListener(playerListener);
                for (Runnable r : waiting) r.run();
                waiting.clear();
                emitTimeline();
                emitState();
            },
            ContextCompat.getMainExecutor(getContext())
        );

        getActivity()
            .getOnBackPressedDispatcher()
            .addCallback(
                getActivity(),
                new OnBackPressedCallback(true) {
                    @Override
                    public void handleOnBackPressed() {
                        bridge.triggerWindowJSEvent("otoback");
                    }
                }
            );
    }

    @Override
    protected void handleOnDestroy() {
        if (controller != null) controller.removeListener(playerListener);
        if (controllerFuture != null) MediaController.releaseFuture(controllerFuture);
        controller = null;
        io.shutdown();
        measurer.shutdownNow();
    }

    // ------------------------------------------------------------------ events to the page

    private final Player.Listener playerListener = new Player.Listener() {
        @Override
        public void onEvents(Player player, Player.Events events) {
            if (events.contains(Player.EVENT_TIMELINE_CHANGED)) emitTimeline();
            emitState();
        }

        @Override
        public void onPlayerError(PlaybackException error) {
            JSObject o = new JSObject();
            o.put("message", error.getErrorCodeName());
            MediaItem item = controller != null ? controller.getCurrentMediaItem() : null;
            o.put("key", item != null ? item.mediaId : null);
            notifyListeners("error", o);
        }
    };

    private JSObject state() {
        JSObject o = new JSObject();
        MediaController c = controller;
        if (c == null) {
            o.put("ready", false);
            return o;
        }
        MediaItem item = c.getCurrentMediaItem();
        long duration = c.getDuration();
        o.put("ready", true);
        o.put("count", c.getMediaItemCount());
        o.put("index", c.getMediaItemCount() > 0 ? c.getCurrentMediaItemIndex() : -1);
        o.put("key", item != null ? item.mediaId : null);
        o.put("playing", c.isPlaying());
        o.put("playWhenReady", c.getPlayWhenReady());
        o.put("buffering", c.getPlaybackState() == Player.STATE_BUFFERING);
        o.put("position", c.getCurrentPosition() / 1000.0);
        o.put("duration", duration == C.TIME_UNSET ? 0 : duration / 1000.0);
        o.put("repeat", c.getRepeatMode() == Player.REPEAT_MODE_ONE ? "one" : c.getRepeatMode() == Player.REPEAT_MODE_ALL ? "all" : "off");
        return o;
    }

    private void emitState() {
        notifyListeners("state", state());
    }

    private JSArray keys() {
        JSArray keys = new JSArray();
        if (controller != null) for (int i = 0; i < controller.getMediaItemCount(); i++) keys.put(controller.getMediaItemAt(i).mediaId);
        return keys;
    }

    private void emitTimeline() {
        JSObject o = new JSObject();
        o.put("keys", keys());
        notifyListeners("timeline", o);
    }

    // ------------------------------------------------------------------ playback commands

    private interface ControllerAction {
        void run(MediaController c) throws Exception;
    }

    /** Media3 must be used on the main thread, and only once it's connected. */
    private void withController(PluginCall call, ControllerAction action) {
        main.post(() -> {
            Runnable r = () -> {
                try {
                    action.run(controller);
                    JSObject s = state();
                    call.resolve(s);
                } catch (Exception e) {
                    call.reject(e.getMessage() != null ? e.getMessage() : e.toString());
                }
            };
            if (controller == null) waiting.add(r);
            else r.run();
        });
    }

    /** A path inside Oto's own storage (songs or cover art); anything else is refused. */
    private File libraryFile(String path) throws IOException {
        File f = new File(path).getCanonicalFile();
        String p = f.getPath();
        if (!p.startsWith(musicDir.getCanonicalPath() + File.separator) && !p.startsWith(coverDir.getCanonicalPath() + File.separator)) {
            throw new IOException("Not a library file");
        }
        return f;
    }

    private List<MediaItem> mediaItems(JSONArray items) throws JSONException, IOException {
        List<MediaItem> list = new ArrayList<>();
        for (int i = 0; i < items.length(); i++) {
            JSONObject it = items.getJSONObject(i);
            MediaMetadata.Builder meta = new MediaMetadata.Builder()
                .setTitle(it.optString("title", ""))
                .setArtist(it.optString("artist", ""))
                .setAlbumTitle(it.optString("album", ""))
                .setIsPlayable(true)
                .setIsBrowsable(false);
            String art = it.optString("art", "");
            if (!art.isEmpty()) {
                File a = libraryFile(art);
                if (a.exists()) meta.setArtworkUri(Uri.fromFile(a));
            }
            File file = libraryFile(it.getString("path"));
            double lufs = it.optDouble("lufs", Double.NaN);
            if (!Double.isNaN(lufs)) LevelerState.setLoudness(file.getAbsolutePath(), lufs);
            list.add(
                new MediaItem.Builder()
                    .setMediaId(it.getString("key"))
                    .setUri(Uri.fromFile(file))
                    .setMediaMetadata(meta.build())
                    .build()
            );
        }
        return list;
    }

    private static long ms(PluginCall call, String key) {
        Double d = call.getDouble(key, 0.0);
        return d == null ? 0 : Math.max(0, Math.round(d * 1000));
    }

    @PluginMethod
    public void getState(PluginCall call) {
        withController(call, c -> {});
    }

    @PluginMethod
    public void getQueue(PluginCall call) {
        main.post(() -> {
            Runnable r = () -> {
                JSObject o = state();
                o.put("keys", keys());
                call.resolve(o);
            };
            if (controller == null) waiting.add(r);
            else r.run();
        });
    }

    @PluginMethod
    public void setQueue(PluginCall call) {
        JSArray items = call.getArray("items", new JSArray());
        int index = call.getInt("index", 0);
        long position = ms(call, "position");
        boolean play = Boolean.TRUE.equals(call.getBoolean("play", true));
        withController(call, c -> {
            List<MediaItem> list = mediaItems(items);
            if (list.isEmpty()) {
                c.stop();
                c.clearMediaItems();
                return;
            }
            c.setMediaItems(list, Math.max(0, Math.min(index, list.size() - 1)), position);
            c.prepare();
            c.setPlayWhenReady(play);
        });
    }

    @PluginMethod
    public void insert(PluginCall call) {
        JSArray items = call.getArray("items", new JSArray());
        int at = call.getInt("at", 0);
        withController(call, c -> c.addMediaItems(Math.max(0, Math.min(at, c.getMediaItemCount())), mediaItems(items)));
    }

    @PluginMethod
    public void remove(PluginCall call) {
        int from = call.getInt("from", 0);
        int to = call.getInt("to", from + 1);
        withController(call, c -> c.removeMediaItems(from, Math.min(to, c.getMediaItemCount())));
    }

    @PluginMethod
    public void replace(PluginCall call) {
        int from = call.getInt("from", 0);
        int to = call.getInt("to", from);
        JSArray items = call.getArray("items", new JSArray());
        withController(call, c -> c.replaceMediaItems(from, Math.min(to, c.getMediaItemCount()), mediaItems(items)));
    }

    /**
     * Replaces everything before and after the current song in one go (used for
     * shuffle), without interrupting the song that's playing.
     */
    @PluginMethod
    public void rebuild(PluginCall call) {
        JSArray before = call.getArray("before", new JSArray());
        JSArray after = call.getArray("after", new JSArray());
        String expect = call.getString("current");
        withController(call, c -> {
            int count = c.getMediaItemCount();
            if (count == 0) return;
            int cur = c.getCurrentMediaItemIndex();
            if (expect != null && !expect.equals(c.getMediaItemAt(cur).mediaId)) throw new IllegalStateException("STALE");
            c.replaceMediaItems(cur + 1, count, mediaItems(after));
            c.replaceMediaItems(0, cur, mediaItems(before));
        });
    }

    @PluginMethod
    public void move(PluginCall call) {
        int from = call.getInt("from", 0);
        int to = call.getInt("to", from + 1);
        int newIndex = call.getInt("newIndex", 0);
        withController(call, c -> c.moveMediaItems(from, to, newIndex));
    }

    @PluginMethod
    public void play(PluginCall call) {
        withController(call, c -> {
            if (c.getPlaybackState() == Player.STATE_IDLE) c.prepare();
            c.play();
        });
    }

    @PluginMethod
    public void pause(PluginCall call) {
        withController(call, MediaController::pause);
    }

    @PluginMethod
    public void seek(PluginCall call) {
        long position = ms(call, "position");
        withController(call, c -> c.seekTo(position));
    }

    @PluginMethod
    public void skipTo(PluginCall call) {
        int index = call.getInt("index", 0);
        boolean play = Boolean.TRUE.equals(call.getBoolean("play", true));
        withController(call, c -> {
            c.seekTo(index, 0);
            if (c.getPlaybackState() == Player.STATE_IDLE) c.prepare();
            c.setPlayWhenReady(play);
        });
    }

    @PluginMethod
    public void next(PluginCall call) {
        boolean play = Boolean.TRUE.equals(call.getBoolean("play", false));
        withController(call, c -> {
            if (c.hasNextMediaItem()) c.seekToNextMediaItem();
            else if (c.getMediaItemCount() > 0) {
                c.pause();
                c.seekTo(0, 0);
                return;
            }
            if (play) {
                if (c.getPlaybackState() == Player.STATE_IDLE) c.prepare();
                c.play();
            }
        });
    }

    @PluginMethod
    public void previous(PluginCall call) {
        withController(call, c -> {
            c.seekToPrevious();
            if (c.getPlaybackState() == Player.STATE_IDLE) c.prepare();
        });
    }

    @PluginMethod
    public void setRepeat(PluginCall call) {
        String mode = call.getString("mode", "off");
        withController(call, c ->
            c.setRepeatMode("one".equals(mode) ? Player.REPEAT_MODE_ONE : "all".equals(mode) ? Player.REPEAT_MODE_ALL : Player.REPEAT_MODE_OFF)
        );
    }

    @PluginMethod
    public void updateInfo(PluginCall call) {
        JSArray items = call.getArray("items", new JSArray());
        withController(call, c -> {
            // Replace entries whose song info changed (matched by key).
            for (int i = 0; i < items.length(); i++) {
                JSONObject it = items.getJSONObject(i);
                String key = it.getString("key");
                for (int k = 0; k < c.getMediaItemCount(); k++) {
                    if (!key.equals(c.getMediaItemAt(k).mediaId)) continue;
                    JSONArray one = new JSONArray();
                    one.put(it);
                    c.replaceMediaItem(k, mediaItems(one).get(0));
                }
            }
        });
    }

    // ------------------------------------------------------------------ importing music

    @PluginMethod
    public void pickFiles(PluginCall call) {
        Intent intent;
        if (Boolean.TRUE.equals(call.getBoolean("folder", false))) {
            intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        } else {
            intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("audio/*");
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }
        startActivityForResult(call, intent, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null) {
            JSObject o = new JSObject();
            o.put("files", new JSArray());
            call.resolve(o);
            return;
        }
        boolean folder = Boolean.TRUE.equals(call.getBoolean("folder", false));
        io.execute(() -> {
            try {
                JSArray files = new JSArray();
                ContentResolver resolver = getContext().getContentResolver();
                if (folder) {
                    Uri tree = data.getData();
                    if (tree != null) walk(resolver, tree, DocumentsContract.getTreeDocumentId(tree), "", files, 0);
                } else if (data.getClipData() != null) {
                    for (int i = 0; i < data.getClipData().getItemCount(); i++) files.put(describe(resolver, data.getClipData().getItemAt(i).getUri()));
                } else if (data.getData() != null) {
                    files.put(describe(resolver, data.getData()));
                }
                JSObject o = new JSObject();
                o.put("files", files);
                call.resolve(o);
            } catch (Exception e) {
                call.reject("Couldn't read those files: " + e.getMessage());
            }
        });
    }

    private JSObject describe(ContentResolver resolver, Uri uri) {
        JSObject o = new JSObject();
        o.put("uri", uri.toString());
        String name = uri.getLastPathSegment();
        long size = -1;
        try (Cursor c = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                if (!c.isNull(0)) name = c.getString(0);
                if (!c.isNull(1)) size = c.getLong(1);
            }
        } catch (Exception ignored) {}
        o.put("name", name);
        o.put("rel", name);
        o.put("size", size);
        return o;
    }

    private void walk(ContentResolver resolver, Uri tree, String docId, String prefix, JSArray out, int depth) {
        if (depth > 16) return;
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId);
        String[] cols = {
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
        };
        try (Cursor c = resolver.query(children, cols, null, null, null)) {
            if (c == null) return;
            while (c.moveToNext()) {
                String id = c.getString(0);
                String name = c.getString(1);
                String mime = c.getString(2);
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    walk(resolver, tree, id, prefix + name + "/", out, depth + 1);
                } else if (name != null && (AUDIO_EXT.matcher(name).matches() || (mime != null && mime.startsWith("audio/")))) {
                    JSObject o = new JSObject();
                    o.put("uri", DocumentsContract.buildDocumentUriUsingTree(tree, id).toString());
                    o.put("name", name);
                    o.put("rel", prefix + name);
                    o.put("size", c.isNull(3) ? -1 : c.getLong(3));
                    out.put(o);
                }
            }
        }
    }

    /**
     * Copies one picked file into Oto's own storage and returns what the page
     * needs: a duplicate-detection key, the length, and the bytes that hold the tags.
     */
    @PluginMethod
    public void importFile(PluginCall call) {
        String uriString = call.getString("uri");
        String id = call.getString("id", "");
        String name = call.getString("name", "song.mp3");
        if (uriString == null || !id.matches("[A-Za-z0-9-]{8,64}") || !allowedSource(Uri.parse(uriString))) {
            call.reject("Bad request");
            return;
        }
        io.execute(() -> {
            String ext = "mp3";
            int dot = name.lastIndexOf('.');
            if (dot >= 0 && dot < name.length() - 1) ext = name.substring(dot + 1).toLowerCase(Locale.US).replaceAll("[^a-z0-9]", "");
            if (ext.isEmpty() || ext.length() > 5) ext = "mp3";
            File dest = new File(musicDir, id + "." + ext);
            try {
                byte[] head = new byte[HEAD_BYTES];
                int headLen = 0;
                int headWanted = HEAD_BYTES;
                byte[] headBig = null;
                byte[] ring = new byte[HASH_BYTES];
                long total = 0;
                try (
                    InputStream in = getContext().getContentResolver().openInputStream(Uri.parse(uriString));
                    OutputStream out = new FileOutputStream(dest)
                ) {
                    if (in == null) throw new IOException("Can't open file");
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        // Keep the start of the file (and the whole ID3 tag if it's bigger).
                        if (headBig == null && headLen < head.length) {
                            int take = Math.min(n, head.length - headLen);
                            System.arraycopy(buf, 0, head, headLen, take);
                            headLen += take;
                            if (headLen >= 10 && headWanted == HEAD_BYTES) {
                                int tag = id3Size(head);
                                if (tag > HEAD_BYTES) {
                                    headWanted = Math.min(tag, MAX_TAG_BYTES);
                                    headBig = new byte[headWanted];
                                    System.arraycopy(head, 0, headBig, 0, headLen);
                                    int more = Math.min(n - take, headWanted - headLen);
                                    if (more > 0) {
                                        System.arraycopy(buf, take, headBig, headLen, more);
                                        headLen += more;
                                    }
                                }
                            }
                        } else if (headBig != null && headLen < headWanted) {
                            int take = Math.min(n, headWanted - headLen);
                            System.arraycopy(buf, 0, headBig, headLen, take);
                            headLen += take;
                        }
                        // Rolling copy of the last 64 KB.
                        for (int i = 0; i < n; i++) ring[(int) ((total + i) % HASH_BYTES)] = buf[i];
                        total += n;
                    }
                }
                if (total == 0) throw new IOException("Empty file");
                byte[] headBytes = headBig != null ? headBig : head;

                int lastLen = (int) Math.min(total, HASH_BYTES);
                byte[] last = new byte[lastLen];
                for (int i = 0; i < lastLen; i++) last[i] = ring[(int) ((total - lastLen + i) % HASH_BYTES)];

                // Same key as the desktop app: SHA-1 of the first 64 KB + last 64 KB + size.
                MessageDigest sha = MessageDigest.getInstance("SHA-1");
                sha.update(headBytes, 0, (int) Math.min(Math.min(headLen, HASH_BYTES), total));
                sha.update(last);
                sha.update(ByteBuffer.allocate(8).putDouble((double) total).array());
                StringBuilder key = new StringBuilder();
                for (byte b : sha.digest()) key.append(String.format(Locale.US, "%02x", b));

                double duration;
                MediaMetadataRetriever mmr = new MediaMetadataRetriever(); // not AutoCloseable before Android 10
                try {
                    mmr.setDataSource(dest.getPath());
                    String d = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
                    String hasAudio = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO);
                    if (d == null || "no".equals(hasAudio)) throw new IOException("Not playable");
                    duration = Long.parseLong(d) / 1000.0;
                } catch (Exception e) {
                    throw new IOException("Not playable");
                } finally {
                    try {
                        mmr.release();
                    } catch (Exception ignored) {}
                }

                int tailLen = lastLen >= 128 ? 128 : lastLen;
                byte[] tail = new byte[tailLen];
                System.arraycopy(last, lastLen - tailLen, tail, 0, tailLen);

                JSObject o = new JSObject();
                o.put("path", dest.getPath());
                o.put("key", key.toString());
                o.put("size", total);
                o.put("duration", duration);
                o.put("head", Base64.encodeToString(headBytes, 0, headLen, Base64.NO_WRAP));
                o.put("tail", Base64.encodeToString(tail, Base64.NO_WRAP));
                call.resolve(o);
            } catch (Exception e) {
                //noinspection ResultOfMethodCallIgnored
                dest.delete();
                String msg = e.getMessage() != null ? e.getMessage() : e.toString();
                call.reject(msg.contains("ENOSPC") || msg.contains("No space") ? "DISK_FULL" : msg);
            }
        });
    }

    /**
     * Picked documents, or files in the app's own external or cache folder
     * (where the automated tests put songs).
     */
    private boolean allowedSource(Uri uri) {
        if (ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) return true;
        if (!ContentResolver.SCHEME_FILE.equals(uri.getScheme()) || uri.getPath() == null) return false;
        try {
            String path = new File(uri.getPath()).getCanonicalPath();
            for (File dir : new File[] { getContext().getExternalFilesDir(null), getContext().getCacheDir() }) {
                if (dir != null && path.startsWith(dir.getCanonicalPath() + File.separator)) return true;
            }
        } catch (IOException ignored) {}
        return false;
    }

    /** Total size of an ID3v2 tag from its header, or 0. */
    private static int id3Size(byte[] h) {
        if (h[0] != 'I' || h[1] != 'D' || h[2] != '3') return 0;
        int size = ((h[6] & 0x7f) << 21) | ((h[7] & 0x7f) << 14) | ((h[8] & 0x7f) << 7) | (h[9] & 0x7f);
        return 10 + size + ((h[5] & 0x10) != 0 ? 10 : 0);
    }

    /** Saves a song's cover art for the notification and lock screen. */
    @PluginMethod
    public void saveCover(PluginCall call) {
        String id = call.getString("id", "");
        String data = call.getString("data");
        if (!id.matches("c[0-9a-f]{40}") || data == null) {
            call.reject("Bad request");
            return;
        }
        io.execute(() -> {
            File f = new File(coverDir, id + ".jpg");
            try (OutputStream out = new FileOutputStream(f)) {
                out.write(Base64.decode(data, Base64.DEFAULT));
                JSObject o = new JSObject();
                o.put("path", f.getPath());
                call.resolve(o);
            } catch (Exception e) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
                call.reject("Couldn't save cover");
            }
        });
    }

    @PluginMethod
    public void deleteFiles(PluginCall call) {
        JSArray paths = call.getArray("paths", new JSArray());
        io.execute(() -> {
            int deleted = 0;
            for (int i = 0; i < paths.length(); i++) {
                try {
                    if (libraryFile(paths.getString(i)).delete()) deleted++;
                } catch (Exception ignored) {}
            }
            JSObject o = new JSObject();
            o.put("deleted", deleted);
            call.resolve(o);
        });
    }

    /** Files in storage, so the page can clean up after an interrupted import. */
    @PluginMethod
    public void listFiles(PluginCall call) {
        JSArray out = new JSArray();
        for (File dir : new File[] { musicDir, coverDir }) {
            File[] files = dir.listFiles();
            if (files != null) for (File f : files) out.put(f.getPath());
        }
        JSObject o = new JSObject();
        o.put("paths", out);
        o.put("free", musicDir.getUsableSpace());
        call.resolve(o);
    }

    // ------------------------------------------------------------------ app

    /** Back on the home screen of the app: send it to the background (music keeps playing). */
    @PluginMethod
    public void minimize(PluginCall call) {
        main.post(() -> {
            getActivity().moveTaskToBack(true);
            call.resolve();
        });
    }

    // ------------------------------------------------------------ even out volume

    /** Saves the "Even out volume" settings; the player picks them up within one buffer. */
    @PluginMethod
    public void setLeveler(PluginCall call) {
        Leveler.Settings d = Leveler.Settings.DEFAULT;
        Leveler.Settings s = new Leveler.Settings(
            Boolean.TRUE.equals(call.getBoolean("on", d.on)),
            call.getDouble("threshold", d.threshold),
            call.getDouble("ratio", d.ratio),
            call.getDouble("attack", d.attack),
            call.getDouble("release", d.release),
            call.getDouble("boost", d.boost),
            call.getDouble("match", d.match),
            call.getDouble("target", d.target));
        LevelerState.save(getContext(), s);
        call.resolve(levelerState());
    }

    /**
     * Measures a song file's loudness for "Between songs": { lufs } (null if it's silent).
     * Decoding a whole song takes a moment, so this runs on its own background thread.
     */
    @PluginMethod
    public void measureLoudness(PluginCall call) {
        String path = call.getString("path", "");
        measurer.execute(() -> {
            try {
                File file = libraryFile(path);
                double lufs = SongLoudness.measure(file);
                if (!Double.isNaN(lufs)) lufs = Math.round(lufs * 100) / 100.0; // as the app stores it
                LevelerState.setLoudness(file.getAbsolutePath(), lufs);
                JSObject o = new JSObject();
                o.put("lufs", Double.isNaN(lufs) ? JSONObject.NULL : lufs);
                call.resolve(o);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Couldn't measure this song" : e.getMessage());
            }
        });
    }

    /** The settings in use and the latest readings, for the meter in Settings. */
    @PluginMethod
    public void getLeveler(PluginCall call) {
        LevelerState.load(getContext());
        call.resolve(levelerState());
    }

    private static JSObject levelerState() {
        Leveler.Settings s = LevelerState.settings();
        JSObject settings = new JSObject();
        settings.put("on", s.on);
        settings.put("threshold", s.threshold);
        settings.put("ratio", s.ratio);
        settings.put("attack", s.attack);
        settings.put("release", s.release);
        settings.put("boost", s.boost);
        settings.put("match", s.match);
        settings.put("target", s.target);
        JSObject stats = new JSObject();
        stats.put("reduction", LevelerState.reduction);
        stats.put("song", LevelerState.song);
        stats.put("inLevel", LevelerState.inLevel);
        stats.put("outLevel", LevelerState.outLevel);
        stats.put("frames", LevelerState.frames);
        stats.put("age", LevelerState.updatedAt == 0 ? -1 : android.os.SystemClock.uptimeMillis() - LevelerState.updatedAt);
        JSObject out = new JSObject();
        out.put("settings", settings);
        out.put("stats", stats);
        return out;
    }
}
