package io.github.kazekesh.stickerboom;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/** Guarda los stickers en la memoria interna de la app, agrupados en paquetes de hasta 30. */
public class StickerStore {
    public static final int MAX_PER_PACK = 30;
    public static final int MIN_PER_PACK = 3; // mínimo que exige WhatsApp
    public static final String TRAY = "tray.png";

    public static class Sticker {
        public String file;
        public String emojis;
    }

    public static class Pack {
        public String id;
        public String name;
        public int version;
        public final List<Sticker> stickers = new ArrayList<>();
    }

    private static StickerStore instance;

    public static synchronized StickerStore get(Context c) {
        if (instance == null) instance = new StickerStore(c.getApplicationContext());
        return instance;
    }

    private final File root;
    private final File index;
    private final List<Pack> packs = new ArrayList<>();

    private StickerStore(Context c) {
        root = new File(c.getFilesDir(), "packs");
        //noinspection ResultOfMethodCallIgnored
        root.mkdirs();
        index = new File(root, "index.json");
        load();
    }

    private synchronized void load() {
        packs.clear();
        if (!index.exists()) return;
        try {
            JSONArray arr = new JSONObject(new String(readAll(index), StandardCharsets.UTF_8)).getJSONArray("packs");
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                Pack p = new Pack();
                p.id = o.getString("id");
                p.name = o.getString("name");
                p.version = o.optInt("version", 1);
                JSONArray st = o.getJSONArray("stickers");
                for (int j = 0; j < st.length(); j++) {
                    JSONObject so = st.getJSONObject(j);
                    Sticker s = new Sticker();
                    s.file = so.getString("file");
                    s.emojis = so.optString("emojis", "😀");
                    p.stickers.add(s);
                }
                packs.add(p);
            }
        } catch (Exception ignored) {
        }
    }

    private synchronized void save() throws Exception {
        JSONArray arr = new JSONArray();
        for (Pack p : packs) {
            JSONObject o = new JSONObject();
            o.put("id", p.id);
            o.put("name", p.name);
            o.put("version", p.version);
            JSONArray st = new JSONArray();
            for (Sticker s : p.stickers) {
                JSONObject so = new JSONObject();
                so.put("file", s.file);
                so.put("emojis", s.emojis);
                st.put(so);
            }
            o.put("stickers", st);
            arr.put(o);
        }
        File tmp = new File(root, "index.json.tmp");
        write(tmp, new JSONObject().put("packs", arr).toString().getBytes(StandardCharsets.UTF_8));
        if (!tmp.renameTo(index)) {
            write(index, readAll(tmp));
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }

    public synchronized List<Pack> packs() {
        return new ArrayList<>(packs);
    }

    public synchronized Pack find(String id) {
        for (Pack p : packs) if (p.id.equals(id)) return p;
        return null;
    }

    public File dir(Pack p) {
        return new File(root, p.id);
    }

    public synchronized Pack add(byte[] webp, byte[] tray, String emojis) throws Exception {
        Pack p = packs.isEmpty() ? null : packs.get(packs.size() - 1);
        if (p == null || p.stickers.size() >= MAX_PER_PACK) {
            p = new Pack();
            int n = packs.size() + 1;
            p.id = "stickerboom_" + n;
            p.name = "StickerBoom " + n;
            p.version = 0;
            packs.add(p);
        }
        File d = dir(p);
        //noinspection ResultOfMethodCallIgnored
        d.mkdirs();
        Sticker s = new Sticker();
        s.file = "s" + System.currentTimeMillis() + ".webp";
        s.emojis = (emojis == null || emojis.trim().isEmpty()) ? "😀" : emojis.trim();
        write(new File(d, s.file), webp);
        File trayFile = new File(d, TRAY);
        if (tray != null && tray.length > 0 && !trayFile.exists()) write(trayFile, tray);
        p.stickers.add(s);
        p.version++;
        save();
        return p;
    }

    /** Filas visibles para WhatsApp: si hay menos de 3, se repiten para cumplir el mínimo. */
    public synchronized List<String[]> rows(Pack p) {
        List<String[]> r = new ArrayList<>();
        for (Sticker s : p.stickers) r.add(new String[]{s.file, s.emojis});
        int i = 0;
        while (r.size() < MIN_PER_PACK && !p.stickers.isEmpty()) {
            Sticker s = p.stickers.get(i % p.stickers.size());
            r.add(new String[]{"dup" + r.size() + "_" + s.file, s.emojis});
            i++;
        }
        return r;
    }

    public File resolve(Pack p, String name) {
        if (name == null || name.contains("/") || name.contains("..")) return null;
        if (name.startsWith("dup")) {
            int u = name.indexOf('_');
            if (u > 0) name = name.substring(u + 1);
        }
        return new File(dir(p), name);
    }

    public synchronized int total() {
        int n = 0;
        for (Pack p : packs) n += p.stickers.size();
        return n;
    }

    static void write(File f, byte[] data) throws Exception {
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(data);
        }
    }

    static byte[] readAll(File f) throws Exception {
        try (InputStream in = new FileInputStream(f)) {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            return bo.toByteArray();
        }
    }
}
