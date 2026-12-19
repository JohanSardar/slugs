import { build } from "esbuild";
import { writeFile } from "node:fs/promises";
for (const [entry, output, title] of [
  ["main", "rinkie", "Chat"],
  ["workspace", "workspace", "Workspace"],
]) {
  const { outputFiles } = await build({
    entryPoints: [entry + ".tsx"],
    outdir: "out",
    write: false,
    platform: "browser",
    bundle: true,
    minify: true,
    loader: { ".webp": "dataurl", ".svg": "dataurl" },
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const get = (ext) => outputFiles.find((f) => f.path.endsWith(ext)).text;
  await writeFile(
    "../" + output + ".html",
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Rinkie · ${title}</title><style>${get(".css")}</style><div id="root"></div><script>${get(".js").replaceAll("</script", "<\\/script")}</script></html>`,
  );
}
