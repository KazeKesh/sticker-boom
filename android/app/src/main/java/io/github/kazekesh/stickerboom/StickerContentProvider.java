package io.github.kazekesh.stickerboom;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.UriMatcher;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;

import java.io.File;
import java.io.FileNotFoundException;
import java.util.Collections;
import java.util.List;

/**
 * Proveedor que WhatsApp consulta para leer los paquetes de stickers
 * (contrato oficial de "WhatsApp Stickers" para Android).
 */
public class StickerContentProvider extends ContentProvider {

    private static final int METADATA = 1;
    private static final int METADATA_ONE = 2;
    private static final int STICKERS = 3;
    private static final int ASSET = 4;

    private static final String[] PACK_COLUMNS = {
            "sticker_pack_identifier",
            "sticker_pack_name",
            "sticker_pack_publisher",
            "sticker_pack_icon",
            "android_play_store_link",
            "ios_app_download_link",
            "sticker_pack_publisher_email",
            "sticker_pack_publisher_website",
            "sticker_pack_privacy_policy_website",
            "sticker_pack_license_agreement_website",
            "image_data_version",
            "whatsapp_will_not_cache_stickers",
            "animated_sticker_pack",
    };

    private static final String[] STICKER_COLUMNS = {
            "sticker_file_name",
            "sticker_emoji",
            "sticker_accessibility_text",
    };

    private UriMatcher matcher;
    private String authority;

    public static String authority(Context c) {
        return c.getPackageName() + ".stickercontentprovider";
    }

    @Override
    public boolean onCreate() {
        authority = authority(getContext());
        matcher = new UriMatcher(UriMatcher.NO_MATCH);
        matcher.addURI(authority, "metadata", METADATA);
        matcher.addURI(authority, "metadata/*", METADATA_ONE);
        matcher.addURI(authority, "stickers/*", STICKERS);
        matcher.addURI(authority, "stickers_asset/*/*", ASSET);
        return true;
    }

    private StickerStore store() {
        return StickerStore.get(getContext());
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        int code = matcher.match(uri);
        if (code == METADATA) {
            return packCursor(uri, store().packs());
        } else if (code == METADATA_ONE) {
            StickerStore.Pack p = store().find(uri.getLastPathSegment());
            return packCursor(uri, p == null ? Collections.<StickerStore.Pack>emptyList() : Collections.singletonList(p));
        } else if (code == STICKERS) {
            MatrixCursor c = new MatrixCursor(STICKER_COLUMNS);
            StickerStore.Pack p = store().find(uri.getLastPathSegment());
            if (p != null) {
                for (String[] row : store().rows(p)) c.addRow(new Object[]{row[0], row[1], "Sticker de StickerBoom"});
            }
            c.setNotificationUri(getContext().getContentResolver(), uri);
            return c;
        }
        throw new IllegalArgumentException("URI desconocida: " + uri);
    }

    private Cursor packCursor(Uri uri, List<StickerStore.Pack> list) {
        MatrixCursor c = new MatrixCursor(PACK_COLUMNS);
        for (StickerStore.Pack p : list) {
            if (p.stickers.isEmpty()) continue;
            c.addRow(new Object[]{
                    p.id,
                    p.name,
                    "StickerBoom",
                    StickerStore.TRAY,
                    "",
                    "",
                    "",
                    "https://kazekesh.github.io/sticker-boom/",
                    "",
                    "",
                    String.valueOf(p.version),
                    0,
                    1,
            });
        }
        c.setNotificationUri(getContext().getContentResolver(), uri);
        return c;
    }

    @Override
    public AssetFileDescriptor openAssetFile(Uri uri, String mode) throws FileNotFoundException {
        if (matcher.match(uri) != ASSET) throw new FileNotFoundException(uri.toString());
        List<String> seg = uri.getPathSegments();
        if (seg.size() != 3) throw new FileNotFoundException(uri.toString());
        StickerStore.Pack p = store().find(seg.get(1));
        if (p == null) throw new FileNotFoundException(uri.toString());
        String name = seg.get(2);
        File f = StickerStore.TRAY.equals(name) ? new File(store().dir(p), StickerStore.TRAY) : store().resolve(p, name);
        if (f == null || !f.exists()) throw new FileNotFoundException(uri.toString());
        ParcelFileDescriptor pfd = ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
        return new AssetFileDescriptor(pfd, 0, AssetFileDescriptor.UNKNOWN_LENGTH);
    }

    @Override
    public String getType(Uri uri) {
        switch (matcher.match(uri)) {
            case METADATA:
                return "vnd.android.cursor.dir/vnd." + authority + ".metadata";
            case METADATA_ONE:
                return "vnd.android.cursor.item/vnd." + authority + ".metadata";
            case STICKERS:
                return "vnd.android.cursor.dir/vnd." + authority + ".stickers";
            case ASSET:
                return uri.getLastPathSegment().endsWith(".png") ? "image/png" : "image/webp";
            default:
                return null;
        }
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException();
    }
}
