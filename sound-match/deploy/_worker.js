// Cloudflare Pages takes no file over 25 MiB. tree.sh cuts each larger file into parts and writes the list here;
// a request for such a file is answered with its parts in order, as one body of the file's length. Everything
// else is the static tree, with _headers applied by Pages.
const Parts = __PARTS__;
const Types = { ".wasm": "application/wasm", ".onnx": "application/octet-stream", ".tgz": "application/gzip" };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const entry = Parts[url.pathname];
    if (entry === undefined || (request.method !== "GET" && request.method !== "HEAD")) return env.ASSETS.fetch(request);
    const headers = new Headers({
      "Content-Type": Types[url.pathname.slice(url.pathname.lastIndexOf("."))] ?? "application/octet-stream",
      "Content-Length": String(entry.bytes),
      "Cache-Control": "public, max-age=3600",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "X-Content-Type-Options": "nosniff",
    });
    if (request.method === "HEAD") return new Response(null, { headers });
    const { readable, writable } = new FixedLengthStream(entry.bytes);
    const send = async () => {
      for (let index = 0; index < entry.parts; index++) {
        const part = await env.ASSETS.fetch(new URL(`${url.pathname}.part${String(index).padStart(3, "0")}`, url));
        if (!part.ok || part.body === null) throw new Error(`${url.pathname} part ${index}: ${part.status}`);
        await part.body.pipeTo(writable, { preventClose: true });
      }
      await writable.close();
    };
    send().catch((error) => writable.abort(error).catch(() => {}));
    return new Response(readable, { headers });
  },
};
