// Cloudflare Pages takes no file over 25 MiB. tree.sh cuts each larger file into parts and writes the list here;
// a request for such a file is answered with its parts in order, as one body of the file's length. Everything
// else is the static tree, with _headers applied by Pages. A sound file is answered with its length and by byte
// range, which a player needs to show a duration and to seek; the static tree alone answers neither here.
const Parts = __PARTS__;
const Types = { ".wasm": "application/wasm", ".onnx": "application/octet-stream", ".tgz": "application/gzip" };

const Sounds = /[.](wav|mp3|ogg|flac|m4a)$/;

async function ranged(request, env) {
  const headers = new Headers(request.headers);
  headers.delete("Range");
  const asset = await env.ASSETS.fetch(new Request(request.url, { headers }));
  if (asset.status !== 200) return asset;
  const bytes = await asset.arrayBuffer();
  const size = bytes.byteLength;
  const answer = new Headers(asset.headers);
  answer.set("Accept-Ranges", "bytes");
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("Range") ?? "");
  if (range === null || (range[1] === "" && range[2] === "")) {
    answer.set("Content-Length", String(size));
    return new Response(bytes, { status: 200, headers: answer });
  }
  const start = range[1] === "" ? Math.max(0, size - Number(range[2])) : Number(range[1]);
  const end = range[1] === "" || range[2] === "" ? size - 1 : Math.min(Number(range[2]), size - 1);
  if (start > end || start >= size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  answer.set("Content-Range", `bytes ${start}-${end}/${size}`);
  answer.set("Content-Length", String(end - start + 1));
  return new Response(bytes.slice(start, end + 1), { status: 206, headers: answer });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const entry = Parts[url.pathname];
    if (entry === undefined && request.method === "GET" && Sounds.test(url.pathname)) return ranged(request, env);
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
