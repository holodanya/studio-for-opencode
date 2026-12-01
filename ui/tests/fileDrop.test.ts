import assert from "node:assert/strict";
import test from "node:test";
import {
  extractDropSnapshot,
  hasExternalFileDrag,
  inferMimeType,
  MAX_ATTACHMENT_BYTES,
  normalizeDataUrlMime,
  resolveDroppedAttachments,
} from "../src/lib/fileDrop.ts";

function makeFakeFile(name: string, size: number, type = "", lastModified = 1000): File {
  return {
    name,
    size,
    type,
    lastModified,
  } as unknown as File;
}

test("inferMimeType and normalizeDataUrlMime fix empty or octet-stream image types", () => {
  assert.equal(inferMimeType("SCR-20261126-abcd.png", ""), "image/png");
  assert.equal(inferMimeType("shot.JPEG", "application/octet-stream"), "image/jpeg");
  assert.equal(inferMimeType("capture.tiff", ""), "image/tiff");
  assert.equal(inferMimeType("photo.webp", "image/webp"), "image/webp");
  assert.equal(inferMimeType("unknown.bin", ""), "application/octet-stream");

  assert.equal(
    normalizeDataUrlMime("data:application/octet-stream;base64,iVBORw0=", "image/png"),
    "data:image/png;base64,iVBORw0="
  );
  assert.equal(
    normalizeDataUrlMime("data:;base64,iVBORw0=", "image/png"),
    "data:image/png;base64,iVBORw0="
  );
  assert.equal(
    normalizeDataUrlMime("data:image/jpeg;base64,/9j/4AA=", "image/jpeg"),
    "data:image/jpeg;base64,/9j/4AA="
  );
});

test("hasExternalFileDrag accepts external files/URIs/images and rejects internal chat drags", () => {
  assert.equal(
    hasExternalFileDrag({ types: ["Files"], items: [] as unknown as DataTransferItemList }),
    true
  );
  assert.equal(
    hasExternalFileDrag({ types: ["text/uri-list"], items: [] as unknown as DataTransferItemList }),
    true
  );
  assert.equal(
    hasExternalFileDrag({ types: ["public.file-url"], items: [] as unknown as DataTransferItemList }),
    true
  );
  assert.equal(
    hasExternalFileDrag({ types: ["image/png"], items: [] as unknown as DataTransferItemList }),
    true
  );
  // Internal chat tab drags must NOT be treated as external file drops
  assert.equal(
    hasExternalFileDrag({
      types: ["application/x-opencode-chat", "text/plain"],
      items: [] as unknown as DataTransferItemList,
    }),
    false
  );
  assert.equal(
    hasExternalFileDrag({ types: ["Files"], items: [] as unknown as DataTransferItemList }, true),
    false
  );
  // Plain text selection drag is not a file drop
  assert.equal(
    hasExternalFileDrag({ types: ["text/plain"], items: [] as unknown as DataTransferItemList }),
    false
  );
});

test("Shottr drop with empty file.type + duplicate text/uri-list attaches once with image/png", async () => {
  const shottrFile = makeFakeFile("SCR-20261126-b8k.png", 42_000, "");
  const fakeDt = {
    files: [shottrFile] as unknown as FileList,
    items: [
      { kind: "file", type: "", getAsFile: () => shottrFile },
    ] as unknown as DataTransferItemList,
    getData: (type: string) =>
      type === "text/uri-list"
        ? "# Shottr temp file\nfile:///var/folders/xx/T/SCR-20261126-b8k.png\n"
        : "",
  };

  const snapshot = extractDropSnapshot(
    fakeDt,
    () => "/var/folders/xx/T/SCR-20261126-b8k.png"
  );
  assert.equal(snapshot.files.length, 1);
  assert.equal(snapshot.fileUrls.length, 1);

  let nativeReads = 0;
  const result = await resolveDroppedAttachments(snapshot, {
    readFileAsDataUrl: async () => "data:application/octet-stream;base64,iVBORw0KGgo=",
    readDroppedFile: async () => {
      nativeReads++;
      return { ok: true, filename: "dup.png", mime: "image/png", url: "data:image/png;base64,AAA=" };
    },
  });

  assert.equal(result.skipped.length, 0);
  assert.equal(result.attachments.length, 1);
  assert.equal(nativeReads, 0, "Should not re-read duplicate file:// URI already attached via dt.files");
  assert.equal(result.attachments[0].filename, "SCR-20261126-b8k.png");
  assert.equal(result.attachments[0].mime, "image/png");
  assert.equal(result.attachments[0].url, "data:image/png;base64,iVBORw0KGgo=");
});

