package com.korsa.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "DirectoryPicker")
public class DirectoryPickerPlugin extends Plugin {

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void pickDirectory(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "handleDirectoryPicked");
    }

    @PluginMethod
    public void cleanupBatch(PluginCall call) {
        String batchId = call.getString("batchId");
        if (batchId != null && !batchId.isEmpty()) {
            File dir = new File(getContext().getCacheDir(), "picked_dir_" + batchId.replaceAll("[^a-zA-Z0-9_-]", ""));
            deleteRecursively(dir);
        }
        call.resolve();
    }

    @ActivityCallback
    private void handleDirectoryPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.reject("ABORTED");
            return;
        }

        Uri treeUri = result.getData().getData();
        executor.execute(() -> {
            try {
                ContentResolver resolver = getContext().getContentResolver();
                cleanupOldBatches();

                String batchId = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
                File batchDir = new File(getContext().getCacheDir(), "picked_dir_" + batchId);
                if (!batchDir.exists() && !batchDir.mkdirs()) {
                    call.reject("Could not create temporary cache directory");
                    return;
                }

                String rootDocId = DocumentsContract.getTreeDocumentId(treeUri);
                Uri rootDocUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, rootDocId);
                String folderName = queryDisplayName(resolver, rootDocUri);
                if (folderName == null || folderName.trim().isEmpty()) {
                    folderName = "Mobile Course";
                }

                JSArray filesArray = new JSArray();
                walkDocumentTree(resolver, treeUri, rootDocId, "", batchDir, filesArray);

                JSObject out = new JSObject();
                out.put("batchId", batchId);
                out.put("folderName", folderName);
                out.put("files", filesArray);
                call.resolve(out);
            } catch (Exception e) {
                call.reject("Failed to read selected folder: " + e.getMessage(), e);
            }
        });
    }

    private void walkDocumentTree(
            ContentResolver resolver,
            Uri treeUri,
            String parentDocId,
            String prefix,
            File batchDir,
            JSArray outFiles
    ) throws Exception {
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId);
        String[] projection = new String[] {
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE
        };

        try (Cursor cursor = resolver.query(childrenUri, projection, null, null, null)) {
            if (cursor == null) return;
            int idCol = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DOCUMENT_ID);
            int nameCol = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DISPLAY_NAME);
            int mimeCol = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_MIME_TYPE);
            int sizeCol = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_SIZE);

            while (cursor.moveToNext()) {
                String docId = cursor.getString(idCol);
                String name = cursor.getString(nameCol);
                String mime = cursor.getString(mimeCol);
                long size = cursor.isNull(sizeCol) ? 0L : cursor.getLong(sizeCol);

                if (name == null || name.isEmpty() || name.startsWith(".")) continue;
                String safeName = name.replace("/", "_").replace("\\", "_");
                String relPath = prefix.isEmpty() ? safeName : prefix + "/" + safeName;

                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    walkDocumentTree(resolver, treeUri, docId, relPath, batchDir, outFiles);
                } else {
                    Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                    File outFile = new File(batchDir, relPath);
                    File parent = outFile.getParentFile();
                    if (parent != null && !parent.exists()) {
                        parent.mkdirs();
                    }

                    long copiedBytes = 0L;
                    try (InputStream in = resolver.openInputStream(docUri);
                         FileOutputStream out = new FileOutputStream(outFile)) {
                        if (in == null) continue;
                        byte[] buf = new byte[32768];
                        int len;
                        while ((len = in.read(buf)) != -1) {
                            out.write(buf, 0, len);
                            copiedBytes += len;
                        }
                    }

                    JSObject fileObj = new JSObject();
                    fileObj.put("relPath", relPath);
                    fileObj.put("name", safeName);
                    fileObj.put("mimeType", mime != null ? mime : "application/octet-stream");
                    fileObj.put("sizeBytes", copiedBytes > 0 ? copiedBytes : size);
                    fileObj.put("filePath", outFile.getAbsolutePath());
                    outFiles.put(fileObj);
                }
            }
        }
    }

    private String queryDisplayName(ContentResolver resolver, Uri docUri) {
        String[] projection = new String[] { DocumentsContract.Document.COLUMN_DISPLAY_NAME };
        try (Cursor cursor = resolver.query(docUri, projection, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                return cursor.getString(0);
            }
        } catch (Exception ignored) {}
        return null;
    }

    private void cleanupOldBatches() {
        File cacheDir = getContext().getCacheDir();
        File[] children = cacheDir.listFiles();
        if (children == null) return;
        for (File child : children) {
            if (child.isDirectory() && child.getName().startsWith("picked_dir_")) {
                deleteRecursively(child);
            }
        }
    }

    private void deleteRecursively(File target) {
        if (target == null || !target.exists()) return;
        if (target.isDirectory()) {
            File[] children = target.listFiles();
            if (children != null) {
                for (File c : children) {
                    deleteRecursively(c);
                }
            }
        }
        target.delete();
    }
}
