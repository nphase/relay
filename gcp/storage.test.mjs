import test from "node:test";
import assert from "node:assert/strict";
import { googleObjects } from "../cloud/gcs.mjs";
test("Cloud Storage adapter uses create-only uploads, private keys and validated downloads", async () => {
  const files = new Map();
  const objects = googleObjects("test", {
    bucket(name) {
      assert.equal(name, "test");
      return {
        getFiles: async (opts) => assert.equal(opts.prefix, "workspaces/"),
        file: (key) => ({
          async save(bytes, opts) {
            assert.equal(opts.validation, "crc32c");
            assert.equal(opts.preconditionOpts.ifGenerationMatch, 0);
            if (files.has(key))
              throw Object.assign(Error("exists"), { code: 412 });
            files.set(key, bytes);
          },
          async download(opts) {
            assert.equal(opts.validation, "crc32c");
            return [files.get(key)];
          },
          async delete(opts) {
            assert.equal(opts.ignoreNotFound, true);
            files.delete(key);
          },
        }),
      };
    },
  });
  const key = "workspaces/test/projects/1/abc";
  await objects.ready();
  await objects.put(key, Buffer.from("abc"));
  await assert.rejects(
    objects.put(key, Buffer.from("replacement")),
    (e) => e.$metadata.httpStatusCode === 412,
  );
  assert.equal(String(await objects.read(key)), "abc");
  await objects.remove(key);
  assert.equal(files.size, 0);
});
