// ESLint flat config. Kept dependency-free so it runs with a bare `npx eslint`.

const browser = {
  window: "readonly", document: "readonly", navigator: "readonly", localStorage: "readonly",
  URL: "readonly", Image: "readonly", Promise: "readonly", Request: "readonly",
  Response: "readonly", createImageBitmap: "readonly", Tesseract: "readonly"
};
const worker = {
  self: "readonly", caches: "readonly", fetch: "readonly", location: "readonly",
  URL: "readonly", Request: "readonly", Response: "readonly", Promise: "readonly"
};
const node = { require: "readonly", module: "writable" };

const rules = {
  "no-undef": "error",
  "no-unused-vars": ["error", { caughtErrors: "none" }],
  "no-redeclare": "error",
  "no-dupe-keys": "error",
  "no-unreachable": "error",
  "no-empty": "error",
  "no-cond-assign": ["error", "except-parens"],
  "no-prototype-builtins": "error",
  "no-implicit-globals": "off",
  "eqeqeq": ["error", "smart"],
  "strict": ["error", "function"]
};

export default [
  {
    files: ["ocr.js"],
    languageOptions: { ecmaVersion: 2017, sourceType: "script", globals: { ...browser, ...node } },
    rules
  },
  {
    files: ["app.js"],
    languageOptions: { ecmaVersion: 2017, sourceType: "script", globals: { ...browser, NC: "readonly" } },
    rules
  },
  {
    files: ["sw.js"],
    languageOptions: { ecmaVersion: 2017, sourceType: "script", globals: worker },
    rules: { ...rules, strict: "off" }
  },
  {
    files: ["test/**/*.js"],
    languageOptions: { ecmaVersion: 2022, sourceType: "commonjs", globals: node },
    rules: { ...rules, strict: ["error", "global"] }
  }
];
