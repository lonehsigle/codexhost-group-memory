# Group Memory

## Project Rules

- Keep the extension dependency-free and preserve existing SQLite data.
- Keep learning review separate from publishing memory to a group.
- Use temporary databases and mocked Host or CLI responses for tests.
- Preserve LGPL-3.0-only and include both license texts in the package.

## Build And Test

- Run `node --test test/*.test.mjs` with Node.js 22.5 or newer.
- Run `node scripts/pack.mjs` to create `dist/group-memory.zip`.
- Check the actual ZIP contents and rerun tests against its source files.
