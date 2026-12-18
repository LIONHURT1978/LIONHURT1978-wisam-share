package com.wisam.share;

import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.webkit.JavascriptInterface;
import java.io.OutputStream;
import java.util.concurrent.ConcurrentHashMap;
import java.util.Map;
import android.util.Base64;

public class GalleryBridge {
    private final Context context;
    private final Map<String, OutputStream> streams = new ConcurrentHashMap<>();
    public GalleryBridge(Context context) { this.context = context.getApplicationContext(); }

    @JavascriptInterface
    public synchronized String begin(String rawName, String rawMime) {
        try {
            if (Build.VERSION.SDK_INT < 29) return "ERROR:Android 10 أو أحدث مطلوب للحفظ الآمن";
            String name = rawName == null ? "received-file" : rawName.replaceAll("[\\\\/:*?\\\"<>|]", "_");
            if (name.isEmpty()) name = "received-file";
            String mime = rawMime == null || rawMime.isEmpty() ? "application/octet-stream" : rawMime;
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            Uri collection;
            if (mime.startsWith("image/")) {
                collection = MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/WISAM SHARE");
            } else if (mime.startsWith("video/")) {
                collection = MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/WISAM SHARE");
            } else {
                collection = MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/WISAM SHARE");
            }
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
            Uri uri = context.getContentResolver().insert(collection, values);
            if (uri == null) return "ERROR:تعذر إنشاء الملف في مساحة التخزين";
            OutputStream out = context.getContentResolver().openOutputStream(uri, "w");
            if (out == null) { context.getContentResolver().delete(uri, null, null); return "ERROR:تعذر فتح الملف للكتابة"; }
            streams.put(uri.toString(), out);
            return uri.toString();
        } catch (Exception e) { return "ERROR:" + e.getMessage(); }
    }

    @JavascriptInterface
    public synchronized String append(String id, String base64) {
        try {
            OutputStream out = streams.get(id);
            if (out == null) return "ERROR:ملف الاستلام غير موجود";
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            out.write(bytes);
            return "OK";
        } catch (Exception e) { return "ERROR:" + e.getMessage(); }
    }

    @JavascriptInterface
    public synchronized String finish(String id) {
        try {
            OutputStream out = streams.remove(id);
            if (out == null) return "ERROR:ملف الاستلام غير موجود";
            out.flush(); out.close();
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.IS_PENDING, 0);
            context.getContentResolver().update(Uri.parse(id), values, null, null);
            return "OK";
        } catch (Exception e) { return "ERROR:" + e.getMessage(); }
    }
}
