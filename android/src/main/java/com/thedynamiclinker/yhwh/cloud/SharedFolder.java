package com.thedynamiclinker.yhwh.cloud;

import android.content.ContentResolver;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** Use a persisted folder grant. Query metadata once per directory, failing on incomplete listings. */
final class SharedFolder implements BoxFiles.Entry {
    private static final String[] COLUMNS = {
        Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE,
        Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED
    };
    private final ContentResolver resolver;
    private final Uri uri;
    private final String name;
    private final boolean directory;
    private final long size, modified;

    private SharedFolder(ContentResolver resolver, Uri uri, String name, boolean directory, long size, long modified) {
        this.resolver = resolver;
        this.uri = uri;
        this.name = name;
        this.directory = directory;
        this.size = size;
        this.modified = modified;
    }

    static SharedFolder root(ContentResolver resolver, Uri grant) throws IOException {
        Uri uri = DocumentsContract.buildDocumentUriUsingTree(grant, DocumentsContract.getTreeDocumentId(grant));
        try (var rows = resolver.query(uri, COLUMNS, null, null, null)) {
            if (rows == null || !rows.moveToFirst() || !Document.MIME_TYPE_DIR.equals(rows.getString(2)))
                throw new IOException("Choose the local folder again");
            return new SharedFolder(resolver, uri, rows.getString(1), true, 0, 0);
        }
    }

    public String name() { return name; }
    public boolean directory() { return directory; }
    public long size() { return size; }
    public long modified() { return modified; }

    public List<BoxFiles.Entry> children() throws IOException {
        var files = new ArrayList<BoxFiles.Entry>();
        Uri listing = DocumentsContract.buildChildDocumentsUriUsingTree(uri, DocumentsContract.getDocumentId(uri));
        try (var rows = resolver.query(listing, COLUMNS, null, null, null)) {
            if (rows == null || rows.getExtras().getBoolean(DocumentsContract.EXTRA_LOADING)
                    || rows.getExtras().containsKey(DocumentsContract.EXTRA_ERROR))
                throw new IOException("Folder unavailable. Try again shortly.");
            while (rows.moveToNext()) {
                Uri child = DocumentsContract.buildDocumentUriUsingTree(uri, rows.getString(0));
                boolean folder = Document.MIME_TYPE_DIR.equals(rows.getString(2));
                if (!folder && (rows.isNull(3) || rows.isNull(4)))
                    throw new IOException("Choose a device folder with file sizes and dates");
                files.add(new SharedFolder(resolver, child, rows.getString(1), folder, rows.getLong(3), rows.getLong(4)));
            }
        }
        return files;
    }

    public SharedFolder child(String name) throws IOException {
        for (var entry : children()) if (name.equals(entry.name())) return (SharedFolder) entry;
        return null;
    }

    private Uri create(String name, String type) throws IOException {
        Uri result = DocumentsContract.createDocument(resolver, uri, type, name);
        if (result == null) throw new IOException("Unable to create " + name);
        return result;
    }

    public SharedFolder mkdir(String name) throws IOException {
        Uri created = create(name, Document.MIME_TYPE_DIR);
        var folder = child(name);
        if (folder != null && folder.directory && folder.uri.equals(created)) return folder;
        throw new IOException("Folder provider changed the name " + name);
    }

    public InputStream open() throws IOException {
        InputStream input = resolver.openInputStream(uri);
        if (input == null) throw new IOException("Cannot read " + name);
        return input;
    }

    private Uri rename(Uri source, String name) throws IOException {
        Uri result = DocumentsContract.renameDocument(resolver, source, name);
        if (result == null) throw new IOException("Folder provider cannot rename files");
        return result;
    }

    public void replace(String name, InputStream data) throws IOException {
        // SAF has no atomic replace. Finish the new file before moving the old one aside.
        Uri temp = create(".saving-" + UUID.randomUUID(), "application/octet-stream");
        Uri backup = null;
        try {
            try (var out = resolver.openOutputStream(temp, "wt")) {
                if (out == null) throw new IOException("Cannot save " + name);
                BoxFiles.copy(data, out);
            }
            SharedFolder old = child(name);
            if (old != null) {
                if (old.directory) throw new IOException("A folder has this name");
                backup = rename(old.uri, ".backup-" + UUID.randomUUID());
            }
            Uri written = rename(temp, name);
            temp = null;
            SharedFolder result = child(name);
            if (result == null || !result.uri.equals(written)) throw new IOException("Cannot confirm " + name);
        } catch (IOException | RuntimeException error) {
            if (backup != null && child(name) == null) rename(backup, name);
            throw error;
        } finally {
            if (temp != null) DocumentsContract.deleteDocument(resolver, temp);
        }
        if (backup != null) DocumentsContract.deleteDocument(resolver, backup);
    }

    public void delete() throws IOException {
        if (!DocumentsContract.deleteDocument(resolver, uri)) throw new IOException("Cannot remove " + name);
    }
}
