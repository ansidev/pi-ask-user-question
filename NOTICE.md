# Attribution

This repository is a standalone fork of the `ask-user-question` extension
from [emanuelcasco/pi-mono-extensions](https://github.com/emanuelcasco/pi-mono-extensions),
specifically the path `extensions/ask-user-question`.

Git history was extracted with `git subtree split`, so commits up to
`b950442` (upstream v1.8.0) carry their original authors.

Upstream is MIT licensed — see [UPSTREAM-LICENCE.md](./UPSTREAM-LICENCE.md),
Copyright 2026 Emanuel Casco.

Upstream remains available as the `upstream` git remote:

```bash
git fetch upstream
git subtree split -P extensions/ask-user-question -b upstream-standalone
git log --oneline upstream-standalone
```
