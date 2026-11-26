package app.connection.terminal;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

/** Serves only the verified in-app update APK from private app cache to the system installer. */
public final class ApkUpdateProvider extends ContentProvider {
    static final String AUTHORITY = "app.connection.terminal.updateprovider";
    static final String APK_PATH = "/update.apk";

    @Override
    public boolean onCreate() {
        return true;
    }

    private File apkFile(Uri uri) throws FileNotFoundException {
        if (uri == null || !APK_PATH.equals(uri.getPath()) || getContext() == null) {
            throw new FileNotFoundException("Invalid update URI");
        }
        File file = new File(new File(getContext().getCacheDir(), "updates"), "update.apk");
        if (!file.isFile()) throw new FileNotFoundException("Update APK not found");
        return file;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new SecurityException("Read-only provider");
        return ParcelFileDescriptor.open(apkFile(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public String getType(Uri uri) {
        return APK_PATH.equals(uri == null ? null : uri.getPath())
                ? "application/vnd.android.package-archive"
                : null;
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        try {
            File file = apkFile(uri);
            String[] cols = projection != null && projection.length > 0
                    ? projection
                    : new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
            MatrixCursor cursor = new MatrixCursor(cols, 1);
            Object[] row = new Object[cols.length];
            for (int i = 0; i < cols.length; i++) {
                if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = "Connection-update.apk";
                else if (OpenableColumns.SIZE.equals(cols[i])) row[i] = file.length();
            }
            cursor.addRow(row);
            return cursor;
        } catch (FileNotFoundException e) {
            return new MatrixCursor(new String[0], 0);
        }
    }

    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String selection, String[] selectionArgs) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) { throw new UnsupportedOperationException(); }
}
