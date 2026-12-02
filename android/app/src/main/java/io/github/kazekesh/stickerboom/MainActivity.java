package io.github.kazekesh.stickerboom;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.File;
import java.io.OutputStream;

public class MainActivity extends Activity {

    private static final String HOME = "https://kazekesh.github.io/sticker-boom/";
    private static final int REQ_FILE = 1;
    private static final int REQ_ADD = 200;

    private WebView web;
    private ValueCallback<Uri[]> fileCallback;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(0xFF0F0D1A);
        getWindow().setNavigationBarColor(0xFF0F0D1A);

        web = new WebView(this);
        web.setBackgroundColor(0xFF0F0D1A);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);

        web.addJavascriptInterface(new Bridge(), "StickerBoomApp");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                String url = req.getUrl().toString();
                if (url.startsWith(HOME)) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, req.getUrl()));
                } catch (Exception ignored) {
                }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
                pick.addCategory(Intent.CATEGORY_OPENABLE);
                pick.setType("video/*");
                Intent chooser = Intent.createChooser(pick, "Elige o graba un video");
                chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{new Intent(MediaStore.ACTION_VIDEO_CAPTURE)});
                try {
                    startActivityForResult(chooser, REQ_FILE);
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });

        if (state != null) web.restoreState(state);
        else web.loadUrl(HOME);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_FILE) {
            if (fileCallback == null) return;
            Uri[] result = null;
            if (res == RESULT_OK && data != null) {
                if (data.getData() != null) {
                    result = new Uri[]{data.getData()};
                } else if (data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                    result = new Uri[]{data.getClipData().getItemAt(0).getUri()};
                }
            }
            fileCallback.onReceiveValue(result);
            fileCallback = null;
        } else if (req == REQ_ADD) {
            JSONObject o = new JSONObject();
            try {
                if (res == RESULT_OK) {
                    o.put("ok", true);
                } else {
                    String err = data != null ? data.getStringExtra("validation_error") : null;
                    o.put("ok", false);
                    o.put("error", err != null ? err : "cancelled");
                }
                o.put("total", StickerStore.get(this).total());
            } catch (Exception ignored) {
            }
            sendToWeb(o);
        }
    }

    private void sendToWeb(JSONObject o) {
        web.evaluateJavascript("window.__sbAppResult && window.__sbAppResult(" + o + ")", null);
    }

    private void addToWhatsApp(StickerStore.Pack p) {
        Intent i = new Intent("com.whatsapp.intent.action.ENABLE_STICKER_PACK");
        i.putExtra("sticker_pack_id", p.id);
        i.putExtra("sticker_pack_authority", StickerContentProvider.authority(this));
        i.putExtra("sticker_pack_name", p.name);
        try {
            startActivityForResult(i, REQ_ADD);
        } catch (ActivityNotFoundException e) {
            JSONObject o = new JSONObject();
            try {
                o.put("ok", false);
                o.put("error", "WhatsApp no está instalado");
            } catch (Exception ignored) {
            }
            sendToWeb(o);
        }
    }

    /** Funciones disponibles para la web como window.StickerBoomApp */
    private class Bridge {
        @JavascriptInterface
        public String info() {
            StickerStore st = StickerStore.get(MainActivity.this);
            return "{\"stickers\":" + st.total() + ",\"packs\":" + st.packs().size() + "}";
        }

        @JavascriptInterface
        public void addToWhatsApp(String webpB64, String trayB64, String emojis) {
            new Thread(() -> {
                try {
                    byte[] webp = Base64.decode(webpB64, Base64.DEFAULT);
                    byte[] tray = trayB64 == null ? null : Base64.decode(trayB64, Base64.DEFAULT);
                    StickerStore.Pack p = StickerStore.get(MainActivity.this).add(webp, tray, emojis);
                    runOnUiThread(() -> MainActivity.this.addToWhatsApp(p));
                } catch (Exception e) {
                    final JSONObject o = new JSONObject();
                    try {
                        o.put("ok", false);
                        o.put("error", String.valueOf(e.getMessage()));
                    } catch (Exception ignored) {
                    }
                    runOnUiThread(() -> sendToWeb(o));
                }
            }).start();
        }

        @JavascriptInterface
        public void share(String b64, String mime, String name) {
            new Thread(() -> {
                try {
                    File dir = new File(getCacheDir(), "share");
                    //noinspection ResultOfMethodCallIgnored
                    dir.mkdirs();
                    File f = new File(dir, name.replaceAll("[^A-Za-z0-9._-]", "_"));
                    StickerStore.write(f, Base64.decode(b64, Base64.DEFAULT));
                    Uri uri = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".files", f);
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.setType(mime);
                    send.putExtra(Intent.EXTRA_STREAM, uri);
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    runOnUiThread(() -> startActivity(Intent.createChooser(send, "Compartir")));
                } catch (Exception e) {
                    runOnUiThread(() -> Toast.makeText(MainActivity.this, "No se pudo compartir", Toast.LENGTH_SHORT).show());
                }
            }).start();
        }

        @JavascriptInterface
        public void save(String b64, String mime, String name) {
            new Thread(() -> {
                String msg;
                try {
                    byte[] data = Base64.decode(b64, Base64.DEFAULT);
                    if (Build.VERSION.SDK_INT >= 29) {
                        boolean isVideo = mime.startsWith("video/");
                        ContentValues v = new ContentValues();
                        v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                        v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                        v.put(MediaStore.MediaColumns.RELATIVE_PATH,
                                (isVideo ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES) + "/StickerBoom");
                        Uri col = isVideo ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
                        Uri uri = getContentResolver().insert(col, v);
                        if (uri == null) throw new Exception("insert");
                        try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                            if (out == null) throw new Exception("stream");
                            out.write(data);
                        }
                        msg = "Guardado en la galería (StickerBoom)";
                    } else {
                        File dir = new File(getExternalFilesDir(null), "StickerBoom");
                        //noinspection ResultOfMethodCallIgnored
                        dir.mkdirs();
                        StickerStore.write(new File(dir, name), data);
                        msg = "Guardado en " + dir.getAbsolutePath();
                    }
                } catch (Exception e) {
                    msg = "No se pudo guardar";
                }
                final String m = msg;
                runOnUiThread(() -> Toast.makeText(MainActivity.this, m, Toast.LENGTH_LONG).show());
            }).start();
        }
    }
}
