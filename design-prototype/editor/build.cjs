const es = require("esbuild");
es.buildSync({
  entryPoints: ["editor/app.jsx"],
  outfile: "editor/public/app.js",
  bundle: true,
  jsx: "automatic",
  minify: true,
  charset: "utf8",
  legalComments: "inline",
  define: { "process.env.NODE_ENV": '"production"' },
});
