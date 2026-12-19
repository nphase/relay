import { Storage } from "@google-cloud/storage";
export function googleObjects(name, storage = new Storage()) {
  const bucket = storage.bucket(name);
  return {
    client: { destroy() {} },
    ready: () =>
      bucket.getFiles({
        maxResults: 1,
        autoPaginate: false,
        prefix: "workspaces/",
      }),
    put: async (key, bytes) => {
      try {
        await bucket
          .file(key)
          .save(bytes, {
            contentType: "application/octet-stream",
            resumable: false,
            validation: "crc32c",
            preconditionOpts: { ifGenerationMatch: 0 },
          });
      } catch (e) {
        if (e.code === 412) e.$metadata = { httpStatusCode: 412 };
        throw e;
      }
    },
    async read(key) {
      return (await bucket.file(key).download({ validation: "crc32c" }))[0];
    },
    remove: (key) => bucket.file(key).delete({ ignoreNotFound: true }),
  };
}