test("Shottr NSFilePromiseProvider 0-byte file falls back to Electron native readDroppedFile", async () => {
  const promiseFile = makeFakeFile("SCR-20261126-promise.png", 0, "image/png");
  const fakeDt = {
    files: [promiseFile] as unknown as FileList,
    items: [] as unknown as DataTransferItemList,
    getData: () => "",
  };

  const snapshot = extractDropSnapshot(
    fakeDt,
    () => "/var/folders/xx/T/SCR-20261126-promise.png"
  );

  let requestedPath = "";
  const result = await resolveDroppedAttachments(snapshot, {
    readFileAsDataUrl: async () => {
      throw new Error("Should not call FileReader on 0-byte promise file when native reader exists");
    },
    readDroppedFile: async (p) => {
      requestedPath = p;
      return {
        ok: true,
        filename: "SCR-20261126-promise.png",
        mime: "image/png",
        url: "data:image/png;base64,PROMISE_BYTES",
      };
    },
  });

  assert.equal(requestedPath, "/var/folders/xx/T/SCR-20261126-promise.png");
  assert.equal(result.attachments.length, 1);
  assert.equal(result.attachments[0].url, "data:image/png;base64,PROMISE_BYTES");
});

test("Shottr drop providing only text/uri-list (empty dt.files) resolves via Electron native reader", async () => {
  const fakeDt = {
    files: [] as unknown as FileList,
    items: [] as unknown as DataTransferItemList,
    getData: (type: string) =>
      type === "text/uri-list"
        ? "file:///var/folders/ab/T/SCR-only-uri.png"
        : "",
  };

  const snapshot = extractDropSnapshot(fakeDt);
  const result = await resolveDroppedAttachments(snapshot, {
    readDroppedFile: async (uri) => {
      assert.equal(uri, "file:///var/folders/ab/T/SCR-only-uri.png");
      return {
        ok: true,
        filename: "SCR-only-uri.png",
        mime: "image/png",
        url: "data:image/png;base64,URI_BYTES",
      };
    },
  });

  assert.equal(result.attachments.length, 1);
  assert.equal(result.attachments[0].filename, "SCR-only-uri.png");
  assert.equal(result.attachments[0].url, "data:image/png;base64,URI_BYTES");
});

test("HTML inline data:image fallback and oversized file skip notice work", async () => {
  const htmlDt = {
    files: [] as unknown as FileList,
    items: [] as unknown as DataTransferItemList,
    getData: (type: string) =>
      type === "text/html"
        ? '<meta charset="utf-8"><img src="data:image/webp;base64,UklGRh4=" />'
        : "",
  };

  const htmlRes = await resolveDroppedAttachments(extractDropSnapshot(htmlDt));
  assert.equal(htmlRes.attachments.length, 1);
  assert.equal(htmlRes.attachments[0].mime, "image/webp");
  assert.equal(htmlRes.attachments[0].filename, "dropped-image.webp");

  const hugeFile = makeFakeFile("huge-5k.png", MAX_ATTACHMENT_BYTES + 1024, "image/png");
  const hugeRes = await resolveDroppedAttachments(
    extractDropSnapshot({
      files: [hugeFile] as unknown as FileList,
      items: [] as unknown as DataTransferItemList,
      getData: () => "",
    })
  );
  assert.equal(hugeRes.attachments.length, 0);
  assert.equal(hugeRes.skipped.length, 1);
  assert.match(hugeRes.skipped[0], /exceeds/i);
});
