package com.juandi.jarvis;

import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.util.AtomicFile;
import android.util.Base64;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Comparator;
import java.util.UUID;

/** Private drafts that survive network failures and app restarts. */
final class SharedCaptures {
    private static final int MAX_IMAGE_BYTES = 2_000_000;
    private final Context context;
    private final File directory;

    SharedCaptures(Context context) {
        this.context = context;
        this.directory = new File(context.getFilesDir(), "shared-captures");
    }

    void add(Intent intent) throws Exception {
        File[] files = drafts();
        if (files.length >= 10) throw new IOException("Revisa primero las capturas pendientes.");
        if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException();
        String type = intent.getType();
        CharSequence value = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        String text = value == null ? "" : value.toString().trim();
        if (text.length() > 3800) throw new IOException("El texto compartido supera los 3800 caracteres.");
        String image = type != null && type.startsWith("image/") ? readImage(intent) : "";
        if (text.isEmpty() && image.isEmpty()) throw new IOException("No encontré contenido para guardar.");
        String id = UUID.randomUUID().toString().replace("-", "");
        JSONObject draft = new JSONObject().put("request_id", id).put("text", text).put("image", image);
        AtomicFile target = draftFile(id);
        FileOutputStream output = target.startWrite();
        try {
            output.write(draft.toString().getBytes(StandardCharsets.UTF_8));
            target.finishWrite(output);
        } catch (IOException error) {
            target.failWrite(output);
            throw error;
        }
    }

    boolean pending() {
        return drafts().length > 0;
    }

    String next() throws IOException {
        File[] files = drafts();
        Arrays.sort(files, Comparator.comparingLong(File::lastModified));
        return files.length == 0 ? "null" : new String(new AtomicFile(files[0]).readFully(), StandardCharsets.UTF_8);
    }

    void remove(String id) {
        if (id != null && id.matches("[a-f0-9]{32}")) draftFile(id).delete();
    }

    private File[] drafts() {
        File[] files = directory.listFiles((folder, name) -> name.matches("[a-f0-9]{32}\\.json"));
        return files == null ? new File[0] : files;
    }

    private AtomicFile draftFile(String id) {
        return new AtomicFile(new File(directory, id + ".json"));
    }

    private String readImage(Intent intent) throws IOException {
        Uri uri = Build.VERSION.SDK_INT >= 33
                ? intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class)
                : (Uri) intent.getParcelableExtra(Intent.EXTRA_STREAM);
        if (uri == null || !"content".equals(uri.getScheme())) throw new IOException("La imagen no está disponible.");
        BitmapFactory.Options size = new BitmapFactory.Options();
        size.inJustDecodeBounds = true;
        try (InputStream input = context.getContentResolver().openInputStream(uri)) {
            BitmapFactory.decodeStream(input, null, size);
        }
        if (size.outWidth <= 0 || size.outHeight <= 0 || size.outWidth > 30000 || size.outHeight > 30000) {
            throw new IOException("No pude leer la imagen.");
        }
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inSampleSize = 1;
        while (Math.max(size.outWidth, size.outHeight) / options.inSampleSize > 2048) options.inSampleSize *= 2;
        try (InputStream input = context.getContentResolver().openInputStream(uri)) {
            Bitmap bitmap = BitmapFactory.decodeStream(input, null, options);
            if (bitmap == null) throw new IOException("No pude leer la imagen.");
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            try {
                bitmap.compress(Bitmap.CompressFormat.JPEG, 90, output);
                if (output.size() > MAX_IMAGE_BYTES) {
                    output.reset();
                    bitmap.compress(Bitmap.CompressFormat.JPEG, 72, output);
                }
            } finally {
                bitmap.recycle();
            }
            if (output.size() == 0 || output.size() > MAX_IMAGE_BYTES) throw new IOException("La imagen supera el límite de 2 MB.");
            return Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP);
        }
    }
}
